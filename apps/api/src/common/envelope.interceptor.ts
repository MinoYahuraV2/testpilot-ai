import {
  type CallHandler,
  type ExecutionContext,
  Injectable,
  type NestInterceptor,
  SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { map, type Observable } from 'rxjs';

const RAW_RESPONSE = 'tp:raw-response';

/** Opt a route out of the { data } envelope (health checks, file downloads). */
export const RawResponse = () => SetMetadata(RAW_RESPONSE, true);

/** Return this from a handler to send { data, meta }. */
export class WithMeta<T, M> {
  constructor(
    readonly data: T,
    readonly meta: M,
  ) {}
}

/** Wraps every handler result in { data } (ADR-0015). */
@Injectable()
export class EnvelopeInterceptor implements NestInterceptor {
  constructor(private readonly reflector: Reflector) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const raw = this.reflector.getAllAndOverride<boolean>(RAW_RESPONSE, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (raw) return next.handle();
    return next.handle().pipe(
      map((value: unknown) => {
        if (value instanceof WithMeta) return { data: value.data, meta: value.meta };
        return { data: value ?? null };
      }),
    );
  }
}
