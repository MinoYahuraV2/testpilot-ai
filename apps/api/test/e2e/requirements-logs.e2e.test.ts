import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestApp } from '../support/app.js';
import { as, newSession } from '../support/session.js';

/**
 * AC10: no requirement content, file names or file content in the API logs.
 * Own file: log capture needs the first app created in the file.
 */
describe('requirement content never reaches the logs', () => {
  let app: INestApplication;
  let logs: string[];

  beforeAll(async () => {
    ({ app, logs } = await createTestApp({ captureLogs: true }));
  });
  afterAll(async () => {
    await app?.close();
  });

  it('across preview, upload, save, edit and errors', async () => {
    const marker = 'ZQXJ-secret-ข้อกำหนดลับ';
    const fileName = `ลับมาก-${marker}.txt`;
    const session = await newSession(app);
    const projectId = (
      await as(app, session).post('/api/projects').send({ name: marker }).expect(201)
    ).body.data.project.id;

    await as(app, session)
      .post(`/api/projects/${projectId}/requirements/preview`)
      .send({ text: `- ${marker}` })
      .expect(200);
    await as(app, session)
      .post(`/api/projects/${projectId}/requirements/preview`)
      .send({ text: `${marker}`.repeat(5000) })
      .expect(413);
    const uploaded = await as(app, session)
      .post(`/api/projects/${projectId}/uploads`)
      .attach('file', Buffer.from(`- ${marker}`), fileName)
      .expect(201);
    await as(app, session)
      .post(`/api/projects/${projectId}/uploads`)
      .attach('file', Buffer.from(`MZ${marker}`), `${marker}.pdf`)
      .expect(415);
    const saved = await as(app, session)
      .post(`/api/projects/${projectId}/requirements`)
      .send({
        title: marker,
        sourceType: 'TXT',
        content: uploaded.body.data.text,
        uploadedFileId: uploaded.body.data.uploadedFileId,
        items: uploaded.body.data.items,
      })
      .expect(201);
    await as(app, session)
      .patch(`/api/requirements/${saved.body.data.id}`)
      .send({ items: [{ code: 'REQ-999', content: marker }] })
      .expect(400);

    const all = logs.join('');
    expect(all).toContain('/api/projects/');
    expect(all).toContain('/uploads');
    expect(all).not.toContain('ZQXJ');
    expect(all).not.toContain('ข้อกำหนดลับ');
    expect(all).not.toContain('ลับมาก');
    expect(all).not.toContain(encodeURIComponent('ข้อกำหนดลับ'));
  });
});
