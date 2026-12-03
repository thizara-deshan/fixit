import { randomUUID } from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import { CATEGORIES, DISTRICTS, TOWNS } from '@fixit/fixtures';
import { seedCatalog } from '../prisma/seed-world';
import { solidPng } from '../src/infra/storage/png';
import type { StorageService } from '../src/infra/storage/storage.service';
import { hashPassword } from '../src/infra/crypto/password';
import { randomToken, sha256 } from '../src/infra/crypto/tokens';
import type { SignedInPersona } from './matrix';

export const MATRIX_PASSWORD = 'demo1234';
const FAR_FUTURE = new Date('2099-01-01T00:00:00.000Z');

export interface MatrixWorld {
  users: Record<SignedInPersona, { id: string }>;
  listings: { provider: string; otherProvider: string }; // L1, L2
  r1: { id: string; ref: string }; // completed request: customer → L1
  v1: { id: string }; // the customer's visible review of L1 on R1
  /** A new photo key on L2 per call, blob included (files_photo row; the photo rows replace/remove L2's photo). */
  mintPhoto: () => Promise<string>;
  /** A new service on L1 per call (PATCH/DELETE service rows). L1 keeps m-l1-s1, so services_min never fires. */
  mintService: () => Promise<string>;
  /** A new staged trade_certificate on L1 per call, blob included (document delete + files rows). */
  mintDocument: () => Promise<string>;
  /** A fresh request customer → L1 per call (M18 transition rows; M19 review row). Pending ones expire 25 Nov 00:00 Colombo; completed ones were completed 21 Nov and are not reviewed. */
  mintRequest: (status: 'pending' | 'accepted' | 'completed', preferredDate?: string) => Promise<string>;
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
export async function createMatrixWorld(prisma: PrismaClient, storage: StorageService): Promise<MatrixWorld> {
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
  const listing = (id: string, userId: string, businessName: string, price: number) => ({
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
    startingPrice: price,
    startingUnit: 'per_hour' as const,
    searchText: `${businessName.toLowerCase()} plumbing leak repair`,
  });
  await prisma.providerProfile.createMany({
    data: [
      listing('m-l1', ID.provider, 'Matrix Plumbing One', 2500),
      listing('m-l2', ID.otherProvider, 'Matrix Plumbing Two', 3000),
    ],
  });
  await prisma.service.createMany({
    data: [
      {
        id: 'm-l1-s1',
        providerId: 'm-l1',
        name: 'Leak repair',
        nameKey: 'leak repair',
        price: 2500,
        unit: 'per_hour',
      },
      {
        id: 'm-l2-s1',
        providerId: 'm-l2',
        name: 'Leak repair',
        nameKey: 'leak repair',
        price: 3000,
        unit: 'per_hour',
      },
    ],
  });
  await prisma.serviceArea.createMany({
    data: [
      { providerId: 'm-l1', townId: 'colombo', isBase: true },
      { providerId: 'm-l2', townId: 'colombo', isBase: true },
    ],
  });
  // D-11: the customer personas have drafts, so U routes with owner 'self' find one instead of 404.
  const draftBio = 'Matrix draft bio, long enough to pass validation.';
  await prisma.providerProfile.createMany({
    data: [
      {
        id: 'm-d1',
        userId: ID.customer,
        businessName: 'Matrix Draft One',
        bio: draftBio,
        yearsExperience: 2,
        onboardingStep: 2,
      },
      {
        id: 'm-d2',
        userId: ID.otherCustomer,
        businessName: 'Matrix Draft Two',
        bio: draftBio,
        yearsExperience: 2,
        onboardingStep: 2,
      },
    ],
  });
  // R1 + V1 (ARCH §9.3). Ref below the seeded sequence start (2062) so it never clashes.
  await prisma.serviceRequest.create({
    data: {
      id: 'm-r1',
      ref: 'FX-0901',
      customerId: ID.customer,
      providerId: 'm-l1',
      serviceId: 'm-l1-s1',
      serviceName: 'Leak repair',
      servicePrice: 2500,
      serviceUnit: 'per_hour',
      preferredDate: new Date('2026-11-10T00:00:00.000Z'),
      slot: 'morning',
      townId: 'colombo',
      addressLine1: '12 Matrix Lane',
      description: 'Matrix completed request for the review row.',
      customerMobile: '+94771234567',
      status: 'completed',
      closedBy: 'provider',
      expiresAt: new Date('2026-11-12T00:00:00.000Z'),
      completedAt: new Date('2026-11-12T10:00:00.000Z'),
    },
  });
  await prisma.review.create({
    data: {
      id: 'm-v1',
      requestId: 'm-r1',
      providerId: 'm-l1',
      authorId: ID.customer,
      rating: 5,
      text: 'Matrix review: fixed the leak quickly.',
      createdAt: new Date('2026-11-13T10:00:00.000Z'),
    },
  });
  await prisma.providerProfile.update({ where: { id: 'm-l1' }, data: { ratingAvg: 5, reviewCount: 1 } }); // = ratingFrom([5])
  let mintRefSeq = 8000; // FX-8001…: never clashes with request_ref_seq (2062+) or R1 (FX-0901)
  return {
    users: Object.fromEntries(
      (Object.keys(ID) as SignedInPersona[]).map((p) => [p, { id: ID[p] }]),
    ) as MatrixWorld['users'],
    listings: { provider: 'm-l1', otherProvider: 'm-l2' },
    r1: { id: 'm-r1', ref: 'FX-0901' },
    v1: { id: 'm-v1' },
    mintPhoto: async () => {
      const key = `${randomUUID()}.png`;
      await storage.put(`photos/m-l2/${key}`, solidPng(400, 400), 'image/png');
      await prisma.providerProfile.update({ where: { id: 'm-l2' }, data: { photoKey: key } });
      return key;
    },
    mintService: async () => {
      const name = `Matrix svc ${randomUUID().slice(0, 8)}`;
      const s = await prisma.service.create({
        data: { providerId: 'm-l1', name, nameKey: name.toLowerCase(), price: 4000, unit: 'fixed' },
        select: { id: true },
      });
      return s.id;
    },
    mintDocument: async () => {
      const key = `documents/m-l1/${randomUUID()}.png`;
      await storage.put(key, solidPng(400, 400), 'image/png');
      const d = await prisma.verificationDocument.create({
        data: {
          providerId: 'm-l1',
          type: 'trade_certificate',
          storageKey: key,
          fileName: 'trade.png',
          mimeType: 'image/png',
          sizeBytes: 100,
        },
        select: { id: true },
      });
      return d.id;
    },
    mintRequest: async (status, preferredDate = '2026-11-25') => {
      mintRefSeq += 1;
      const ref = `FX-${String(mintRefSeq)}`;
      const createdAt = new Date('2026-11-22T03:30:00.000Z'); // 1 h before TEST_NOW
      const completedAt = new Date('2026-11-21T10:00:00.000Z'); // inside the 30-day window at TEST_NOW
      const accepted = status === 'accepted' || status === 'completed';
      await prisma.serviceRequest.create({
        data: {
          ref,
          customerId: ID.customer,
          providerId: 'm-l1',
          serviceId: 'm-l1-s1',
          serviceName: 'Leak repair',
          servicePrice: 2500,
          serviceUnit: 'per_hour',
          preferredDate: new Date(`${status === 'completed' ? '2026-11-21' : preferredDate}T00:00:00.000Z`),
          slot: 'morning',
          townId: 'colombo',
          addressLine1: '12 Matrix Lane',
          description: 'Matrix request for a transition row.',
          customerMobile: '+94771234567',
          status,
          expiresAt: new Date('2026-11-24T18:30:00.000Z'),
          ...(status === 'completed' ? { completedAt, closedBy: 'provider' as const } : {}),
          createdAt: status === 'completed' ? new Date('2026-11-19T03:30:00.000Z') : createdAt,
          updatedAt: status === 'completed' ? completedAt : createdAt,
          events: {
            create: [
              {
                status: 'pending' as const,
                actor: 'customer' as const,
                actorUserId: ID.customer,
                at: status === 'completed' ? new Date('2026-11-19T03:30:00.000Z') : createdAt,
              },
              ...(accepted
                ? [
                    {
                      status: 'accepted' as const,
                      actor: 'provider' as const,
                      actorUserId: ID.provider,
                      at: status === 'completed' ? new Date('2026-11-19T05:00:00.000Z') : createdAt,
                    },
                  ]
                : []),
              ...(status === 'completed'
                ? [
                    {
                      status: 'completed' as const,
                      actor: 'provider' as const,
                      actorUserId: ID.provider,
                      at: completedAt,
                    },
                  ]
                : []),
            ],
          },
        },
      });
      return ref;
    },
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
