import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { RateLimiter } from '../src/common/rate-limit/rate-limiter';
import { createTestApp, TEST_NOW, type TestHarness } from './app';
import { createUser, DEMO_PASSWORD, errorOf } from './auth-helpers';
import { resetDb } from './db';
import { bearer, signAccessToken } from './tokens';

let h: TestHarness;
beforeAll(async () => {
  h = await createTestApp();
  await resetDb(h.prisma);
});
afterAll(async () => {
  await h.close();
});
beforeEach(() => {
  h.app.get(RateLimiter).reset();
  h.clock.set(TEST_NOW);
});

const loginAt = (path: string, email: string, password: string) =>
  request(h.server).post(path).send({ email, password });

describe('rate limits (AC6)', () => {
  it('6th login within a minute for the same IP+email → 429 RATE_LIMITED, even with the right password', async () => {
    await createUser(h.prisma, { email: 'rl@limit.test' });
    for (let i = 0; i < 5; i++)
      expect((await loginAt('/api/auth/login', 'rl@limit.test', 'nope12345')).status).toBe(401);
    const sixth = await loginAt('/api/auth/login', 'rl@limit.test', DEMO_PASSWORD);
    expect([sixth.status, errorOf(sixth).code]).toEqual([429, 'RATE_LIMITED']);
    expect((await loginAt('/api/auth/login', 'other@limit.test', 'nope12345')).status).toBe(401); // other email: own bucket
    expect((await loginAt('/api/auth/admin/login', 'rl@limit.test', DEMO_PASSWORD)).status).toBe(429); // shared bucket
    h.clock.advance(60_000);
    expect((await loginAt('/api/auth/login', 'rl@limit.test', DEMO_PASSWORD)).status).toBe(200);
  });
  it('resend confirmation twice within 60 s → 429; fine again after 60 s', async () => {
    const u = await createUser(h.prisma, { email: 'resend@limit.test', confirmed: false });
    const resend = () =>
      request(h.server)
        .post('/api/auth/resend-confirmation')
        .set(bearer(signAccessToken(u.id, ['customer'])));
    expect((await resend()).status).toBe(204);
    expect((await resend()).status).toBe(429);
    h.clock.advance(60_000);
    expect((await resend()).status).toBe(204);
  });
  it('forgot-password: 4th request for one email within an hour → 429', async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 4; i++)
      statuses.push(
        (await request(h.server).post('/api/auth/forgot-password').send({ email: 'x@limit.test' })).status,
      );
    expect(statuses).toEqual([204, 204, 204, 429]);
  });
});
