import { Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR, APP_PIPE } from '@nestjs/core';
import { EnvelopeInterceptor } from './common/envelope.interceptor.js';
import { AllExceptionsFilter } from './common/exception.filter.js';
import { createValidationPipe } from './common/validation.js';
import { AppConfigModule } from './config/config.module.js';
import { HealthController } from './health/health.controller.js';
import { AppLoggerModule } from './logging/logging.module.js';
import { LimitsController } from './meta/limits.controller.js';
import { PrismaModule } from './prisma/prisma.module.js';
import { RateLimitGuard } from './rate-limit/rate-limit.guard.js';
import { RedisModule } from './redis/redis.module.js';

@Module({
  imports: [AppConfigModule, AppLoggerModule.forRoot(), PrismaModule, RedisModule],
  controllers: [HealthController, LimitsController],
  providers: [
    { provide: APP_FILTER, useClass: AllExceptionsFilter },
    { provide: APP_INTERCEPTOR, useClass: EnvelopeInterceptor },
    { provide: APP_PIPE, useFactory: createValidationPipe },
    { provide: APP_GUARD, useClass: RateLimitGuard },
  ],
})
export class AppModule {}
