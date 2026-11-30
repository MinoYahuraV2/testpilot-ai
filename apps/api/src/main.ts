import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';
import type { Env } from './config/env.js';
import { API_PREFIX, configureApp } from './configure-app.js';

async function bootstrap(): Promise<void> {
  // No CORS: the browser reaches the API only through the Next.js /api rewrite.
  const app = await NestFactory.create(AppModule, { bufferLogs: false });
  configureApp(app);

  const port = app.get(ConfigService<Env, true>).get('API_PORT', { infer: true });
  await app.listen(port);
  Logger.log(`API listening on http://localhost:${port}/${API_PREFIX}`, 'Bootstrap');
  Logger.log(`Swagger UI on http://localhost:${port}/${API_PREFIX}/docs`, 'Bootstrap');
}

void bootstrap();
