import { Me } from '@fixit/contracts';
import { buildWorld } from '@fixit/fixtures';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { seedWorld } from '../prisma/seed-world';
import { createTestApp, TEST_NOW, type TestHarness } from './app';
import { resetDb } from './db';
import { bearer, signAccessToken } from './tokens';

let h: TestHarness;
const world = buildWorld(TEST_NOW);
beforeAll(async () => {
  h = await createTestApp();
  await resetDb(h.prisma);
  await seedWorld(h.prisma, TEST_NOW);
}, 120_000);
afterAll(async () => {
  await h.close();
});

const authAs = (userId: string) => bearer(signAccessToken(userId, ['customer']));
const getMe = async (userId: string) => {
  const res = await request(h.server).get('/api/auth/me').set(authAs(userId));
  expect(res.status).toBe(200);
  return Me.parse(res.body);
};

describe('GET /api/auth/me', () => {
  it('Olivia: customer with open-request count from the DB', async () => {
    const me = await getMe('u-olivia');
    const open = world.requests.filter(
      (r) => r.customerId === 'u-olivia' && (r.status === 'pending' || r.status === 'accepted'),
    ).length;
    expect(me).toMatchObject({
      email: 'olivia@fixit.test',
      roles: ['customer'],
      openRequestCount: open,
      provider: null,
    });
  });
  it('Marcus: roles derived fresh (token claimed only customer); pending count for p01', async () => {
    const me = await getMe('u-marcus');
    const pending = world.requests.filter((r) => r.providerId === 'p01' && r.status === 'pending').length;
    expect(me.roles).toEqual(['customer', 'provider']);
    expect(me.provider).toMatchObject({
      id: 'p01',
      businessName: 'Bell & Sons Plumbing',
      pendingRequestCount: pending,
    });
  });
  it('Kasun: draft listing → customer only, onboarding step 3', async () => {
    const me = await getMe('u-kasun');
    expect(me.roles).toEqual(['customer']);
    expect(me.provider?.onboarding).toEqual({ complete: false, step: 3 });
  });
  it('admin → roles [admin], no provider', async () => {
    expect((await getMe('u-admin')).roles).toEqual(['admin']);
  });
});
