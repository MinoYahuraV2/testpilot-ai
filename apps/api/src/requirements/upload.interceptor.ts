import {
  type CallHandler,
  type ExecutionContext,
  Inject,
  Injectable,
  type NestInterceptor,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Request, Response } from 'express';
import multer from 'multer';
import type { Observable } from 'rxjs';
import { AppError } from '../common/app-error.js';
import type { Env } from '../config/env.js';

/**
 * Parses one multipart file (field "file") into memory, enforcing LIMIT_UPLOAD_MAX_BYTES
 * exactly. Runs after the session and rate-limit guards. Bytes are written to storage
 * only after every check passed; they never go into Postgres.
 */
@Injectable()
export class UploadInterceptor implements NestInterceptor {
  private readonly upload: ReturnType<ReturnType<typeof multer>['single']>;
  private readonly maxBytes: number;

  constructor(@Inject(ConfigService) config: ConfigService<Env, true>) {
    this.maxBytes = config.get('LIMIT_UPLOAD_MAX_BYTES', { infer: true });
    this.upload = multer({
      storage: multer.memoryStorage(),
      defParamCharset: 'utf8', // Thai file names
      limits: { fileSize: this.maxBytes, files: 1, fields: 5, parts: 6 },
    }).single('file');
  }

  async intercept(context: ExecutionContext, next: CallHandler): Promise<Observable<unknown>> {
    const http = context.switchToHttp();
    const req = http.getRequest<Request>();
    const res = http.getResponse<Response>();
    await new Promise<void>((resolve, reject) => {
      this.upload(req, res, (error: unknown) => {
        if (!error) return resolve();
        if (error instanceof multer.MulterError) {
          if (error.code === 'LIMIT_FILE_SIZE') {
            const mb = Math.round((this.maxBytes / 1024 / 1024) * 10) / 10;
            return reject(
              new AppError(413, 'FILE_TOO_LARGE', `The file is larger than ${mb} MB`, {
                limitBytes: this.maxBytes,
              }),
            );
          }
          return reject(
            new AppError(400, 'VALIDATION_FAILED', 'Send exactly one file in the "file" field'),
          );
        }
        return reject(new AppError(400, 'VALIDATION_FAILED', 'The upload could not be read'));
      });
    });
    return next.handle();
  }
}
