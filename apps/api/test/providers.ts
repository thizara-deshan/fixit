import { randomUUID } from 'node:crypto';
import type { PrismaClient, RequestStatus } from '@prisma/client';
import {
  computeStartingPrice,
  providerSearchText,
  serviceNameKey,
  type PriceUnit,
  type Role,
} from '@fixit/contracts';
import { CATEGORIES, DISTRICTS, TOWNS } from '@fixit/fixtures';
import { seedCatalog } from '../prisma/seed-world';
import { TEST_NOW } from './app';
import { createUser } from './auth-helpers';
import { bearer, signAccessToken } from './tokens';

export const seedProviderCatalog = (prisma: PrismaClient): Promise<void> =>
  seedCatalog(prisma, { categories: CATEGORIES, districts: DISTRICTS, towns: TOWNS });

/** JwtAuthGuard re-derives roles from the DB (D5); the claim is only a hint. */
export const authAs = (userId: string, roles: Role[] = ['customer']): { Authorization: string } =>
  bearer(signAccessToken(userId, roles));

export interface ServiceSeed {
  name: string;
  price: number;
  unit: PriceUnit;
}
export const LEAK_REPAIR: ServiceSeed = { name: 'Leak repair', price: 2500, unit: 'per_hour' };
export const LISTING_BIO = 'A reliable local business serving Colombo homes for years.';

export interface ListingOptions {
  businessName?: string;
  categoryId?: string;
  services?: ServiceSeed[];
  verified?: boolean; // + an approved attempt 1 with NIC front/back rows
  mobile?: string | null;
  otherTownIds?: string[];
}
export interface Persona {
  userId: string;
  providerId: string;
  email: string;
  auth: { Authorization: string };
}

/** A published listing (BR-01) with derived columns computed like the API does. */
export async function createListing(prisma: PrismaClient, o: ListingOptions = {}): Promise<Persona> {
  const user = await createUser(prisma, { mobile: o.mobile === undefined ? '+94771234567' : o.mobile });
  const businessName = o.businessName ?? `Listing ${randomUUID().slice(0, 6)}`;
  const categoryId = o.categoryId ?? 'plumbing';
  const services = o.services ?? [LEAK_REPAIR];
  const category = await prisma.category.findUniqueOrThrow({
    where: { id: categoryId },
    select: { name: true },
  });
  const starting = computeStartingPrice(services);
  const p = await prisma.providerProfile.create({
    data: {
      userId: user.id,
      businessName,
      bio: LISTING_BIO,
      yearsExperience: 8,
      categoryId,
      baseTownId: 'colombo',
      onboardingStep: 5,
      onboardingComplete: true,
      publishedAt: TEST_NOW,
      verificationStatus: o.verified === true ? 'verified' : 'not_submitted',
      verifiedAt: o.verified === true ? TEST_NOW : null,
      startingPrice: starting?.amount ?? null,
      startingUnit: starting?.unit ?? null,
      searchText: providerSearchText({
        businessName,
        categoryName: category.name,
        serviceNames: services.map((s) => s.name),
      }),
      services: {
        create: services.map((s, i) => ({
          ...s,
          nameKey: serviceNameKey(s.name),
          createdAt: new Date(TEST_NOW.getTime() + i),
        })),
      },
      areas: {
        create: [
          { townId: 'colombo', isBase: true },
          ...(o.otherTownIds ?? []).map((townId) => ({ townId, isBase: false })),
        ],
      },
    },
    select: { id: true },
  });
  if (o.verified === true) {
    const sub = await prisma.verificationSubmission.create({
      data: { providerId: p.id, attempt: 1, status: 'approved', submittedAt: TEST_NOW, decidedAt: TEST_NOW },
      select: { id: true },
    });
    await prisma.verificationDocument.createMany({
      data: (['nic_front', 'nic_back'] as const).map((type) => ({
        providerId: p.id,
        submissionId: sub.id,
        type,
        storageKey: `documents/${p.id}/${type}-approved.png`,
        fileName: `${type}.png`,
        mimeType: 'image/png',
        sizeBytes: 100,
      })),
    });
  }
  return {
    userId: user.id,
    providerId: p.id,
    email: user.email,
    auth: authAs(user.id, ['customer', 'provider']),
  };
}

export interface DraftOptions {
  step: 1 | 2 | 3 | 4 | 5; // the step the draft is ON (steps before it are saved)
  confirmed?: boolean;
  mobile?: string | null;
}
/** An unpublished draft whose steps 1 … step-1 are saved (S19). */
export async function createDraft(prisma: PrismaClient, o: DraftOptions): Promise<Persona> {
  const user = await createUser(prisma, {
    confirmed: o.confirmed ?? true,
    mobile: o.mobile === undefined ? '+94771234567' : o.mobile,
  });
  const s = o.step;
  const p = await prisma.providerProfile.create({
    data: {
      userId: user.id,
      onboardingStep: s,
      ...(s >= 2
        ? { businessName: `Draft ${randomUUID().slice(0, 6)}`, bio: LISTING_BIO, yearsExperience: 4 }
        : {}),
      ...(s >= 3 ? { categoryId: 'electrical' } : {}),
      ...(s >= 4
        ? {
            services: {
              create: [
                { name: 'Fan install', nameKey: 'fan install', price: 3000, unit: 'per_visit' as const },
              ],
            },
          }
        : {}),
      ...(s >= 5 ? { baseTownId: 'colombo', areas: { create: [{ townId: 'colombo', isBase: true }] } } : {}),
    },
    select: { id: true },
  });
  return { userId: user.id, providerId: p.id, email: user.email, auth: authAs(user.id) };
}

let refSeq = 3000;
/** A request row for dashboard counts (fields the counts don't read are fixed). */
export async function addRequest(
  prisma: PrismaClient,
  providerId: string,
  customerId: string,
  status: RequestStatus,
  o: { expiresAt?: Date; completedAt?: Date | null } = {},
): Promise<void> {
  refSeq += 1;
  await prisma.serviceRequest.create({
    data: {
      ref: `FX-${String(refSeq)}`,
      customerId,
      providerId,
      serviceName: 'Leak repair',
      servicePrice: 2500,
      serviceUnit: 'per_hour',
      preferredDate: new Date('2026-11-25T00:00:00.000Z'),
      slot: 'morning',
      townId: 'colombo',
      addressLine1: '12 Galle Road',
      description: 'Kitchen tap is leaking under the sink.',
      customerMobile: '+94771234567',
      status,
      expiresAt: o.expiresAt ?? new Date('2026-11-24T04:30:00.000Z'),
      completedAt: o.completedAt ?? null,
    },
  });
}
