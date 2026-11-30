import type { Prisma } from '@prisma/client';
import {
  displayNameOf,
  orderAreas,
  type Category,
  type ProviderCard,
  type ProviderPublicProfile,
  type PublicReview,
} from '@fixit/contracts';
import { fromPrismaIcon } from '../../infra/prisma/enum-map';

export const CATEGORY_SELECT = {
  id: true,
  name: true,
  blurb: true,
  icon: true,
  order: true,
} satisfies Prisma.CategorySelect;
export type CategoryRow = Prisma.CategoryGetPayload<{ select: typeof CATEGORY_SELECT }>;

export const toCategory = (c: CategoryRow): Category => ({
  id: c.id,
  name: c.name,
  blurb: c.blurb,
  icon: fromPrismaIcon(c.icon),
  order: c.order,
});

export const CARD_SELECT = {
  id: true,
  businessName: true,
  photoKey: true,
  yearsExperience: true,
  bio: true,
  verificationStatus: true,
  paused: true,
  ratingAvg: true,
  reviewCount: true,
  startingPrice: true,
  startingUnit: true,
  category: { select: { id: true, name: true, icon: true } },
  baseTown: { select: { id: true, name: true } },
} satisfies Prisma.ProviderProfileSelect;
export type CardRow = Prisma.ProviderProfileGetPayload<{ select: typeof CARD_SELECT }>;

/** ProviderCard (ARCH §2.5), or null when a field a listed provider must have is missing (LISTED_* excludes those). */
export function toProviderCard(r: CardRow): ProviderCard | null {
  if (
    r.businessName === null ||
    r.category === null ||
    r.baseTown === null ||
    r.startingPrice === null ||
    r.startingUnit === null
  )
    return null;
  return {
    id: r.id,
    businessName: r.businessName,
    photoUrl: r.photoKey ? `/api/files/photos/${r.photoKey}` : null,
    category: { id: r.category.id, name: r.category.name, icon: fromPrismaIcon(r.category.icon) },
    baseTown: { id: r.baseTown.id, name: r.baseTown.name },
    yearsExperience: r.yearsExperience ?? 0,
    bio: r.bio ?? '',
    verified: r.verificationStatus === 'verified',
    paused: r.paused,
    rating: r.reviewCount > 0 ? r.ratingAvg : null, // BR-27
    reviewCount: r.reviewCount,
    startingPrice: { amount: r.startingPrice, unit: r.startingUnit },
  };
}

export const PROFILE_SELECT = {
  ...CARD_SELECT,
  user: { select: { fullName: true } },
  services: {
    select: { id: true, name: true, price: true, unit: true },
    orderBy: [{ createdAt: 'asc' as const }, { id: 'asc' as const }],
  },
  areas: { select: { isBase: true, town: { select: { id: true, name: true } } } },
} satisfies Prisma.ProviderProfileSelect;
export type ProfileRow = Prisma.ProviderProfileGetPayload<{ select: typeof PROFILE_SELECT }>;

/** S3 public profile; null when the card is incomplete (never for a LISTED_WHERE row). */
export function toPublicProfile(r: ProfileRow): ProviderPublicProfile | null {
  const card = toProviderCard(r);
  if (card === null) return null;
  return {
    ...card,
    ownerName: r.user.fullName,
    services: r.services.map((s) => ({ id: s.id, name: s.name, price: s.price, unit: s.unit })),
    areas: orderAreas(r.areas.map((a) => ({ id: a.town.id, name: a.town.name, isBase: a.isBase }))),
    ratingSummary: { rating: card.rating, reviewCount: card.reviewCount },
  };
}

/** Only what a public review shows: the author's name (for the display name), never their id or email. */
export const REVIEW_SELECT = {
  id: true,
  rating: true,
  text: true,
  createdAt: true,
  replyText: true,
  replyCreatedAt: true,
  replyUpdatedAt: true,
  author: { select: { fullName: true } },
} satisfies Prisma.ReviewSelect;
export type ReviewRow = Prisma.ReviewGetPayload<{ select: typeof REVIEW_SELECT }>;

export function toPublicReview(r: ReviewRow): PublicReview {
  return {
    id: r.id,
    authorDisplayName: displayNameOf(r.author.fullName),
    rating: r.rating,
    text: r.text,
    createdAt: r.createdAt.toISOString(),
    reply:
      r.replyText !== null && r.replyCreatedAt !== null
        ? {
            text: r.replyText,
            createdAt: r.replyCreatedAt.toISOString(),
            updatedAt: (r.replyUpdatedAt ?? r.replyCreatedAt).toISOString(),
          }
        : null,
  };
}
