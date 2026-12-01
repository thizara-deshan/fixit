import type { Prisma } from '@prisma/client';
import {
  displayNameOf,
  toCustomerView,
  toProviderView,
  type CustomerRequestView,
  type CustomerViewContext,
  type ProviderRequestView,
  type ProviderViewContext,
  type RequestRecord,
} from '@fixit/contracts';
import type { RequestMailFacts } from '../../infra/mail/templates/requests';
import { fromPrismaIcon } from '../../infra/prisma/enum-map';
import { photoUrlOf } from '../providers/mappers';

/** 'YYYY-MM-DD' of a @db.Date column (Prisma returns UTC midnight). */
export const isoDateOf = (d: Date): string => d.toISOString().slice(0, 10);
/** A Colombo calendar day as the value Prisma stores in a @db.Date column. */
export const toDateColumn = (isoDate: string): Date => new Date(`${isoDate}T00:00:00.000Z`);

export const REQUEST_SELECT = {
  id: true,
  ref: true,
  customerId: true,
  providerId: true,
  serviceId: true,
  serviceName: true,
  servicePrice: true,
  serviceUnit: true,
  preferredDate: true,
  slot: true,
  townId: true,
  addressLine1: true,
  addressLine2: true,
  description: true,
  customerMobile: true,
  agreedPrice: true,
  status: true,
  reason: true,
  closedBy: true,
  expiresAt: true,
  completedAt: true,
  createdAt: true,
  updatedAt: true,
  events: {
    select: { status: true, at: true, actor: true, actorUserId: true, reason: true },
    orderBy: [{ at: 'asc' as const }, { id: 'asc' as const }],
  },
  town: { select: { id: true, name: true } },
  customer: { select: { fullName: true } },
  provider: {
    select: {
      id: true,
      userId: true,
      businessName: true,
      photoKey: true,
      verificationStatus: true,
      ratingAvg: true,
      reviewCount: true,
      onboardingComplete: true,
      publishedAt: true,
      categoryId: true,
      baseTownId: true,
      startingPrice: true,
      startingUnit: true,
      category: { select: { id: true, icon: true } },
      user: { select: { mobile: true, status: true } },
    },
  },
  review: {
    select: {
      id: true,
      rating: true,
      text: true,
      createdAt: true,
      visibility: true,
      author: { select: { fullName: true } },
    },
  },
} satisfies Prisma.ServiceRequestSelect;
export type RequestRow = Prisma.ServiceRequestGetPayload<{ select: typeof REQUEST_SELECT }>;

/** BR-01 on a loaded row: the same predicate as LISTED_WHERE (catalog/listed.repo.ts). */
export function isListedRow(p: RequestRow['provider']): boolean {
  return (
    p.onboardingComplete &&
    p.publishedAt !== null &&
    p.user.status === 'active' &&
    p.businessName !== null &&
    p.categoryId !== null &&
    p.baseTownId !== null &&
    p.startingPrice !== null &&
    p.startingUnit !== null
  );
}

/** The storage-neutral record the contracts projections take. Nothing else (D18). */
export function toRequestRecord(r: RequestRow): RequestRecord {
  return {
    id: r.id,
    ref: r.ref,
    customerId: r.customerId,
    providerId: r.providerId,
    providerUserId: r.provider.userId,
    serviceId: r.serviceId,
    service: { name: r.serviceName, price: r.servicePrice, unit: r.serviceUnit },
    preferredDate: isoDateOf(r.preferredDate),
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
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
    expiresAt: r.expiresAt.toISOString(),
    completedAt: r.completedAt?.toISOString() ?? null,
    events: r.events.map((e) => ({
      status: e.status,
      at: e.at.toISOString(),
      actor: e.actor,
      actorUserId: e.actorUserId,
      reason: e.reason,
    })),
  };
}

/** What toCustomerView needs besides the record (= mock customerViewOf). */
export function customerContextOf(r: RequestRow): CustomerViewContext {
  const p = r.provider;
  // A request is only ever created for a published listing, which always has a category.
  if (p.category === null) throw new Error(`Request ${r.ref}: provider ${p.id} has no category`);
  return {
    provider: {
      id: p.id,
      categoryId: p.category.id,
      businessName: p.businessName ?? '',
      photoUrl: p.photoKey === null ? null : photoUrlOf(p.photoKey),
      categoryIcon: fromPrismaIcon(p.category.icon),
      verified: p.verificationStatus === 'verified',
      rating: p.reviewCount > 0 ? p.ratingAvg : null, // BR-27
      reviewCount: p.reviewCount,
      listed: isListedRow(p),
      mobile: p.user.mobile, // the projection hides it unless accepted | completed (§6.3)
    },
    town: { id: r.town.id, name: r.town.name },
    ownReview:
      r.review === null
        ? null
        : {
            id: r.review.id,
            rating: r.review.rating,
            text: r.review.text,
            createdAt: r.review.createdAt.toISOString(),
            visibility: r.review.visibility,
          },
  };
}

/** What toProviderView needs besides the record (= mock providerViewOf). */
export function providerContextOf(r: RequestRow): ProviderViewContext {
  const v = r.review;
  return {
    customer: { fullName: r.customer.fullName }, // the projection reveals it only when accepted | completed
    town: { id: r.town.id, name: r.town.name },
    review:
      v !== null && v.visibility === 'visible'
        ? { id: v.id, rating: v.rating, authorDisplayName: displayNameOf(v.author.fullName) }
        : null,
    reviewed: v !== null,
  };
}

export const toCustomerViewOf = (r: RequestRow, now: Date): CustomerRequestView =>
  toCustomerView(toRequestRecord(r), customerContextOf(r), now);
export const toProviderViewOf = (r: RequestRow, now: Date): ProviderRequestView =>
  toProviderView(toRequestRecord(r), providerContextOf(r), now);

export const MAIL_SELECT = {
  ref: true,
  serviceName: true,
  preferredDate: true,
  slot: true,
  expiresAt: true,
  agreedPrice: true,
  reason: true,
  town: { select: { name: true } },
  customer: { select: { email: true, fullName: true } },
  provider: {
    select: { businessName: true, user: { select: { email: true, fullName: true, mobile: true } } },
  },
} satisfies Prisma.ServiceRequestSelect;
export type MailRow = Prisma.ServiceRequestGetPayload<{ select: typeof MAIL_SELECT }>;

export function toMailFacts(r: MailRow): RequestMailFacts {
  return {
    ref: r.ref,
    serviceName: r.serviceName,
    preferredDate: isoDateOf(r.preferredDate),
    slot: r.slot,
    townName: r.town.name,
    expiresAt: r.expiresAt,
    agreedPrice: r.agreedPrice,
    reason: r.reason,
    customer: { email: r.customer.email, fullName: r.customer.fullName },
    provider: {
      businessName: r.provider.businessName ?? '',
      email: r.provider.user.email,
      ownerName: r.provider.user.fullName,
      mobile: r.provider.user.mobile,
    },
  };
}
