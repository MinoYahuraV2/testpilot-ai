import { resolve } from 'node:path';
import { ConfigModule } from '@nestjs/config';
import { validateEnv } from './env.js';

/**
 * Loads .env from the package dir or the monorepo root (first match wins;
 * real environment variables always take precedence), then validates it.
 */
export const AppConfigModule = ConfigModule.forRoot({
  isGlobal: true,
  cache: true,
  envFilePath: [resolve(process.cwd(), '.env'), resolve(process.cwd(), '../../.env')],
  validate: validateEnv,
});
