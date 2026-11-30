import { ConfigService } from '@nestjs/config';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import helmet from 'helmet';
import { Logger } from 'nestjs-pino';
import type { Env } from './config/env.js';
import { APP_VERSION } from './version.js';

export const API_PREFIX = 'api';

/** Requirement text (up to 200k Thai chars, 3 bytes each) plus its items fits well below this. */
const JSON_BODY_LIMIT = '5mb';

/** Shared HTTP setup for main.ts and e2e tests, so tests exercise the real config. */
export function configureApp(app: NestExpressApplication): void {
  const config = app.get(ConfigService<Env, true>);
  app.useLogger(app.get(Logger));
  app.setGlobalPrefix(API_PREFIX);
  // Express uses X-Forwarded-For only through this many trusted proxies (ADR-0021).
  const hops = config.get('TRUST_PROXY_HOPS', { infer: true });
  app.set('trust proxy', hops > 0 ? hops : false);
  app.useBodyParser('json', { limit: JSON_BODY_LIMIT });
  app.use(helmet());
  app.enableShutdownHooks();

  const document = SwaggerModule.createDocument(
    app,
    new DocumentBuilder()
      .setTitle('TestPilot AI API')
      .setDescription(
        'REST API for projects, requirements, generations, test cases and exports. ' +
          'Success responses are { data, meta? }; errors are { error: { code, message, details?, requestId } }. ' +
          'Authentication is an anonymous session cookie created by POST /api/session.',
      )
      .setVersion(APP_VERSION)
      .addCookieAuth(config.get('SESSION_COOKIE_NAME', { infer: true }))
      .build(),
  );
  SwaggerModule.setup(`${API_PREFIX}/docs`, app, document, {
    jsonDocumentUrl: `${API_PREFIX}/docs-json`,
  });
}
