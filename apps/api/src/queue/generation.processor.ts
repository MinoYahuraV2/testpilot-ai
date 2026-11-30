import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import type { Job } from 'bullmq';
import { GENERATION_QUEUE } from './queue.constants.js';

/**
 * Phase 1 stub. Phase 4 implements: call ai-engine over HTTP (timeout + retry),
 * validate the result, then persist in one transaction (supersede drafts, insert cases).
 */
@Processor(GENERATION_QUEUE)
export class GenerationProcessor extends WorkerHost {
  private readonly logger = new Logger(GenerationProcessor.name);

  async process(job: Job): Promise<never> {
    this.logger.warn(
      `Received job ${job.id ?? '?'} but generation processing is not implemented yet`,
    );
    throw new Error('Generation processing is not implemented (Phase 4)');
  }
}
