import type { INestApplication } from '@nestjs/common';
import request from 'supertest';

export const WEB_ORIGIN = 'http://localhost:3000';

/** Session cookie as a Cookie header value. Sent explicitly because Secure cookies are
 * not replayed by supertest agents over plain HTTP. */
export interface TestSession {
  cookie: string;
  token: string;
}

export function sessionCookieFrom(setCookie: string[] | string | undefined): TestSession {
  const header = (Array.isArray(setCookie) ? setCookie : [setCookie ?? ''])
    .map((value) => value.split(';')[0] ?? '')
    .find((value) => value.startsWith('tp_session='));
  if (!header) throw new Error('No tp_session cookie in response');
  return { cookie: header, token: decodeURIComponent(header.slice('tp_session='.length)) };
}

export async function newSession(app: INestApplication): Promise<TestSession> {
  const res = await request(app.getHttpServer())
    .post('/api/session')
    .set('Origin', WEB_ORIGIN)
    .expect(200);
  return sessionCookieFrom(res.headers['set-cookie']);
}

/** supertest helpers bound to one session. */
export function as(app: INestApplication, session: TestSession) {
  const server = app.getHttpServer();
  return {
    get: (url: string) => request(server).get(url).set('Cookie', session.cookie),
    post: (url: string) =>
      request(server).post(url).set('Cookie', session.cookie).set('Origin', WEB_ORIGIN),
    patch: (url: string) =>
      request(server).patch(url).set('Cookie', session.cookie).set('Origin', WEB_ORIGIN),
    put: (url: string) =>
      request(server).put(url).set('Cookie', session.cookie).set('Origin', WEB_ORIGIN),
    delete: (url: string) =>
      request(server).delete(url).set('Cookie', session.cookie).set('Origin', WEB_ORIGIN),
  };
}
