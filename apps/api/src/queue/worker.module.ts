import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MaintenanceModule } from '../cleanup/maintenance.module.js';
import { AppConfigModule } from '../config/config.module.js';
import type { Env } from '../config/env.js';
import { AppLoggerModule } from '../logging/logging.module.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { redisOptionsFromUrl } from '../redis/redis-options.js';
import { StorageModule } from '../storage/storage.module.js';
import { GenerationProcessor } from './generation.processor.js';
import { GENERATION_QUEUE } from './queue.constants.js';

/** Root module of the worker process (src/worker.ts). Runs separately from the HTTP API. */
@Module({
  imports: [
    AppConfigModule,
    AppLoggerModule.forRoot(),
    PrismaModule,
    StorageModule,
    BullModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) => ({
        connection: {
          ...redisOptionsFromUrl(config.get('REDIS_URL', { infer: true })),
          maxRetriesPerRequest: null, // required by BullMQ workers
        },
      }),
    }),
    BullModule.registerQueue({ name: GENERATION_QUEUE }),
    MaintenanceModule,
  ],
  providers: [GenerationProcessor],
})
export class WorkerModule {}
