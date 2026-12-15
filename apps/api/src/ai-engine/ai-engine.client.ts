import { Global, Inject, Injectable, Logger, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ERROR_CODES, type ErrorCode } from '@testpilot/api-contract';
import { z } from 'zod';
import { AppError } from '../common/app-error.js';
import type { Env } from '../config/env.js';

export type FileKind = 'pdf' | 'docx' | 'txt';
export type SplitSource = 'manual' | FileKind;

// Response shapes of the AI engine. Anything else is treated as an engine failure.
const engineItemSchema = z.object({
  content: z.string(),
  heading: z.string().nullable(),
  source_page: z.number().int().min(1).nullable(),
});
const splitResultSchema = z.object({ text: z.string(), items: z.array(engineItemSchema) });
const extractResultSchema = splitResultSchema.extend({
  page_count: z.number().int().min(0).nullable(),
});
const normalizeResultSchema = z.object({ texts: z.array(z.string()) });
const engineErrorSchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string().max(500).optional(),
    details: z.unknown().optional(),
  }),
});

export type EngineItem = z.infer<typeof engineItemSchema>;
export type SplitResult = z.infer<typeof splitResultSchema>;
export type ExtractResult = z.infer<typeof extractResultSchema>;

/** Codes the AI engine may return that are passed through to API clients as-is. */
const PASS_THROUGH = new Set<ErrorCode>([
  'UNSUPPORTED_FILE_TYPE',
  'FILE_TOO_LARGE',
  'ARCHIVE_EXPANSION_TOO_LARGE',
  'TOO_MANY_PAGES',
  'ENCRYPTED_FILE',
  'NO_EXTRACTABLE_TEXT',
  'CORRUPT_FILE',
  'UNSUPPORTED_ENCODING',
]);

/**
 * HTTP client for the stateless AI engine (ADR-0001): timeout on every call and one
 * retry on network failures (all calls are idempotent). Network errors, timeouts,
 * unreadable bodies and unexpected shapes all become 503 AI_ENGINE_UNAVAILABLE
 * (review S7-04). Request content is never logged.
 */
@Injectable()
export class AiEngineClient {
  private readonly logger = new Logger(AiEngineClient.name);

  constructor(@Inject(ConfigService) private readonly config: ConfigService<Env, true>) {}

  split(text: string, source: SplitSource): Promise<SplitResult> {
    return this.call('/split', splitResultSchema, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text, source }),
    });
  }

  async normalize(texts: string[]): Promise<string[]> {
    const result = await this.call('/normalize', normalizeResultSchema, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ texts }),
    });
    if (result.texts.length !== texts.length) throw this.failed('/normalize', 'wrong count');
    return result.texts;
  }

  extract(data: Buffer, kind: FileKind, maxPages: number): Promise<ExtractResult> {
    const query = new URLSearchParams({ type: kind, max_pages: String(maxPages) });
    return this.call(`/extract?${query.toString()}`, extractResultSchema, {
      method: 'POST',
      headers: { 'content-type': 'application/octet-stream' },
      body: new Uint8Array(data),
    });
  }

  private async call<T>(path: string, schema: z.ZodType<T>, init: RequestInit): Promise<T> {
    const name = path.split('?')[0]!;
    const base = this.config.get('AI_ENGINE_URL', { infer: true }).replace(/\/$/, '');
    const timeoutMs = this.config.get('AI_ENGINE_EXTRACT_TIMEOUT_MS', { infer: true });

    let response: Response | undefined;
    let body: unknown;
    for (let attempt = 1; ; attempt++) {
      try {
        // The timeout covers headers and body: reading a stalled body also aborts.
        const signal = AbortSignal.timeout(timeoutMs);
        response = await fetch(`${base}${path}`, { ...init, signal });
        body = await response.json();
        break;
      } catch (error) {
        const reason = (error as Error).name;
        // Retry only failures to connect; a response that started is not resent.
        if (attempt < 2 && response === undefined && reason !== 'TimeoutError') {
          await new Promise((resolve) => setTimeout(resolve, 300));
          continue;
        }
        throw this.failed(name, response ? `unreadable body (${reason})` : reason);
      }
    }

    if (response.ok) {
      const parsed = schema.safeParse(body);
      if (!parsed.success) throw this.failed(name, 'unexpected response shape');
      return parsed.data;
    }

    const error = engineErrorSchema.safeParse(body);
    const code = error.success ? (error.data.error.code as ErrorCode) : undefined;
    if (code && PASS_THROUGH.has(code) && (ERROR_CODES as readonly string[]).includes(code)) {
      const status = response.status >= 400 && response.status < 500 ? response.status : 422;
      throw new AppError(
        status,
        code,
        error.data!.error.message ?? 'The file could not be processed',
        error.data!.error.details,
      );
    }
    throw this.failed(name, `status ${response.status}`);
  }

  private failed(path: string, reason: string): AppError {
    this.logger.warn(`AI engine ${path} failed: ${reason}`);
    return new AppError(503, 'AI_ENGINE_UNAVAILABLE', 'Text processing is temporarily unavailable');
  }
}

@Global()
@Module({ providers: [AiEngineClient], exports: [AiEngineClient] })
export class AiEngineModule {}
