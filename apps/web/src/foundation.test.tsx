import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';
import { fireEvent, render, renderHook, screen } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { ApiError, createApiClient } from '@/lib/api-client';
import { LoadingState, EmptyState, ErrorState } from '@/components/states';
import { Providers } from '@/app/providers';
import { useProjectForm } from '@/lib/use-project-form';

const base = 'http://localhost:3100/api';
const session = () =>
  HttpResponse.json({ data: { created: true, expiresAt: '2030-01-01T00:00:00.000Z' } });
const denied = () =>
  HttpResponse.json(
    { error: { code: 'SESSION_REQUIRED', message: 'Session required', requestId: 'request-1' } },
    { status: 401 },
  );
const server = setupServer(http.post(base + '/session', session));
beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

it('announces loading and explains an empty result', () => {
  const view = render(<LoadingState />);
  expect(screen.getByRole('status')).toHaveTextContent('Loading');
  view.rerender(<EmptyState title="No results" description="Adjust your search." />);
  expect(screen.getByRole('heading')).toHaveTextContent('No results');
  expect(screen.getByText('Adjust your search.')).toBeVisible();
});

it('preserves error details and shows the support ID on server failures', async () => {
  const problem = {
    code: 'INTERNAL_ERROR',
    message: 'Server error',
    requestId: 'request-123',
    details: { field: 'name' },
  };
  server.use(
    http.get(base + '/limits', () => HttpResponse.json({ error: problem }, { status: 500 })),
  );
  const error = await createApiClient()
    .request({ url: '/limits' })
    .catch((e) => e);
  expect(error).toBeInstanceOf(ApiError);
  expect(error.problem).toEqual(problem);
  const retry = vi.fn();
  render(<ErrorState error={error} retry={retry} />);
  expect(screen.getByRole('alert')).toHaveTextContent('request-123');
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  expect(retry).toHaveBeenCalledOnce();
});

it('holds children until session creation succeeds and allows manual recovery', async () => {
  server.use(
    http.post(
      base + '/session',
      () =>
        HttpResponse.json(
          { error: { message: 'Try later', code: 'RATE_LIMITED', requestId: 'limited-id' } },
          { status: 429 },
        ),
      { once: true },
    ),
  );
  render(
    <Providers>
      <p>Ready</p>
    </Providers>,
  );
  expect(screen.queryByText('Ready')).toBeNull();
  expect(await screen.findByRole('alert')).not.toHaveTextContent('limited-id');
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  expect(await screen.findByText('Ready')).toBeVisible();
});

it('shares bootstrap and renewal, then returns typed data and metadata', async () => {
  const calls: string[] = [];
  let attempts = 0;
  server.use(
    http.post(base + '/session', () => {
      calls.push('session');
      return session();
    }),
    http.get(base + '/projects', () => {
      calls.push('projects');
      return ++attempts <= 2 ? denied() : HttpResponse.json({ data: ['one'], meta: { total: 1 } });
    }),
  );
  const client = createApiClient();
  const load = () => client.request<string[], { total: number }>({ url: '/projects' });
  const results = await Promise.all([load(), load()]);
  expect(calls[0]).toBe('session');
  expect(calls.filter((c) => c === 'session')).toHaveLength(2);
  expect(attempts).toBe(4);
  for (const result of results) expect(result).toEqual({ data: ['one'], meta: { total: 1 } });
});
it('stops after one replay and never renews on an unrelated 401', async () => {
  let count = 0;
  server.use(
    http.get(base + '/projects', () => {
      count++;
      return denied();
    }),
  );
  const client = createApiClient();
  await expect(client.request({ url: '/projects' })).rejects.toMatchObject({ status: 401 });
  expect(count).toBe(2);
  server.use(
    http.get(base + '/projects', () => {
      count++;
      return HttpResponse.json({ error: { code: 'OTHER', message: 'Denied' } }, { status: 401 });
    }),
  );
  await expect(client.request({ url: '/projects' })).rejects.toMatchObject({ status: 401 });
  expect(count).toBe(3);
});
it('retains raw degraded health checks', async () => {
  server.use(
    http.get(base + '/health', () =>
      HttpResponse.json(
        { status: 'degraded', checks: { database: 'up', redis: 'down' } },
        { status: 503, headers: { 'x-request-id': 'health-503' } },
      ),
    ),
  );
  expect(await createApiClient().health()).toMatchObject({
    checks: { redis: 'down' },
    requestId: 'health-503',
  });
});
it('applies the shared contract transformations on submit', async () => {
  const { result } = renderHook(() => useProjectForm());
  result.current.setValue('name', '  ทดสอบ  ');
  const submit = vi.fn();
  await result.current.handleSubmit(submit)();
  expect(submit.mock.calls[0]?.[0]).toEqual({
    name: 'ทดสอบ',
    description: null,
    outputLanguage: 'EN',
  });
});
