import { StrictMode } from 'react';
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';
import { render, screen, fireEvent, within, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import type { Project } from '@testpilot/api-contract';
import Home from '@/app/page';
import ProjectPage from '@/app/projects/[id]/page';
import AccessPage from '@/app/access/page';
import { Providers } from '@/app/providers';
import { th } from '@/lib/th';

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));
vi.mock('next/navigation', () => ({
  useRouter: () => router,
  useParams: () => ({ id: project.id }),
}));
const now = '2026-12-15T10:00:00.000Z';
const project: Project = {
  id: '570e1db1-bf11-47ba-8559-8ab87a6324a8',
  name: 'ระบบจอง',
  description: 'ห้องประชุม',
  createdAt: now,
  updatedAt: now,
  lastAccessedAt: now,
  outputLanguage: 'EN',
  requirementCount: 2,
  testCaseCounts: { total: 10, draft: 3, approved: 5, rejected: 2 },
};
const token = 'a'.repeat(43);
const base = 'http://localhost:3100/api';
const projects = base + '/projects';
const path = '/projects/' + project.id;
const url = base + path;
const json = (data: unknown) => HttpResponse.json({ data });
const missing = () =>
  HttpResponse.json(
    { error: { code: 'NOT_FOUND', requestId: 'test-id', message: 'not found' } },
    { status: 404 },
  );
const server = setupServer(
  http.post(base + '/session', () => json({ created: true, expiresAt: now })),
  http.get(projects, () => json([])),
  http.get(url, () => json(project)),
  http.get(url + '/requirements', () => json([])),
);
beforeAll(() => {
  server.listen({ onUnhandledRequest: 'error' });
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
});
afterEach(() => {
  server.resetHandlers();
  vi.clearAllMocks();
  window.history.replaceState(null, '', '/');
});
afterAll(() => server.close());
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const dialog = () => within(screen.getByRole('dialog'));
const confirm = (name: string) => fireEvent.click(dialog().getByRole('button', { name }));
const home = () =>
  render(
    <Providers>
      <Home />
    </Providers>,
  );
const workspace = () =>
  render(
    <Providers>
      <ProjectPage />
    </Providers>,
  );
const access = () =>
  render(
    <StrictMode>
      <Providers>
        <AccessPage />
      </Providers>
    </StrictMode>,
  );

it('shows loading, empty dashboard and the create action', async () => {
  home();
  expect(screen.getByRole('status')).toBeVisible();
  expect(await screen.findByText(th.noProjects)).toBeVisible();
  expect(screen.getByRole('button', { name: th.create })).toBeEnabled();
});
it('sorts recent projects by access time and shows live counts', async () => {
  server.use(
    http.get(projects, () =>
      json([
        { ...project, id: 'other', name: 'เก่า', lastAccessedAt: '2020-01-01T00:00:00Z' },
        project,
      ]),
    ),
  );
  home();
  await screen.findByText(th.recent);
  expect(screen.getAllByRole('link')[0]).toHaveAttribute('href', path);
  expect(screen.getAllByText('ข้อกำหนด 2 · กรณีทดสอบ 10')).toHaveLength(2);
  expect(screen.getAllByText('ฉบับร่าง 3 · อนุมัติแล้ว 5 · ไม่รับ 2')).toHaveLength(2);
});
it('can retry dashboard failures', async () => {
  server.use(http.get(projects, () => HttpResponse.error(), { once: true }));
  home();
  expect(await screen.findByRole('alert')).toHaveTextContent(th.offline);
  click(th.retry);
  expect(await screen.findByText(th.noProjects)).toBeVisible();
});
it('validates Thai inputs, defaults to EN and exposes a copyable link only until dismissed', async () => {
  let body: unknown;
  const copy = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: copy } });
  server.use(
    http.post(projects, async ({ request }) => {
      body = await request.json();
      return json({ project, accessLink: { token, issuedAt: now } });
    }),
  );
  home();
  await screen.findByText(th.noProjects);
  click(th.create);
  expect(dialog().getByLabelText(th.languages.EN)).toBeChecked();
  confirm(th.create);
  expect(await screen.findByText(th.nameError)).toBeVisible();
  const name = dialog().getByLabelText(th.name);
  fireEvent.change(name, { target: { value: 'x'.repeat(201) } });
  expect(await screen.findByText(th.longName)).toBeVisible();
  fireEvent.change(name, { target: { value: '  ระบบจอง  ' } });
  fireEvent.click(dialog().getByLabelText(th.languages.TH));
  confirm(th.create);
  await screen.findByText(th.linkTitle);
  expect(screen.getByRole('dialog')).toHaveTextContent(th.once);
  expect(body).toEqual({ name: project.name, description: null, outputLanguage: 'TH' });
  const link = window.location.origin + '/access#t=' + token;
  expect(screen.getByLabelText(th.link)).toHaveValue(link);
  click(th.copy);
  await screen.findByText(th.copied);
  expect(copy).toHaveBeenCalledWith(link);
  click(th.open);
  expect(router.push).toHaveBeenCalledWith(path);
  expect(screen.queryByDisplayValue(link)).toBeNull();
  click(th.create);
  expect(screen.queryByDisplayValue(link)).toBeNull();
});
it('keeps the form open on save error', async () => {
  server.use(http.post(projects, () => HttpResponse.error()));
  home();
  click(th.create);
  fireEvent.change(dialog().getByLabelText(th.name), { target: { value: 'งาน' } });
  confirm(th.create);
  expect(await dialog().findByRole('alert')).toHaveTextContent(th.offline);
  expect(dialog().getByLabelText(th.name)).toHaveValue('งาน');
});
it('loads the workspace with empty requirements and disabled generation', async () => {
  workspace();
  expect(screen.getByRole('status')).toBeVisible();
  expect(await screen.findByText(th.noRequirements)).toBeVisible();
  expect(screen.getByRole('button', { name: th.generate })).toBeDisabled();
  expect(screen.getByText(th.later)).toBeVisible();
});
it('reports inaccessible projects without loading requirements', async () => {
  const get = vi.fn(() => json([]));
  server.use(http.get(url, missing), http.get(url + '/requirements', get));
  workspace();
  expect(await screen.findByRole('alert')).toHaveTextContent(th.errors.NOT_FOUND);
  expect(get).not.toHaveBeenCalled();
});
it('retries the requirements list independently', async () => {
  server.use(
    http.get(url + '/requirements', () => HttpResponse.error(), { once: true }),
    http.get(url + '/requirements', () =>
      json([{ id: 'one', title: 'เข้าสู่ระบบ', itemCount: 4, updatedAt: now }]),
    ),
  );
  workspace();
  expect(await screen.findByRole('alert')).toHaveTextContent(th.offline);
  click(th.retry);
  expect(await screen.findByText('เข้าสู่ระบบ')).toBeVisible();
});
it('edits project details and output language', async () => {
  let body: unknown;
  server.use(
    http.patch(url, async ({ request }) => {
      body = await request.json();
      return json({ ...project, name: 'งานใหม่', outputLanguage: 'TH' });
    }),
  );
  workspace();
  await screen.findByText(project.name);
  click(th.edit);
  expect(dialog().getByLabelText(th.name)).toHaveValue(project.name);
  fireEvent.change(dialog().getByLabelText(th.name), { target: { value: 'งานใหม่' } });
  fireEvent.click(dialog().getByLabelText(th.languages.TH));
  confirm(th.save);
  expect(await screen.findByText('งานใหม่')).toBeVisible();
  expect(body).toMatchObject({
    name: 'งานใหม่',
    outputLanguage: 'TH',
    description: project.description,
  });
});
it('requires explicit confirmation before DELETE and handles 204', async () => {
  const remove = vi.fn(() => new HttpResponse(null, { status: 204 }));
  const read = vi.fn(() => json(project));
  server.use(http.get(url, read), http.delete(url, remove));
  workspace();
  await screen.findByText(project.name);
  click(th.remove);
  expect(dialog().getByText(/ไม่สามารถย้อนกลับได้/)).toBeVisible();
  confirm(th.cancel);
  expect(remove).not.toHaveBeenCalled();
  click(th.remove);
  confirm(th.remove);
  await waitFor(() => expect(router.replace).toHaveBeenCalledWith('/'));
  expect(remove).toHaveBeenCalledOnce();
  expect(read).toHaveBeenCalledOnce();
});
it('warns before replacing the link and drops the new token on close', async () => {
  const rotate = vi.fn(() => json({ token, issuedAt: now }));
  server.use(http.post(url + '/access-links', rotate));
  workspace();
  await screen.findByText(project.name);
  click('สร้างลิงก์ใหม่');
  expect(dialog().getByRole('heading', { name: 'สร้างลิงก์ใหม่' })).toBeVisible();
  expect(screen.getByRole('dialog')).toHaveTextContent(th.rotateWarning);
  expect(rotate).not.toHaveBeenCalled();
  confirm('สร้างลิงก์ใหม่');
  await screen.findByText(th.linkTitle);
  expect(screen.getByRole('dialog')).toHaveTextContent(th.once);
  expect(rotate).toHaveBeenCalledOnce();
  click(th.done);
  expect(screen.queryByLabelText(th.link)).toBeNull();
});
it('exchanges the fragment once in Strict Mode, only in the POST body, then clears history', async () => {
  const requests: string[] = [];
  let body: unknown;
  const log = ({ request }: { request: Request }) => {
    requests.push(request.url);
  };
  server.events.on('request:start', log);
  try {
    server.use(
      http.post(base + '/access-links/exchange', async ({ request }) => {
        body = await request.json();
        return json({ projectId: project.id });
      }),
    );
    window.history.replaceState({ key: 42 }, '', '/access#t=' + token);
    access();
    expect(screen.getByText(th.opening)).toBeVisible();
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith(path));
    expect(body).toEqual({ token });
    expect(requests.filter((u) => u.endsWith('/exchange'))).toEqual([
      base + '/access-links/exchange',
    ]);
    expect(requests.every((u) => !u.includes(token) && !new URL(u).search)).toBe(true);
    expect(window.location.hash).toBe('');
    expect(window.history.state).toEqual({ key: 42 });
  } finally {
    server.events.removeListener('request:start', log);
  }
});
it.each(['', '#t=bad', '#t=' + token])(
  'clears missing, invalid or revoked fragments (%#)',
  async (hash) => {
    server.use(http.post(base + '/access-links/exchange', missing));
    window.history.replaceState(null, '', '/access' + hash);
    access();
    expect(await screen.findByRole('alert')).toHaveTextContent(th.invalidLink);
    expect(window.location.hash).toBe('');
    expect(router.replace).not.toHaveBeenCalled();
  },
);
it('clears the fragment on network failure', async () => {
  server.use(http.post(base + '/access-links/exchange', () => HttpResponse.error()));
  window.history.replaceState(null, '', '/access#t=' + token);
  access();
  expect(await screen.findByRole('alert')).toHaveTextContent(th.offline);
  expect(window.location.hash).toBe('');
});
