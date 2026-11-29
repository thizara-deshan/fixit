import { ErrorEnvelope } from '@fixit/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ENV } from '../src/config/config.module';
import { Clock } from '../src/infra/clock/clock';
import { MailService } from '../src/infra/mail/mail.service';
import { MemoryMailService } from '../src/infra/mail/memory.mail';
import { createTestApp, TEST_NOW, type TestHarness } from './app';
import { resetDb } from './db';

let h: TestHarness;
beforeAll(async () => {
  h = await createTestApp();
  await resetDb(h.prisma);
});
afterAll(async () => {
  await h.close();
});

describe('harness (AC5)', () => {
  it('boots with FakeClock, MemoryMail, temp storage and ENABLE_JOBS=false', () => {
    expect(h.app.get(Clock).now().toISOString()).toBe(TEST_NOW.toISOString());
    expect(h.app.get(MailService)).toBeInstanceOf(MemoryMailService);
    expect(h.app.get<symbol, { ENABLE_JOBS: boolean; STORAGE_LOCAL_DIR: string }>(ENV)).toMatchObject({
      ENABLE_JOBS: false,
      STORAGE_LOCAL_DIR: h.storageDir,
    });
  });
  it('starts each file from an empty, migrated database', async () => {
    expect(await h.prisma.user.count()).toBe(0);
    const [row] = await h.prisma.$queryRaw<{ n: number }[]>`SELECT nextval('request_ref_seq')::int AS n`;
    expect(row?.n).toBe(2062);
  });
});

describe('GET /api/health', () => {
  it('returns {ok:true, db:true} with an x-request-id header', async () => {
    const res = await request(h.server).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true, db: true });
    expect(res.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
  });
  it('reuses an incoming x-request-id', async () => {
    const res = await request(h.server).get('/api/health').set('x-request-id', 'proxy-123');
    expect(res.headers['x-request-id']).toBe('proxy-123');
  });
});

describe('error envelope (AC6)', () => {
  it('unknown route → 404 NOT_FOUND with requestId', async () => {
    const res = await request(h.server).get('/api/does-not-exist');
    expect(res.status).toBe(404);
    const body = ErrorEnvelope.parse(res.body);
    expect(body.error.code).toBe('NOT_FOUND');
    expect(body.error.requestId).toBe(res.headers['x-request-id']);
  });
});
