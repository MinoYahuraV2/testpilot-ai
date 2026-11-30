import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { type DynamicModule, Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { LoggerModule } from 'nestjs-pino';
import type { DestinationStream } from 'pino';
import type { Env } from '../config/env.js';

/** Optional override of where logs go (tests capture logs to check redaction). */
export const LOG_DESTINATION = Symbol('LOG_DESTINATION');
export interface LogDestination {
  stream?: DestinationStream;
  level?: string;
}

const REQUEST_ID = /^[A-Za-z0-9._-]{8,64}$/;

/** Provides the default (stdout, level from env). Tests override LOG_DESTINATION. */
@Global()
@Module({
  providers: [{ provide: LOG_DESTINATION, useValue: {} satisfies LogDestination }],
  exports: [LOG_DESTINATION],
})
class LogDestinationModule {}

/**
 * Structured JSON logs (pino). Only method, path (no query string), status, timing and
 * request id are logged for requests. Headers, cookies and bodies are never logged.
 */
@Module({})
export class AppLoggerModule {
  static forRoot(): DynamicModule {
    return {
      module: AppLoggerModule,
      imports: [
        LogDestinationModule,
        LoggerModule.forRootAsync({
          inject: [ConfigService, LOG_DESTINATION],
          useFactory: (config: ConfigService<Env, true>, destination: LogDestination) => {
            const pretty = config.get('LOG_PRETTY', { infer: true });
            return {
              pinoHttp: [
                {
                  level: destination.level ?? config.get('LOG_LEVEL', { infer: true }),
                  genReqId: (req: IncomingMessage, res: ServerResponse) => {
                    const incoming = req.headers['x-request-id'];
                    const id =
                      typeof incoming === 'string' && REQUEST_ID.test(incoming)
                        ? incoming
                        : randomUUID();
                    res.setHeader('X-Request-Id', id);
                    return id;
                  },
                  autoLogging: {
                    ignore: (req: IncomingMessage) => (req.url ?? '').startsWith('/api/health'),
                  },
                  serializers: {
                    req: (req: { id?: unknown; method?: string; url?: string }) => ({
                      id: req.id,
                      method: req.method,
                      path: (req.url ?? '').split('?')[0],
                    }),
                    res: (res: { statusCode?: number }) => ({ statusCode: res.statusCode }),
                  },
                  redact: {
                    paths: ['req.headers', 'res.headers', 'req.body', 'req.query'],
                    remove: true,
                  },
                  ...(pretty && !destination.stream
                    ? { transport: { target: 'pino-pretty', options: { singleLine: true } } }
                    : {}),
                },
                ...(destination.stream ? [destination.stream] : []),
              ] as never,
            };
          },
        }),
      ],
    };
  }
}
