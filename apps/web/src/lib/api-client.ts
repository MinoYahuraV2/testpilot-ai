import axios, { type AxiosRequestConfig } from 'axios';
import {
  sessionResponseSchema,
  type ApiErrorBody,
  type ApiSuccess,
  type SessionResponse,
} from '@testpilot/api-contract';
import type { HealthResponse } from '@testpilot/shared-types';

const http = axios.create({
  baseURL: '/api',
  withCredentials: true,
  timeout: 15000,
  allowAbsoluteUrls: false,
});

export class NetworkError extends Error {}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly problem: ApiErrorBody['error'],
    readonly gatewayFailure = false,
  ) {
    super(problem.message);
    this.name = 'ApiError';
  }
}

async function send<T>(config: AxiosRequestConfig) {
  try {
    return await http.request<T>(config);
  } catch (error) {
    if (!axios.isAxiosError<ApiErrorBody>(error)) throw error;
    const response = error.response;
    if (!response) throw new NetworkError();
    const problem = response.data?.error;
    throw new ApiError(
      response.status,
      problem?.message
        ? problem
        : {
            code: 'INTERNAL_ERROR',
            message: 'Invalid response',
            requestId: String(response.headers['x-request-id'] ?? ''),
          },
      !problem?.message && response.status >= 500,
    );
  }
}

async function envelope<T, M = undefined>(config: AxiosRequestConfig) {
  const { data: body } = await send<ApiSuccess<T, M>>(config);
  if (!body || typeof body !== 'object' || !('data' in body))
    throw new Error('Unexpected API response.');
  return body;
}

// The promise identifies the session generation, including requests still in flight.
export function createApiClient() {
  let session: Promise<SessionResponse> | undefined;
  function bootstrap() {
    session ??= envelope<SessionResponse>({ method: 'post', url: '/session' })
      .then(({ data }) => sessionResponseSchema.parse(data))
      .catch((error) => {
        session = undefined;
        throw error;
      });
    return session;
  }
  async function withSession<T>(run: () => Promise<T>) {
    const current = bootstrap();
    await current;
    try {
      return await run();
    } catch (error) {
      if (!(
        error instanceof ApiError &&
        error.status === 401 &&
        error.problem.code === 'SESSION_REQUIRED'
      ))
        throw error;
      if (session === current) session = undefined;
      await bootstrap();
      return run();
    }
  }
  function request<T, M = undefined>(config: AxiosRequestConfig) {
    return withSession(() => envelope<T, M>(config));
  }
  async function remove(url: string) {
    await withSession(() => send<void>({ method: 'delete', url }));
  }
  async function health() {
    await bootstrap();
    const {
      data: body,
      status,
      headers,
    } = await send<HealthResponse | ApiErrorBody>({
      url: '/health',
      validateStatus: (status) => status === 200 || status === 503,
    });
    if (body && typeof body === 'object' && 'error' in body) throw new ApiError(status, body.error);
    const requestId = status >= 500 ? String(headers['x-request-id'] ?? '') : undefined;
    if (!body?.checks)
      throw new ApiError(status, {
        code: 'INTERNAL_ERROR',
        message: 'Unexpected health response.',
        requestId: requestId ?? '',
      });
    return { ...body, requestId };
  }
  return { bootstrap, request, remove, health };
}
export const api = createApiClient();
