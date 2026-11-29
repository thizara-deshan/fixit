import type { PrismaClient } from '@prisma/client';
import { CATEGORIES, DISTRICTS, TOWNS } from '@fixit/fixtures';
import { seedCatalog } from '../prisma/seed-world';
import type { SignedInPersona } from './matrix';

export interface MatrixWorld {
  users: Record<SignedInPersona, { id: string }>;
  listings: { provider: string; otherProvider: string }; // L1, L2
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
  await prisma.user.createMany({
    data: (Object.keys(ID) as SignedInPersona[]).map((p) => ({
      id: ID[p],
      email: `${ID[p]}@matrix.test`,
      fullName: `Matrix ${p}`,
      isAdmin: p === 'admin',
      status: p === 'suspended' ? ('suspended' as const) : ('active' as const),
      emailConfirmedAt: confirmed,
      mobile: '+94771234567',
    })),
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
  };
}
