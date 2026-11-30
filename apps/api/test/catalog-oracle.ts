import {
  compareProviders,
  DiscoverQuery,
  normalizeDiscoverQuery,
  PAGE_SIZE,
  providerSearchText,
  ratingFrom,
  selectFeatured,
} from '@fixit/contracts';
import type { World } from '@fixit/fixtures';

/** A listed provider as the seed stores it (aggregates from ratingFrom, searchText from providerSearchText). */
export interface OracleProvider {
  id: string;
  businessName: string;
  categoryId: string;
  baseTown: { id: string };
  rating: number | null;
  reviewCount: number;
  verified: boolean;
  startingPrice: number;
  searchText: string;
  towns: ReadonlySet<string>;
}

/** BR-01 listed providers (decision 009 §1), in fixture order. */
export function listedProviders(world: World): OracleProvider[] {
  const status = new Map(world.users.map((u) => [u.id, u.status]));
  const categoryName = new Map(world.categories.map((c) => [c.id, c.name]));
  const out: OracleProvider[] = [];
  for (const p of world.providers) {
    if (!p.onboardingComplete || p.publishedAt === null || status.get(p.userId) !== 'active') continue;
    if (
      p.businessName === null ||
      p.categoryId === null ||
      p.baseTownId === null ||
      p.startingPrice === null ||
      p.startingUnit === null
    )
      continue;
    const r = ratingFrom(
      world.reviews.filter((v) => v.providerId === p.id && v.visibility === 'visible').map((v) => v.rating),
    );
    out.push({
      id: p.id,
      businessName: p.businessName,
      categoryId: p.categoryId,
      baseTown: { id: p.baseTownId },
      rating: r.rating,
      reviewCount: r.count,
      verified: p.verificationStatus === 'verified',
      startingPrice: p.startingPrice,
      searchText: providerSearchText({
        businessName: p.businessName,
        categoryName: categoryName.get(p.categoryId) ?? null,
        serviceNames: world.services.filter((s) => s.providerId === p.id).map((s) => s.name),
      }),
      towns: new Set(world.areas.filter((a) => a.providerId === p.id).map((a) => a.townId)),
    });
  }
  return out;
}

export interface OracleSearch {
  ids: string[]; // every page, in BR-06 order
  total: number;
  totalPages: number;
  categoryCounts: Record<string, number>;
  matchedCategoryId: string | null;
}

/** What GET /providers must return for these query params (all pages concatenated). */
export function expectedSearch(world: World, raw: Record<string, string>): OracleSearch {
  const n = normalizeDiscoverQuery(DiscoverQuery.parse(raw), {
    categories: world.categories.filter((c) => c.active),
    towns: world.towns.filter((t) => t.active),
  });
  const base = listedProviders(world).filter(
    (p) =>
      (n.text === null || p.searchText.includes(n.text)) &&
      (n.loc === null || p.towns.has(n.loc)) &&
      (n.minRating === null || (p.reviewCount > 0 && p.rating !== null && p.rating >= n.minRating)) &&
      (!n.verifiedOnly || p.verified) &&
      (n.maxPrice === null || p.startingPrice <= n.maxPrice),
  );
  const categoryCounts = Object.fromEntries(
    world.categories
      .filter((c) => c.active)
      .map((c) => [c.id, base.filter((p) => p.categoryId === c.id).length]),
  );
  const cats = n.cats;
  const filtered = (cats === null ? base : base.filter((p) => cats.includes(p.categoryId))).sort(
    compareProviders(n.sort, n.loc),
  );
  return {
    ids: filtered.map((p) => p.id),
    total: filtered.length,
    totalPages: Math.ceil(filtered.length / PAGE_SIZE.discover),
    categoryCounts,
    matchedCategoryId: n.matchedCategoryId,
  };
}

/** BR-08 over the listed providers. */
export const expectedFeatured = (world: World): string[] =>
  selectFeatured(listedProviders(world)).map((p) => p.id);
