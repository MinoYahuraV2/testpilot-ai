import { Global, Inject, Injectable, Logger, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ERROR_CODES, type ErrorCode } from '@testpilot/api-contract';
import { AppError } from '../common/app-error.js';
import type { Env } from '../config/env.js';

export type FileKind = 'pdf' | 'docx' | 'txt';
export type SplitSource = 'manual' | FileKind;

export interface EngineItem {
  content: string;
  heading: string | null;
  source_page: number | null;
}

export interface SplitResult {
  text: string;
  items: EngineItem[];
}

export interface ExtractResult extends SplitResult {
  page_count: number | null;
}

/** Codes the AI engine may return that are passed through to API clients as-is. */
const PASS_THROUGH = new Set<ErrorCode>([
  'UNSUPPORTED_FILE_TYPE',
  'FILE_TOO_LARGE',
  'TOO_MANY_PAGES',
  'ENCRYPTED_FILE',
  'NO_EXTRACTABLE_TEXT',
  'CORRUPT_FILE',
  'UNSUPPORTED_ENCODING',
]);

/**
 * HTTP client for the stateless AI engine (ADR-0001): timeout on every call and one
 * retry on network failures (all calls are idempotent). Request content is never logged.
 */
@Injectable()
export class AiEngineClient {
  private readonly logger = new Logger(AiEngineClient.name);

  constructor(@Inject(ConfigService) private readonly config: ConfigService<Env, true>) {}

  split(text: string, source: SplitSource): Promise<SplitResult> {
    return this.call<SplitResult>('/split', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text, source }),
    });
  }

  async normalize(texts: string[]): Promise<string[]> {
    const result = await this.call<{ texts: string[] }>('/normalize', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ texts }),
    });
    return result.texts;
  }

  extract(data: Buffer, kind: FileKind, maxPages: number): Promise<ExtractResult> {
    const query = new URLSearchParams({ type: kind, max_pages: String(maxPages) });
    return this.call<ExtractResult>(`/extract?${query.toString()}`, {
      method: 'POST',
      headers: { 'content-type': 'application/octet-stream' },
      body: new Uint8Array(data),
    });
  }

  private async call<T>(path: string, init: RequestInit, attempt = 1): Promise<T> {
    const base = this.config.get('AI_ENGINE_URL', { infer: true }).replace(/\/$/, '');
    const timeoutMs = this.config.get('AI_ENGINE_EXTRACT_TIMEOUT_MS', { infer: true });
    let response: Response;
    try {
      response = await fetch(`${base}${path}`, { ...init, signal: AbortSignal.timeout(timeoutMs) });
    } catch (error) {
      const name = (error as Error).name;
      if (attempt < 2 && name !== 'TimeoutError') {
        await new Promise((resolve) => setTimeout(resolve, 300));
        return this.call<T>(path, init, attempt + 1);
      }
      this.logger.warn(`AI engine ${path.split('?')[0]} failed: ${name}`);
      throw this.unavailable();
    }
    if (response.ok) return (await response.json()) as T;

    const body = (await response.json().catch(() => null)) as {
      error?: { code?: string; message?: string; details?: unknown };
    } | null;
    const code = body?.error?.code as ErrorCode | undefined;
    if (code && PASS_THROUGH.has(code) && (ERROR_CODES as readonly string[]).includes(code)) {
      const status = response.status >= 400 && response.status < 500 ? response.status : 422;
      throw new AppError(
        status,
        code,
        body?.error?.message ?? 'The file could not be processed',
        body?.error?.details,
      );
    }
    this.logger.warn(`AI engine ${path.split('?')[0]} returned ${response.status}`);
    throw this.unavailable();
  }

  private unavailable(): AppError {
    return new AppError(503, 'AI_ENGINE_UNAVAILABLE', 'Text processing is temporarily unavailable');
  }
}

@Global()
@Module({ providers: [AiEngineClient], exports: [AiEngineClient] })
export class AiEngineModule {}
