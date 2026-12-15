import { Inject, Injectable } from '@nestjs/common';
import { AppError } from '../common/app-error.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';

type Tx = Prisma.TransactionClient;

/**
 * The single place that answers "may this session use this project?" (ADR-0016).
 * Missing and foreign resources produce the same 404, so ids cannot be probed.
 *
 * Mutations must use the `lock*` methods inside their transaction: they take a row lock
 * on the project first and only then check access, in a separate statement, so the check
 * sees every committed revocation. Link rotation takes the same lock, so a session whose
 * access is being revoked either finishes before the revocation or gets 404 after it.
 * Lock order is always project -> requirement.
 */
@Injectable()
export class ProjectAccessService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  /** Read-only check, for queries that change nothing. */
  async assertProject(sessionId: string, projectId: string): Promise<void> {
    const row = await this.prisma.projectSessionAccess.findUnique({
      where: { sessionId_projectId: { sessionId, projectId } },
      select: { projectId: true },
    });
    if (!row) throw AppError.notFound('Project');
  }

  /** Locks the project row (FOR UPDATE), then checks access. Use inside a transaction. */
  async lockProject(tx: Tx, sessionId: string, projectId: string): Promise<void> {
    const locked = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM projects WHERE id = ${projectId}::uuid FOR UPDATE`;
    if (locked.length === 0) throw AppError.notFound('Project');
    const access = await tx.$queryRaw<{ ok: number }[]>`
      SELECT 1 AS ok FROM project_session_access
      WHERE session_id = ${sessionId}::uuid AND project_id = ${projectId}::uuid`;
    if (access.length === 0) throw AppError.notFound('Project');
  }

  /** Locks the requirement's project, then checks access; returns the project id. */
  async lockRequirement(tx: Tx, sessionId: string, requirementId: string): Promise<string> {
    const found = await tx.$queryRaw<{ project_id: string }[]>`
      SELECT project_id::text FROM requirements WHERE id = ${requirementId}::uuid`;
    const projectId = found[0]?.project_id;
    if (!projectId) throw AppError.notFound('Requirement');
    try {
      await this.lockProject(tx, sessionId, projectId);
    } catch {
      throw AppError.notFound('Requirement');
    }
    // Re-read under the lock: the requirement may have been deleted meanwhile.
    const still = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM requirements WHERE id = ${requirementId}::uuid FOR UPDATE`;
    if (still.length === 0) throw AppError.notFound('Requirement');
    return projectId;
  }

  /** Records that the session opened the project (drives "recent projects"). */
  async touch(sessionId: string, projectId: string): Promise<void> {
    await this.prisma.projectSessionAccess.updateMany({
      where: { sessionId, projectId },
      data: { lastAccessedAt: new Date() },
    });
  }

  /** Read-only: returns the requirement's project id if the session may access it, else 404. */
  async assertRequirement(sessionId: string, requirementId: string): Promise<string> {
    const row = await this.prisma.requirement.findFirst({
      where: { id: requirementId, project: { sessionAccess: { some: { sessionId } } } },
      select: { projectId: true },
    });
    if (!row) throw AppError.notFound('Requirement');
    return row.projectId;
  }
}
