import type { PrismaClient } from '@prisma/client';
import { computeStartingPrice, providerSearchText, ratingFrom, serviceNameKey } from '@fixit/contracts';
import { buildWorld, DEMO_PASSWORD, type World } from '@fixit/fixtures';
import { hashPassword } from '../src/infra/crypto/password';
import { toPrismaIcon } from '../src/infra/prisma/enum-map';
import { REF_SEQ_START, truncateAll } from '../src/infra/prisma/truncate';

export interface SeedSummary {
  categories: number;
  districts: number;
  towns: number;
  users: number;
  providers: number;
  services: number;
  requests: number;
  reviews: number;
  nextRef: number;
}

/** @db.Date columns: the Colombo calendar day 'YYYY-MM-DD' stored as UTC midnight of that day. */
const day = (iso: string): Date => new Date(`${iso}T00:00:00.000Z`);
const at = (iso: string): Date => new Date(iso);
const atOrNull = (iso: string | null): Date | null => (iso === null ? null : new Date(iso));
const EXT: Readonly<Record<string, string>> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'application/pdf': 'pdf',
};

export async function seedCatalog(
  prisma: PrismaClient,
  world: {
    categories: readonly World['categories'][number][];
    districts: readonly World['districts'][number][];
    towns: readonly World['towns'][number][];
  }, // readonly: the fixtures' CATEGORIES/DISTRICTS/TOWNS constants are readonly arrays
): Promise<void> {
  await prisma.category.createMany({
    data: world.categories.map((c) => ({
      id: c.id,
      name: c.name,
      blurb: c.blurb,
      icon: toPrismaIcon(c.icon),
      order: c.order,
      active: c.active,
    })),
  });
  await prisma.district.createMany({
    data: world.districts.map((d) => ({ id: d.id, name: d.name, order: d.order })),
  });
  await prisma.town.createMany({
    data: world.towns.map((t) => ({
      id: t.id,
      name: t.name,
      districtId: t.districtId,
      order: t.order,
      active: t.active,
    })),
  });
}

/** Empties the database and loads buildWorld(now) (D-11). Dev/test only; the caller checks NODE_ENV. */
export async function seedWorld(prisma: PrismaClient, now: Date): Promise<SeedSummary> {
  const world = buildWorld(now);
  await truncateAll(prisma);
  await seedCatalog(prisma, world);

  const passwordHash = await hashPassword(DEMO_PASSWORD); // one hash reused: same demo password everywhere
  await prisma.user.createMany({
    data: world.users.map((u) => ({
      id: u.id,
      email: u.email,
      fullName: u.fullName,
      isAdmin: u.isAdmin,
      status: u.status,
      emailConfirmedAt: atOrNull(u.emailConfirmedAt),
      mobile: u.mobile,
      createdAt: at(u.createdAt),
      passwordHash: u.authMethods.includes('password') ? passwordHash : null,
      googleSub: u.authMethods.includes('google') ? `seed-google-${u.id}` : null,
    })),
  });

  const categoryName = new Map(world.categories.map((c) => [c.id, c.name]));
  await prisma.providerProfile.createMany({
    data: world.providers.map((p) => {
      const services = world.services.filter((s) => s.providerId === p.id);
      const rating = ratingFrom(
        world.reviews.filter((r) => r.providerId === p.id && r.visibility === 'visible').map((r) => r.rating),
      );
      const start = computeStartingPrice(services);
      return {
        id: p.id,
        userId: p.userId,
        businessName: p.businessName,
        bio: p.bio,
        yearsExperience: p.yearsExperience,
        categoryId: p.categoryId,
        baseTownId: p.baseTownId,
        photoKey: p.photoKey,
        onboardingStep: p.onboardingStep,
        onboardingComplete: p.onboardingComplete,
        publishedAt: atOrNull(p.publishedAt),
        verificationStatus: p.verificationStatus,
        verifiedAt: atOrNull(p.verifiedAt),
        reverificationReason: p.reverificationReason,
        paused: p.paused,
        ratingAvg: rating.rating,
        reviewCount: rating.count,
        startingPrice: start?.amount ?? null,
        startingUnit: start?.unit ?? null,
        searchText: providerSearchText({
          businessName: p.businessName,
          categoryName: p.categoryId === null ? null : (categoryName.get(p.categoryId) ?? null),
          serviceNames: services.map((s) => s.name),
        }),
        createdAt: at(p.createdAt),
      };
    }),
  });

  await prisma.service.createMany({
    data: world.services.map((s) => ({
      id: s.id,
      providerId: s.providerId,
      name: s.name,
      nameKey: serviceNameKey(s.name),
      price: s.price,
      unit: s.unit,
    })),
  });
  await prisma.serviceArea.createMany({
    data: world.areas.map((a) => ({ providerId: a.providerId, townId: a.townId, isBase: a.isBase })),
  });

  await prisma.serviceRequest.createMany({
    data: world.requests.map((r) => ({
      id: r.id,
      ref: r.ref,
      customerId: r.customerId,
      providerId: r.providerId,
      serviceId: r.serviceId,
      serviceName: r.service.name,
      servicePrice: r.service.price,
      serviceUnit: r.service.unit,
      preferredDate: day(r.preferredDate),
      slot: r.slot,
      townId: r.townId,
      addressLine1: r.addressLine1,
      addressLine2: r.addressLine2,
      description: r.description,
      customerMobile: r.customerMobile,
      agreedPrice: r.agreedPrice,
      status: r.status,
      reason: r.reason,
      closedBy: r.closedBy,
      expiresAt: at(r.expiresAt),
      completedAt: atOrNull(r.completedAt),
      createdAt: at(r.createdAt),
      updatedAt: at(r.updatedAt),
    })),
  });
  await prisma.requestStatusEvent.createMany({
    data: world.requests.flatMap((r) =>
      r.events.map((e) => ({
        requestId: r.id,
        status: e.status,
        actor: e.actor,
        actorUserId: e.actorUserId,
        reason: e.reason,
        at: at(e.at),
      })),
    ),
  });

  const hideAudit = new Map(
    world.audit.filter((a) => a.action === 'review_hide').map((a) => [a.targetId, a] as const),
  );
  await prisma.review.createMany({
    data: world.reviews.map((v) => {
      const hide = v.visibility === 'hidden' ? hideAudit.get(v.id) : undefined;
      return {
        id: v.id,
        requestId: v.requestId,
        providerId: v.providerId,
        authorId: v.authorId,
        rating: v.rating,
        text: v.text,
        visibility: v.visibility,
        hiddenReason: hide?.reason ?? null,
        hiddenById: hide?.adminId ?? null,
        hiddenAt: hide === undefined ? null : at(hide.at),
        replyText: v.replyText,
        replyCreatedAt: atOrNull(v.replyCreatedAt),
        replyUpdatedAt: atOrNull(v.replyUpdatedAt),
        createdAt: at(v.createdAt),
      };
    }),
  });

  await prisma.verificationSubmission.createMany({
    data: world.submissions.map((s) => ({
      id: s.id,
      providerId: s.providerId,
      attempt: s.attempt,
      trigger: s.trigger,
      status: s.status,
      submittedAt: at(s.submittedAt),
      decidedAt: atOrNull(s.decidedAt),
      decidedById: s.decidedById,
      rejectionReason: s.rejectionReason,
    })),
  });
  await prisma.verificationDocument.createMany({
    data: world.documents.map((d) => ({
      id: d.id,
      providerId: d.providerId,
      submissionId: d.submissionId,
      type: d.type,
      storageKey: `documents/${d.providerId}/${d.id}.${EXT[d.mimeType] ?? 'bin'}`,
      fileName: d.fileName,
      mimeType: d.mimeType,
      sizeBytes: d.sizeBytes,
      createdAt: at(d.createdAt),
    })),
  });
  await prisma.auditLog.createMany({
    data: world.audit.map((a) => ({
      id: a.id,
      adminId: a.adminId,
      action: a.action,
      targetType: a.targetType,
      targetId: a.targetId,
      reason: a.reason,
      at: at(a.at),
    })),
  });

  const maxRef = Math.max(...world.requests.map((r) => Number(r.ref.slice(3))));
  const nextRef = Math.max(maxRef + 1, REF_SEQ_START);
  await prisma.$queryRaw`SELECT setval('request_ref_seq', ${nextRef}::bigint, false)`;

  return {
    categories: world.categories.length,
    districts: world.districts.length,
    towns: world.towns.length,
    users: world.users.length,
    providers: world.providers.length,
    services: world.services.length,
    requests: world.requests.length,
    reviews: world.reviews.length,
    nextRef,
  };
}
