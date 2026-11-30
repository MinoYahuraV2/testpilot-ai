import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { Logger } from 'nestjs-pino';
import { GENERATION_QUEUE, MAINTENANCE_QUEUE } from './queue/queue.constants.js';
import { WorkerModule } from './queue/worker.module.js';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.createApplicationContext(WorkerModule, { bufferLogs: true });
  app.useLogger(app.get(Logger));
  app.enableShutdownHooks();
  app
    .get(Logger)
    .log(
      `Worker started, consuming queues "${GENERATION_QUEUE}", "${MAINTENANCE_QUEUE}"`,
      'Worker',
    );
}

void bootstrap();
