import { Writable } from 'node:stream';
import type { Type } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test, type TestingModuleBuilder } from '@nestjs/testing';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/configure-app.js';
import { LOG_DESTINATION, type LogDestination } from '../../src/logging/logging.module.js';

export interface TestApp {
  app: NestExpressApplication;
  /** Raw log lines written during the test (only when captureLogs is set). */
  logs: string[];
}

/**
 * Boots the real AppModule with the real HTTP setup (configureApp).
 * captureLogs only works for the first app created in a test file: nestjs-pino keeps its
 * root logger in module state.
 */
export async function createTestApp(
  options: {
    captureLogs?: boolean;
    /** Extra modules/controllers for probes. */
    imports?: Type[];
    override?: (builder: TestingModuleBuilder) => TestingModuleBuilder;
  } = {},
): Promise<TestApp> {
  const logs: string[] = [];
  let builder = Test.createTestingModule({ imports: [AppModule, ...(options.imports ?? [])] });
  if (options.captureLogs) {
    const stream = new Writable({
      write(chunk, _encoding, callback) {
        logs.push(String(chunk));
        callback();
      },
    });
    builder = builder
      .overrideProvider(LOG_DESTINATION)
      .useValue({ stream, level: 'trace' } satisfies LogDestination);
  }
  if (options.override) builder = options.override(builder);
  const app = (await builder.compile()).createNestApplication<NestExpressApplication>({
    bodyParser: false,
    bufferLogs: true,
  });
  configureApp(app);
  await app.init();
  return { app, logs };
}
