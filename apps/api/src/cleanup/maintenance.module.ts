import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Inject, Injectable, Logger, Module, type OnApplicationBootstrap } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { BullModule } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';
import type { Env } from '../config/env.js';
import { MAINTENANCE_QUEUE } from '../queue/queue.constants.js';
import { CleanupService } from './cleanup.service.js';

const SCHEDULER_ID = 'daily-cleanup';

@Processor(MAINTENANCE_QUEUE)
export class MaintenanceProcessor extends WorkerHost {
  private readonly logger = new Logger(MaintenanceProcessor.name);

  constructor(@Inject(CleanupService) private readonly cleanup: CleanupService) {
    super();
  }

  async process(): Promise<unknown> {
    this.logger.log('Cleanup started');
    return this.cleanup.run();
  }
}

/** Registers the repeatable cleanup job (CLEANUP_CRON). Idempotent across restarts. */
@Injectable()
export class CleanupScheduler implements OnApplicationBootstrap {
  private readonly logger = new Logger(CleanupScheduler.name);

  constructor(
    @InjectQueue(MAINTENANCE_QUEUE) private readonly queue: Queue,
    @Inject(ConfigService) private readonly config: ConfigService<Env, true>,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    const pattern = this.config.get('CLEANUP_CRON', { infer: true });
    await this.queue.upsertJobScheduler(
      SCHEDULER_ID,
      { pattern },
      { name: 'cleanup', opts: { removeOnComplete: 30, removeOnFail: 100 } },
    );
    this.logger.log(`Cleanup scheduled: ${pattern}`);
  }
}

@Module({
  imports: [BullModule.registerQueue({ name: MAINTENANCE_QUEUE })],
  providers: [CleanupService, MaintenanceProcessor, CleanupScheduler],
})
export class MaintenanceModule {}

@Module({ providers: [CleanupService], exports: [CleanupService] })
export class CleanupModule {}
