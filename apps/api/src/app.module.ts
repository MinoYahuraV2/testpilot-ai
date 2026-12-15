import { Module } from '@nestjs/common';
import { AiEngineModule } from './ai-engine/ai-engine.client.js';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR, APP_PIPE } from '@nestjs/core';
import { EnvelopeInterceptor } from './common/envelope.interceptor.js';
import { AllExceptionsFilter } from './common/exception.filter.js';
import { createValidationPipe } from './common/validation.js';
import { AppConfigModule } from './config/config.module.js';
import { HealthController } from './health/health.controller.js';
import { AppLoggerModule } from './logging/logging.module.js';
import { LimitsController } from './meta/limits.controller.js';
import { PrismaModule } from './prisma/prisma.module.js';
import { ProjectsModule } from './projects/projects.module.js';
import { RateLimitGuard, RateLimitModule } from './rate-limit/rate-limit.guard.js';
import { RedisModule } from './redis/redis.module.js';
import { RequirementsModule } from './requirements/requirements.controller.js';
import { OriginGuard, SessionGuard } from './session/session.guards.js';
import { SessionModule } from './session/session.module.js';
import { StorageModule } from './storage/storage.module.js';

@Module({
  imports: [
    AppConfigModule,
    AppLoggerModule.forRoot(),
    PrismaModule,
    RedisModule,
    RateLimitModule,
    StorageModule,
    SessionModule,
    ProjectsModule,
    AiEngineModule,
    RequirementsModule,
  ],
  controllers: [HealthController, LimitsController],
  providers: [
    { provide: APP_FILTER, useClass: AllExceptionsFilter },
    { provide: APP_INTERCEPTOR, useClass: EnvelopeInterceptor },
    { provide: APP_PIPE, useFactory: createValidationPipe },
    // Guards run in this order: origin (CSRF) -> session -> rate limit.
    { provide: APP_GUARD, useClass: OriginGuard },
    { provide: APP_GUARD, useClass: SessionGuard },
    { provide: APP_GUARD, useClass: RateLimitGuard },
  ],
})
export class AppModule {}
