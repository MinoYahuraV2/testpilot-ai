import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type {
  AccessLink,
  AccessLinkStatus,
  CreateProjectResponse,
  Project,
  createProjectSchema,
  updateProjectSchema,
} from '@testpilot/api-contract';
import type { z } from 'zod';
import { AppError } from '../common/app-error.js';
import type { Env } from '../config/env.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { generateToken, hashToken } from '../session/token.js';
import { ProjectAccessService } from './project-access.service.js';

type CreateInput = z.output<typeof createProjectSchema>;
type UpdateInput = z.output<typeof updateProjectSchema>;
type Tx = Prisma.TransactionClient;

/** Hook so storage can remove a deleted project's files (wired in StorageModule). */
export const PROJECT_FILES_CLEANUP = Symbol('PROJECT_FILES_CLEANUP');
export interface ProjectFilesCleanup {
  deleteFiles(storageKeys: string[]): Promise<void>;
}

const projectSelect = {
  id: true,
  name: true,
  description: true,
  outputLanguage: true,
  createdAt: true,
  updatedAt: true,
  _count: { select: { requirements: true } },
} satisfies Prisma.ProjectSelect;

type ProjectRow = Prisma.ProjectGetPayload<{ select: typeof projectSelect }>;

@Injectable()
export class ProjectsService {
  private readonly logger = new Logger(ProjectsService.name);

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(ConfigService) private readonly config: ConfigService<Env, true>,
    @Inject(ProjectAccessService) private readonly access: ProjectAccessService,
    @Inject(PROJECT_FILES_CLEANUP) private readonly files: ProjectFilesCleanup,
  ) {}

  private hash(token: string): string {
    return hashToken(token, this.config.get('TOKEN_PEPPER', { infer: true }));
  }

  /** Projects the session can open, most recently opened first. */
  async list(sessionId: string): Promise<Project[]> {
    const rows = await this.prisma.projectSessionAccess.findMany({
      where: { sessionId },
      orderBy: { lastAccessedAt: 'desc' },
      select: { lastAccessedAt: true, project: { select: projectSelect } },
    });
    const counts = await this.testCaseCounts(rows.map((row) => row.project.id));
    return rows.map((row) => this.toDto(row.project, row.lastAccessedAt, counts));
  }

  async get(sessionId: string, projectId: string): Promise<Project> {
    // load() reads through the session's access row: membership is part of the read (S7-06).
    const project = await this.load(sessionId, projectId);
    await this.access.touch(sessionId, projectId);
    return project;
  }

  async create(sessionId: string, input: CreateInput): Promise<CreateProjectResponse> {
    const limit = this.config.get('LIMIT_PROJECTS_PER_SESSION', { infer: true });
    const token = generateToken();
    const { projectId, issuedAt } = await this.prisma.$transaction(async (tx) => {
      // Serialize creates per session so the limit cannot be passed by racing requests.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${sessionId}, 0))`;
      const created = await tx.projectSessionAccess.count({
        where: { sessionId, grantedVia: 'CREATOR' },
      });
      if (created >= limit) {
        throw new AppError(
          409,
          'PROJECT_LIMIT_REACHED',
          `A session can create at most ${limit} projects`,
          {
            limit,
          },
        );
      }
      const project = await tx.project.create({
        data: {
          name: input.name,
          description: input.description ?? null,
          outputLanguage: input.outputLanguage,
          ownerSessionId: sessionId,
          sessionAccess: { create: { sessionId, grantedVia: 'CREATOR' } },
          accessTokens: { create: { tokenHash: this.hash(token) } },
        },
        select: { id: true, accessTokens: { select: { createdAt: true } } },
      });
      return { projectId: project.id, issuedAt: project.accessTokens[0]!.createdAt };
    });
    return {
      project: await this.load(sessionId, projectId),
      accessLink: { token, issuedAt: issuedAt.toISOString() },
    };
  }

  async update(sessionId: string, projectId: string, input: UpdateInput): Promise<Project> {
    await this.prisma.$transaction(async (tx) => {
      await this.access.lockProject(tx, sessionId, projectId);
      await tx.project.update({
        where: { id: projectId },
        data: {
          ...(input.name === undefined ? {} : { name: input.name }),
          ...(input.description === undefined ? {} : { description: input.description }),
          ...(input.outputLanguage === undefined ? {} : { outputLanguage: input.outputLanguage }),
        },
      });
    });
    return this.load(sessionId, projectId);
  }

  /** Hard delete (ADR-0020): rows cascade in the database, then stored files are removed. */
  async remove(sessionId: string, projectId: string): Promise<void> {
    const storageKeys = await this.prisma.$transaction(async (tx) => {
      await this.access.lockProject(tx, sessionId, projectId);
      const files = await tx.uploadedFile.findMany({
        where: { projectId, deletedAt: null },
        select: { storageKey: true },
      });
      await tx.project.delete({ where: { id: projectId } });
      return files.map((file) => file.storageKey);
    });
    // After commit, best effort; the cleanup job removes anything left behind.
    await this.files.deleteFiles(storageKeys).catch((error: unknown) => {
      this.logger.warn(`File cleanup after project delete failed: ${(error as Error).name}`);
    });
  }

  // ------------------------------------------------------------------ access links

  async linkStatus(sessionId: string, projectId: string): Promise<AccessLinkStatus> {
    // Membership and link in one query (S7-06).
    const access = await this.prisma.projectSessionAccess.findUnique({
      where: { sessionId_projectId: { sessionId, projectId } },
      select: {
        project: {
          select: {
            accessTokens: {
              where: { revokedAt: null },
              select: { createdAt: true, lastUsedAt: true },
            },
          },
        },
      },
    });
    if (!access) throw AppError.notFound('Project');
    const link = access.project.accessTokens[0];
    return {
      issuedAt: link?.createdAt.toISOString() ?? null,
      lastUsedAt: link?.lastUsedAt?.toISOString() ?? null,
    };
  }

  /**
   * Issues a new link and revokes the old one, including every session that joined
   * through it (ADR-0016). The requesting session keeps its access. Serialized per project
   * by the project row lock, which exchange and every mutation also take; the partial
   * unique index guarantees one active link even if that ever fails.
   */
  async reissueLink(sessionId: string, projectId: string): Promise<AccessLink> {
    const token = generateToken();
    const issuedAt = await this.prisma.$transaction(async (tx) => {
      await this.access.lockProject(tx, sessionId, projectId);
      const old = await tx.projectAccessToken.findMany({
        where: { projectId, revokedAt: null },
        select: { id: true },
      });
      const oldIds = old.map((row) => row.id);
      if (oldIds.length > 0) {
        await tx.projectAccessToken.updateMany({
          where: { id: { in: oldIds } },
          data: { revokedAt: new Date() },
        });
      }
      const created = await tx.projectAccessToken.create({
        data: { projectId, tokenHash: this.hash(token) },
        select: { id: true, createdAt: true },
      });
      if (oldIds.length > 0) {
        await this.keepRequesterAccess(tx, sessionId, projectId, oldIds, created.id);
        await tx.projectSessionAccess.deleteMany({ where: { accessTokenId: { in: oldIds } } });
      }
      return created.createdAt;
    });
    return { token, issuedAt: issuedAt.toISOString() };
  }

  /** A link user who re-issues the link must not lock themselves out. */
  private async keepRequesterAccess(
    tx: Tx,
    sessionId: string,
    projectId: string,
    oldIds: string[],
    newId: string,
  ): Promise<void> {
    await tx.projectSessionAccess.updateMany({
      where: { sessionId, projectId, accessTokenId: { in: oldIds } },
      data: { accessTokenId: newId },
    });
  }

  /**
   * Attaches the project to the session. Every failure is the same 404. The token is
   * re-validated after taking the project lock, so a link revoked by a concurrent
   * re-issue can never grant access (review finding H1).
   */
  async exchange(sessionId: string, token: string): Promise<{ projectId: string }> {
    const invalid = () =>
      new AppError(404, 'NOT_FOUND', 'This link is invalid or has been replaced');
    const tokenHash = this.hash(token);
    const candidate = await this.prisma.projectAccessToken.findUnique({
      where: { tokenHash },
      select: { projectId: true },
    });
    if (!candidate) throw invalid();
    const projectId = candidate.projectId;

    await this.prisma.$transaction(async (tx) => {
      const now = new Date();
      const locked = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM projects WHERE id = ${projectId}::uuid FOR UPDATE`;
      if (locked.length === 0) throw invalid();
      const link = await tx.projectAccessToken.findUnique({
        where: { tokenHash },
        select: { id: true, revokedAt: true, expiresAt: true },
      });
      if (!link || link.revokedAt || (link.expiresAt && link.expiresAt <= now)) throw invalid();

      const existing = await tx.projectSessionAccess.findUnique({
        where: { sessionId_projectId: { sessionId, projectId } },
        select: { grantedVia: true },
      });
      if (!existing) {
        await tx.projectSessionAccess.create({
          data: { sessionId, projectId, grantedVia: 'ACCESS_LINK', accessTokenId: link.id },
        });
      } else {
        await tx.projectSessionAccess.update({
          where: { sessionId_projectId: { sessionId, projectId } },
          data: {
            lastAccessedAt: now,
            ...(existing.grantedVia === 'ACCESS_LINK' ? { accessTokenId: link.id } : {}),
          },
        });
      }
      await tx.projectAccessToken.update({ where: { id: link.id }, data: { lastUsedAt: now } });
    });
    return { projectId };
  }
  // ------------------------------------------------------------------ helpers

  private async load(sessionId: string, projectId: string): Promise<Project> {
    const row = await this.prisma.projectSessionAccess.findUnique({
      where: { sessionId_projectId: { sessionId, projectId } },
      select: { lastAccessedAt: true, project: { select: projectSelect } },
    });
    if (!row) throw AppError.notFound('Project');
    const counts = await this.testCaseCounts([projectId]);
    return this.toDto(row.project, row.lastAccessedAt, counts);
  }

  private async testCaseCounts(
    projectIds: string[],
  ): Promise<Map<string, Project['testCaseCounts']>> {
    const result = new Map<string, Project['testCaseCounts']>();
    if (projectIds.length === 0) return result;
    const groups = await this.prisma.testCase.groupBy({
      by: ['projectId', 'status'],
      where: { projectId: { in: projectIds }, deletedAt: null },
      _count: { _all: true },
    });
    for (const group of groups) {
      const counts = result.get(group.projectId) ?? {
        total: 0,
        draft: 0,
        approved: 0,
        rejected: 0,
      };
      const n = group._count._all;
      counts.total += n;
      if (group.status === 'DRAFT') counts.draft += n;
      if (group.status === 'APPROVED') counts.approved += n;
      if (group.status === 'REJECTED') counts.rejected += n;
      result.set(group.projectId, counts);
    }
    return result;
  }

  private toDto(
    row: ProjectRow,
    lastAccessedAt: Date,
    counts: Map<string, Project['testCaseCounts']>,
  ): Project {
    return {
      id: row.id,
      name: row.name,
      description: row.description,
      outputLanguage: row.outputLanguage,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
      lastAccessedAt: lastAccessedAt.toISOString(),
      requirementCount: row._count.requirements,
      testCaseCounts: counts.get(row.id) ?? { total: 0, draft: 0, approved: 0, rejected: 0 },
    };
  }
}
