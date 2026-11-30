import { Inject, Injectable } from '@nestjs/common';
import { AppError } from '../common/app-error.js';
import { PrismaService } from '../prisma/prisma.service.js';

/**
 * The single place that answers "may this session use this project?" (ADR-0016).
 * Missing and foreign resources produce the same 404, so ids cannot be probed.
 */
@Injectable()
export class ProjectAccessService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  async assertProject(sessionId: string, projectId: string): Promise<void> {
    const row = await this.prisma.projectSessionAccess.findUnique({
      where: { sessionId_projectId: { sessionId, projectId } },
      select: { projectId: true },
    });
    if (!row) throw AppError.notFound('Project');
  }

  /** Records that the session opened the project (drives "recent projects"). */
  async touch(sessionId: string, projectId: string): Promise<void> {
    await this.prisma.projectSessionAccess.updateMany({
      where: { sessionId, projectId },
      data: { lastAccessedAt: new Date() },
    });
  }

  /** Returns the requirement's project id if the session may access it, else 404. */
  async assertRequirement(sessionId: string, requirementId: string): Promise<string> {
    const row = await this.prisma.requirement.findFirst({
      where: { id: requirementId, project: { sessionAccess: { some: { sessionId } } } },
      select: { projectId: true },
    });
    if (!row) throw AppError.notFound('Requirement');
    return row.projectId;
  }
}
