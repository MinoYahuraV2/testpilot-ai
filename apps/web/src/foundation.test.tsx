import { th } from '@/lib/th';
import Home from '@/app/status/page';
import { ERROR_CODES } from '@testpilot/api-contract';
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';
import { fireEvent, render, renderHook, screen } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { ApiError, createApiClient } from '@/lib/api-client';
import { LoadingState, EmptyState, ErrorState } from '@/components/states';
import { Providers, SessionGate } from '@/app/providers';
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
  expect(screen.getByRole('status')).toHaveTextContent('กำลังโหลด');
  view.rerender(<EmptyState description="ลองค้นหาอีกครั้ง" />);
  expect(screen.getByRole('heading')).toHaveTextContent('ยังไม่มีข้อมูล');
  expect(screen.getByText('ลองค้นหาอีกครั้ง')).toBeVisible();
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
  expect(screen.getByRole('alert')).toHaveTextContent('รหัสอ้างอิง request-123');
  fireEvent.click(screen.getByRole('button', { name: 'ลองอีกครั้ง' }));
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
      <SessionGate>
        <p>Ready</p>
      </SessionGate>
    </Providers>,
  );
  expect(screen.queryByText('Ready')).toBeNull();
  expect(await screen.findByRole('alert')).not.toHaveTextContent('limited-id');
  fireEvent.click(screen.getByRole('button', { name: 'ลองอีกครั้ง' }));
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

it.each([
  [
    'ARCHIVE_EXPANSION_TOO_LARGE',
    undefined,
    'ไฟล์ Word นี้มีเนื้อหาข้างในใหญ่ผิดปกติ กรุณาบันทึกไฟล์ใหม่หรือคัดลอกข้อความมาวางแทน',
  ],
  ['FILE_TOO_LARGE', undefined, 'ไฟล์มีขนาดเกิน 10 MB กรุณาลดขนาดไฟล์แล้วลองอีกครั้ง'],
  [
    'TEXT_TOO_LONG',
    { field: 'items' },
    'ข้อความของทุกรายการรวมกันยาวเกินกำหนด กรุณาย่อข้อความหรือแบ่งเป็นหลายข้อกำหนด',
  ],
  ['TEXT_TOO_LONG', { field: 'content' }, th.errors.TEXT_TOO_LONG],
] as const)('explains %s with details %j', (code, details, expected) => {
  const error = new ApiError(413, { code, details, message: 'Technical details', requestId: 'id' });
  render(<ErrorState error={error} />);
  expect(screen.getByRole('alert')).toHaveTextContent(expected);
});

it.each(ERROR_CODES)('shows Thai guidance for %s', (code) => {
  const error = new ApiError(400, { code, message: 'Technical details', requestId: 'hidden-id' });
  render(<ErrorState error={error} />);
  const alert = screen.getByRole('alert');
  expect(alert).toHaveTextContent(th.errors[code]);
  expect(alert).toHaveTextContent(/[ก-๙]/);
  expect(alert).not.toHaveTextContent(/Technical details|hidden-id/);
});

it('preserves the status description when the API is offline', async () => {
  server.use(
    http.get(base + '/health', () => HttpResponse.error()),
    http.post(base + '/session', () => HttpResponse.error()),
  );
  render(
    <Providers>
      <Home />
    </Providers>,
  );
  expect(screen.getByRole('heading', { name: 'TestPilot AI' })).toBeVisible();
  expect(screen.getByText(/เปลี่ยนข้อกำหนดซอฟต์แวร์/)).toBeVisible();
  expect(screen.getByRole('heading', { name: 'สถานะระบบ' })).toBeVisible();
  expect(await screen.findByRole('alert')).toHaveTextContent('เชื่อมต่อระบบไม่ได้');
  expect(screen.getByRole('button', { name: 'ลองอีกครั้ง' })).toBeVisible();
});

it('hides proxy failure details and preserves the reference', async () => {
  server.use(
    http.post(base + '/session', () =>
      HttpResponse.text('HTTP 500', { status: 500, headers: { 'x-request-id': 'proxy-123' } }),
    ),
  );
  const error = await createApiClient()
    .bootstrap()
    .catch((e) => e);
  render(<ErrorState error={error} />);
  const alert = screen.getByRole('alert');
  expect(alert).toHaveTextContent('เชื่อมต่อระบบไม่ได้');
  expect(alert).toHaveTextContent('รหัสอ้างอิง proxy-123');
  expect(alert).not.toHaveTextContent('HTTP');
});

it('shows service labels, Gregorian dates and refresh feedback in Thai', async () => {
  server.use(
    http.get(base + '/health', () =>
      HttpResponse.json({
        status: 'ok',
        checks: { database: 'up', redis: 'up' },
        version: '1.0',
        timestamp: '2026-12-15T00:00:00.000Z',
      }),
    ),
  );
  render(
    <Providers>
      <Home />
    </Providers>,
  );
  expect(await screen.findByText('บริการหลัก')).toBeVisible();
  expect(screen.getByText('ฐานข้อมูล')).toBeVisible();
  expect(screen.getByText('ระบบแคช')).toBeVisible();
  expect(screen.getByText(/ตรวจสอบล่าสุด.*2026/)).toBeVisible();
  expect(screen.getByText(/ตรวจสอบอัตโนมัติทุก 10 วินาที/)).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'ตรวจสอบอีกครั้ง' }));
  expect(await screen.findByText('อัปเดตสถานะระบบแล้ว')).toBeVisible();
});
