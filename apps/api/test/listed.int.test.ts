import { Prisma, PrismaClient } from '@prisma/client';
import { buildWorld } from '@fixit/fixtures';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { seedWorld } from '../prisma/seed-world';
import { LISTED_FROM, LISTED_SQL, LISTED_WHERE } from '../src/modules/catalog/listed.repo';
import { TEST_NOW } from './app';
import { listedProviders } from './catalog-oracle';
import { TEST_DATABASE_URL } from './env';

const prisma = new PrismaClient({ datasourceUrl: TEST_DATABASE_URL });
const byId = (a: string, b: string) => a.localeCompare(b);
beforeAll(async () => {
  await seedWorld(prisma, TEST_NOW);
}, 120_000);
afterAll(async () => {
  await prisma.$disconnect();
});

describe('listed predicate (BR-01, decision 009 §1)', () => {
  it('LISTED_WHERE and LISTED_SQL select exactly the oracle providers', async () => {
    const expected = listedProviders(buildWorld(TEST_NOW))
      .map((p) => p.id)
      .sort(byId);
    const viaPrisma = (await prisma.providerProfile.findMany({ where: LISTED_WHERE, select: { id: true } }))
      .map((r) => r.id)
      .sort(byId);
    const viaSql = (
      await prisma.$queryRaw<{ id: string }[]>(
        Prisma.sql`SELECT p.id FROM ${LISTED_FROM} WHERE ${LISTED_SQL}`,
      )
    )
      .map((r) => r.id)
      .sort(byId);
    expect(viaPrisma).toEqual(expected);
    expect(viaSql).toEqual(expected);
  });
});
