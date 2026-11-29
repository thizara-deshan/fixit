import { PrismaClient } from '@prisma/client';
import { providerSearchText, ratingFrom } from '@fixit/contracts';
import { buildWorld } from '@fixit/fixtures';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { seedWorld, type SeedSummary } from '../prisma/seed-world';
import { verifyPassword } from '../src/infra/crypto/password';
import { TEST_NOW } from './app';
import { resetDb } from './db';
import { TEST_DATABASE_URL } from './env';

const prisma = new PrismaClient({ datasourceUrl: TEST_DATABASE_URL });
const world = buildWorld(TEST_NOW);
let summary: SeedSummary;
beforeAll(async () => {
  await resetDb(prisma);
  summary = await seedWorld(prisma, TEST_NOW);
}, 120_000);
afterAll(async () => {
  await prisma.$disconnect();
});

const PROTOTYPE_REFS = [
  'FX-2037',
  'FX-2041',
  'FX-2046',
  'FX-2050',
  'FX-2054',
  'FX-2058',
  'FX-2059',
  'FX-2061',
];

describe('seedWorld (AC1)', () => {
  it('loads the catalog and every provider profile', async () => {
    expect(await prisma.category.count()).toBe(8);
    expect(await prisma.district.count()).toBe(3);
    expect(await prisma.town.count()).toBe(18);
    expect(await prisma.providerProfile.count()).toBe(world.providers.length);
    expect(await prisma.providerProfile.count({ where: { onboardingComplete: true } })).toBe(
      world.providers.filter((p) => p.onboardingComplete).length,
    );
    const ids = (await prisma.providerProfile.findMany({ select: { id: true } })).map((p) => p.id);
    for (let i = 1; i <= 10; i++) expect(ids).toContain(`p${String(i).padStart(2, '0')}`);
  });
  it('loads the 8 prototype requests and sets request_ref_seq ≥ 2062', async () => {
    expect(await prisma.serviceRequest.count({ where: { ref: { in: PROTOTYPE_REFS } } })).toBe(8);
    expect(await prisma.serviceRequest.count()).toBe(world.requests.length);
    const [row] = await prisma.$queryRaw<{ n: number }[]>`SELECT nextval('request_ref_seq')::int AS n`;
    expect(row?.n).toBe(summary.nextRef);
    expect(summary.nextRef).toBeGreaterThanOrEqual(2062);
  });
  it('computes aggregates and searchText with the contracts functions', async () => {
    const p01 = await prisma.providerProfile.findUniqueOrThrow({
      where: { id: 'p01' },
      include: { services: true, category: true },
    });
    const expected = ratingFrom(
      world.reviews.filter((r) => r.providerId === 'p01' && r.visibility === 'visible').map((r) => r.rating),
    );
    expect([p01.ratingAvg, p01.reviewCount]).toEqual([expected.rating, expected.count]);
    expect([p01.startingPrice, p01.startingUnit]).toEqual([2500, 'per_hour']);
    expect(p01.searchText).toBe(
      providerSearchText({
        businessName: p01.businessName,
        categoryName: p01.category?.name ?? null,
        serviceNames: world.services.filter((s) => s.providerId === 'p01').map((s) => s.name),
      }),
    );
  });
  it('stores demo passwords as argon2id hashes and Google-only users without one', async () => {
    const olivia = await prisma.user.findUniqueOrThrow({ where: { email: 'olivia@fixit.test' } });
    expect(olivia.passwordHash).not.toBeNull();
    if (olivia.passwordHash) expect(await verifyPassword(olivia.passwordHash, 'demo1234')).toBe(true);
    const google = world.users.filter(
      (u) => u.authMethods.includes('google') && !u.authMethods.includes('password'),
    );
    for (const u of google) {
      const row = await prisma.user.findUniqueOrThrow({ where: { id: u.id } });
      expect([row.passwordHash, row.googleSub]).toEqual([null, `seed-google-${u.id}`]);
    }
  });
  it('fills hidden-review metadata from the audit log', async () => {
    const hidden = await prisma.review.findMany({ where: { visibility: 'hidden' } });
    expect(hidden.length).toBeGreaterThan(0);
    for (const v of hidden) expect(v.hiddenById).not.toBeNull();
  });
});
