import { randomUUID } from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import { CATEGORIES, DISTRICTS, TOWNS } from '@fixit/fixtures';
import { seedCatalog } from '../prisma/seed-world';
import { hashPassword } from '../src/infra/crypto/password';
import { randomToken, sha256 } from '../src/infra/crypto/tokens';
import type { SignedInPersona } from './matrix';

export const MATRIX_PASSWORD = 'demo1234';
const FAR_FUTURE = new Date('2099-01-01T00:00:00.000Z');

export interface MatrixWorld {
  users: Record<SignedInPersona, { id: string }>;
  listings: { provider: string; otherProvider: string }; // L1, L2
  /** Not a persona: only the login rows use it, so no other row can change its password (D-9). */
  login: { id: string; email: string; password: string };
  admin: { email: string; password: string };
  /** A fresh, valid fx_rt value for `userId` (refresh tokens are single-use). */
  mintRefreshToken: (userId: string) => Promise<string>;
  /** A fresh, valid email-link token. */
  mintEmailToken: (userId: string, type: 'confirm_email' | 'reset_password') => Promise<string>;
}

const ID: Record<SignedInPersona, string> = {
  customer: 'm-customer',
  otherCustomer: 'm-other-customer',
  provider: 'm-provider',
  otherProvider: 'm-other-provider',
  admin: 'm-admin',
  suspended: 'm-suspended',
};

/** Minimal persona world for the authorization matrix (ARCH §9.3). Later milestones add R1, V1, … here. */
export async function createMatrixWorld(prisma: PrismaClient): Promise<MatrixWorld> {
  await seedCatalog(prisma, { categories: CATEGORIES, districts: DISTRICTS, towns: TOWNS });
  const confirmed = new Date('2026-01-01T00:00:00.000Z');
  const passwordHash = await hashPassword(MATRIX_PASSWORD);
  await prisma.user.createMany({
    data: (Object.keys(ID) as SignedInPersona[]).map((p) => ({
      id: ID[p],
      email: `${ID[p]}@matrix.test`,
      fullName: `Matrix ${p}`,
      passwordHash,
      isAdmin: p === 'admin',
      status: p === 'suspended' ? ('suspended' as const) : ('active' as const),
      emailConfirmedAt: confirmed,
      mobile: '+94771234567',
    })),
  });
  await prisma.user.create({
    data: {
      id: 'm-login',
      email: 'm-login@matrix.test',
      fullName: 'Matrix login',
      passwordHash,
      emailConfirmedAt: confirmed,
    },
  });
  const listing = (id: string, userId: string, businessName: string) => ({
    id,
    userId,
    businessName,
    bio: 'Matrix test listing.',
    yearsExperience: 5,
    categoryId: 'plumbing',
    baseTownId: 'colombo',
    onboardingStep: 5,
    onboardingComplete: true,
    publishedAt: confirmed,
  });
  await prisma.providerProfile.createMany({
    data: [
      listing('m-l1', ID.provider, 'Matrix Plumbing One'),
      listing('m-l2', ID.otherProvider, 'Matrix Plumbing Two'),
    ],
  });
  return {
    users: Object.fromEntries(
      (Object.keys(ID) as SignedInPersona[]).map((p) => [p, { id: ID[p] }]),
    ) as MatrixWorld['users'],
    listings: { provider: 'm-l1', otherProvider: 'm-l2' },
    login: { id: 'm-login', email: 'm-login@matrix.test', password: MATRIX_PASSWORD },
    admin: { email: `${ID.admin}@matrix.test`, password: MATRIX_PASSWORD },
    mintRefreshToken: async (userId) => {
      const raw = randomToken();
      await prisma.refreshToken.create({
        data: { userId, familyId: randomUUID(), tokenHash: sha256(raw), expiresAt: FAR_FUTURE },
      });
      return raw;
    },
    mintEmailToken: async (userId, type) => {
      const raw = randomToken();
      await prisma.authToken.create({
        data: { userId, type, tokenHash: sha256(raw), expiresAt: FAR_FUTURE },
      });
      return raw;
    },
  };
}
