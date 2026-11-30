import '../common/request-context.js';
import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import type { Request } from 'express';
import { AppError } from '../common/app-error.js';

/** The current session id. Routes using it are protected by the global SessionGuard. */
export const SessionId = createParamDecorator((_data: unknown, context: ExecutionContext) => {
  const session = context.switchToHttp().getRequest<Request>().tpSession;
  if (!session) throw AppError.sessionRequired();
  return session.id;
});
