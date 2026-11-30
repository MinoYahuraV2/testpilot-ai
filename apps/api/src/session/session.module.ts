import { type MiddlewareConsumer, Module, type NestModule } from '@nestjs/common';
import { SessionController } from './session.controller.js';
import { SessionMiddleware } from './session.guards.js';
import { SessionService } from './session.service.js';

@Module({
  controllers: [SessionController],
  providers: [SessionService],
  exports: [SessionService],
})
export class SessionModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(SessionMiddleware).forRoutes('*path');
  }
}
