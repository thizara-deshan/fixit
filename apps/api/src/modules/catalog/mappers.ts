import type { Prisma } from '@prisma/client';
import type { Category, ProviderCard } from '@fixit/contracts';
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
