import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { GENERATION_QUEUE } from './queue/queue.constants.js';
import { WorkerModule } from './queue/worker.module.js';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.createApplicationContext(WorkerModule);
  app.enableShutdownHooks();
  Logger.log(`Worker started, consuming queue "${GENERATION_QUEUE}"`, 'Worker');
}

void bootstrap();
