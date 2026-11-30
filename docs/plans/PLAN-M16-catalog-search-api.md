# PLAN-M16 — Catalog & search API
Milestone: `docs/milestones/M16-catalog-search-api.md` · Start tag: `m16-start` · Verify-all: `pnpm verify`
Mock domains at start → end: `catalog,providers,requests,reviews,admin` → `providers,requests,reviews,admin` (the `catalog` domain becomes real). The MSW `catalog` handlers stay (web tests use them).

Conventions for the executor:
- T1 creates tag `m16-start` and branch `m16-catalog-search-api` from the current HEAD (`main`). One commit per task, using the message given, ending with the attribution lines from your session instructions.
- Run `pnpm format` before `pnpm verify` in every task. Code below may not be Prettier-exact.
- Run tests with `VITEST_MAX_WORKERS=1` (e.g. `VITEST_MAX_WORKERS=1 pnpm verify`); the laptop freezes otherwise.
- Code blocks are complete files unless the step says "add", "replace" or "edit". Tests import `describe/expect/it/beforeAll/afterAll` from `vitest` explicitly.
- Paths are relative to the repo root. `api/` means `apps/api/`, `web/` means `apps/web/`, `contracts/` means `packages/contracts/`.
- `pnpm verify` needs Docker running (Postgres via `pnpm db:test:up`). If Docker is not running or a port is taken, **STOP** and write a blocker.
- TypeScript rules for `apps/api` (same as M14/M15):
  - Interfaces/type aliases (`ProviderCard`, `NormalizedDiscover`, `SortKey`, `CatalogResponse` used only as a type, …) are imported with `import type` / `type` specifiers.
  - Classes used for Nest DI (`PrismaService`, `CatalogService`, `SearchService`, `ProfileService`) are imported as **values**.
  - zod schemas used in `@ZQuery` / `respond()` (`DiscoverQuery`, `DiscoverResult`, `PageQuery`, `CatalogResponse`, `ProviderPublicProfile`, `PublicReviewPage`, `Id`) are imported as values; the same name is usable as the type.
  - `@prisma/client` may only be imported in `infra/`, `modules/**/mappers*.ts`, `*.repo.ts`, `prisma/`, `test/` and `*.test.ts` (lint). Services use `PrismaService` and plain object literals only.
- If `pnpm lint` flags plan code with `no-unsafe-*`, `no-unnecessary-type-assertion`, `no-unnecessary-condition` or `restrict-template-expressions`, apply the smallest fix the message names. Never add `eslint-disable`. If the fix needs more than 2 changed lines, **STOP** and write a blocker.
- If a library API differs from what the code assumes (NestJS 11, Express 5, Prisma 6 `Prisma.sql` / `Prisma.join` / `.text` / `.values` / `Prisma.TransactionIsolationLevel`, supertest 7, zod 4), **STOP** and write a blocker.
- Never set `PRISMA_USER_CONSENT_FOR_DANGEROUS_AI_ACTION`. **No schema change or migration** in this milestone: every column and index of ARCH §8.2 (incl. the `provider_search_trgm` GIN index and `pg_trgm`) exists since M14. If you think one is needed, **STOP**.
- No web screen, hook or component changes in this milestone. The M05–M07 screens already call the §3.2 endpoints through `http()` with the contract schemas.

Planner's decisions the executor must follow (T1 records them as decision 009):
- **D-1 Listed = one predicate in two forms.** BR-01 "listed" = `onboardingComplete` ∧ `publishedAt` set ∧ owner `status = 'active'` ∧ the card fields present (`businessName`, `categoryId`, `baseTownId`, `startingPrice`, `startingUnit`). This is exactly what the M06 mock does (`isListed` + `toProviderCard` ≠ null), so counts and totals agree. It lives in `api/src/modules/catalog/listed.repo.ts` as `LISTED_WHERE` (Prisma) and `LISTED_SQL` (raw), and an integration test proves both select the same rows. Paused providers stay listed (BR-01; S3 shows the paused state).
- **D-2 One REPEATABLE READ transaction per search.** ARCH §7.6 runs counts, total and page in `$transaction([...])`, but `page` beyond the last must return the last page (ARCH §2.6), which needs the total before the page query. So `runDiscover` uses an interactive transaction with `isolationLevel: RepeatableRead`: (a) category counts over the base filter → (b) total with the category filter → clamp `page` → (c) the page ids in BR-06 order, `LIMIT 10 OFFSET …` → (d) cards via Prisma `findMany`, re-ordered to the id order. Same consistent snapshot.
- **D-3 Filters are composed fragments.** Instead of `${x}::type IS NULL OR …` parameters, `baseWhere(n)` appends one `Prisma.sql` fragment per active filter (only active filters reach SQL; every value is a bound parameter). Minimum rating also requires `reviewCount > 0` (same as `compareProviders`' `ratingOf` and the mock). Free text: `p."searchText" ILIKE '%' || escaped || '%' ESCAPE '\'` with `\`, `%`, `_` escaped (BR-03).
- **D-4 Tie order equals `compareProviders()`.** Top rated = `CASE WHEN reviewCount > 0 THEN ratingAvg END DESC NULLS LAST, reviewCount DESC, businessName COLLATE "und-x-icu" ASC, id COLLATE "C" ASC`. ICU root collation equals JS `localeCompare(…, 'en')`; `"C"` equals JS `<` on ids. Most reviews = `reviewCount DESC` then Top rated. Town first = `CASE WHEN baseTownId = loc THEN 0 ELSE 1 END` then Top rated, only when `loc` is set. Featured (BR-08) uses the same raw SQL order (`LISTED_SQL` ∧ verified ∧ `reviewCount >= 1`, `LIMIT 4`), not Prisma `orderBy` (which would use the DB default collation).
- **D-5 Provider id param.** `/providers/:id` and `/providers/:id/reviews` read `:id` as a string and validate it with the contracts `Id` schema in the service; a malformed id is **404** (not 400), the same as an unknown id, as in the mock and SPEC S3 "not found".
- **D-6 Reviews paging is decision 003.** Milestone AC6 says `size=5` then `page=2&size=10`; decision 003 removed `size`. The checks use `page=1` (5 newest) then `page=2` (next 10). No `size` param is added.
- **D-7 Matrix world.** `createMatrixWorld` gives L1/L2 one service each, a starting price, `searchText` and a base-town area (so they are listed and `/providers/:id` returns 200), and adds R1 (completed request, customer → L1) with review V1 by the customer (ARCH §9.3 personas). The matrix test gains a privacy probe for the `catalog` domain: a 2xx body never contains `@matrix.test` or any persona user id.
- **D-8 Module layout.** `api/src/modules/catalog/`: `listed.repo.ts`, `search.repo.ts` (raw SQL), `mappers.ts` (Prisma row → contract), `catalog.service.ts`, `search.service.ts`, `profile.service.ts`, `catalog.controller.ts` (all 5 routes, `featured` declared before `:id`), `catalog.module.ts`. `/me/saved` (F-10) is **not** built.

## File map
| File | Create/Modify | Responsibility |
|---|---|---|
| `docs/decisions/009-catalog-search-api-details.md` | Create | records D-1…D-6 |
| `api/test/catalog-oracle.ts` (+ `catalog-oracle.test.ts`) | Create | in-memory expected results over `buildWorld()` (listed, search, featured) |
| `api/src/modules/catalog/listed.repo.ts` | Create | `LISTED_WHERE`, `LISTED_FROM`, `LISTED_SQL` (D-1) |
| `api/test/listed.int.test.ts` | Create | both listed forms select the oracle's providers |
| `api/src/modules/catalog/mappers.ts` (+ `mappers.test.ts`) | Create | selects + `toCategory`, `toProviderCard`, `toPublicProfile`, `toPublicReview` |
| `api/src/modules/catalog/search.repo.ts` (+ `search.repo.test.ts`) | Create | `escapeLike`, `baseWhere`, `categoryWhere`, `discoverOrder`, `TOP_RATED`, `runDiscover`, `featuredIds`, `loadCards` |
| `api/src/modules/catalog/catalog.service.ts` | Create | `getCatalog()`, `lookup()` |
| `api/src/modules/catalog/search.service.ts` | Create | `search()`, `featured()` |
| `api/src/modules/catalog/profile.service.ts` | Create | `profile()`, `reviews()` |
| `api/src/modules/catalog/catalog.controller.ts`, `catalog.module.ts` | Create | 5 public routes |
| `api/src/app.module.ts` | Modify | import `CatalogModule` |
| `api/test/world.ts` | Modify | D-7 listings, R1, V1 |
| `api/test/matrix-fixtures.ts` | Modify | 5 catalog rows |
| `api/test/authz-matrix.int.test.ts` | Modify | catalog privacy probe |
| `api/test/catalog.int.test.ts` | Create | `GET /catalog` |
| `api/test/search.int.test.ts` | Create | SQL = oracle for sorts × towns × filters (AC4) |
| `api/test/search-edge.int.test.ts` | Create | BR-02, escaping, unknown ids, page clamp, junk (AC3) |
| `api/test/search-columns.int.test.ts` | Create | stored columns, collation tie, timing (AC4, AC7) |
| `api/test/visibility.int.test.ts` | Create | featured + suspension (AC5) |
| `api/test/profile.int.test.ts` | Create | public profile + 404s (AC1) |
| `api/test/profile-reviews.int.test.ts` | Create | reviews window + privacy (AC6) |
| `.env.example` (+ untracked `web/.env.local`) | Modify | default mock domains without `catalog` |

## Tasks

### T1 — Start tag, branch, decision record 009
- [x] done
**Files:** `docs/decisions/009-catalog-search-api-details.md`
**Context:** CLAUDE.md "Changing an approved decision needs a record"; ARCH §7.6 (SQL sketch, `$transaction([...])`), §2.6 (page beyond last → last), §3.2; decision 003.
**Do:**
1. `git tag m16-start && git switch -c m16-catalog-search-api`
2. Create `docs/decisions/009-catalog-search-api-details.md`:
```md
# 009 — Catalog & search API: listed predicate, search transaction, tie order
Date: 2026-11-30 · Status: accepted · Milestone: M16

## Context
ARCHITECTURE §7.6 sketches the Discover SQL with `onboardingComplete AND u.status = 'active'` as the listed filter, nullable `${x}::type IS NULL OR …` parameters, and the three queries in `$transaction([...])`. The M06 mock (which M16 must match exactly) also requires `publishedAt` and the card fields, and ARCH §2.6 asks that a `page` beyond the last returns the last page. `compareProviders()` breaks ties with `localeCompare(…, 'en')` and then `id`. Milestone M16 AC6 mentions a `size` query param that decision 003 removed.

## Decision
1. **Listed (BR-01)** = `onboardingComplete` ∧ `publishedAt` set ∧ owner active ∧ `businessName`, `categoryId`, `baseTownId`, `startingPrice`, `startingUnit` all set. One definition in `modules/catalog/listed.repo.ts`, as a Prisma `where` and as a raw SQL fragment, tested to agree.
2. **Search transaction:** one interactive `REPEATABLE READ` transaction: category counts over the base filter → total with the category filter → clamp `page` → page ids in BR-06 order → cards loaded with Prisma and re-ordered to the ids.
3. **Filters** are appended as `Prisma.sql` fragments only when active (all values bound). Minimum rating also requires `reviewCount > 0`. Free text uses `ILIKE … ESCAPE '\'` with `\`, `%`, `_` escaped.
4. **Tie order:** `businessName COLLATE "und-x-icu"`, then `id COLLATE "C"`, so SQL order equals `compareProviders()`. Featured uses the same raw SQL order.
5. **`/providers/:id`**: a malformed id is 404 (same as unknown), not 400.
6. **Reviews paging** stays decision 003 (`page` only); M16 AC6's `size=5` / `size=10` reads as `page=1` / `page=2`.

## Consequences
The API and the MSW `catalog` handlers return the same ids, counts and order for the same world. Production Postgres must have ICU collations (standard on managed Postgres and the `postgres:16` image).
```
**Verify:** `git tag --list m16-start` prints `m16-start`; `git branch --show-current` prints `m16-catalog-search-api`. Also run `docker compose exec postgres psql -U fixit -d fixit_test -Atc "select 'apple' < 'Banana' collate \"und-x-icu\""` → `t` (if it errors, **STOP** with a blocker: ICU collation missing). `VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git commit -m "docs: decision 009 catalog and search API details (M16-T1)"`

---

### T2 — Test oracle over the fixture world
- [x] done
**Files:** `api/test/catalog-oracle.ts`, `api/test/catalog-oracle.test.ts`
**Context:** ARCH §7.6 "SQL order equals `compareProviders()` on the fixture world"; D-1; the M06 mock `web/src/mocks/lib/discover.ts` (same filter logic, here over `World` instead of the mock db); `api/prisma/seed-world.ts` (how aggregates and `searchText` are computed for the DB).
**Do:**
1. Create `api/test/catalog-oracle.ts`:
```ts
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
    world.categories.filter((c) => c.active).map((c) => [c.id, base.filter((p) => p.categoryId === c.id).length]),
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
```
2. Create `api/test/catalog-oracle.test.ts` (unit project; guards the fixture assumptions the int tests rely on):
```ts
import { buildWorld } from '@fixit/fixtures';
import { describe, expect, it } from 'vitest';
import { expectedFeatured, expectedSearch, listedProviders } from './catalog-oracle';

const world = buildWorld(new Date('2026-11-22T04:30:00.000Z')); // = TEST_NOW in test/app.ts

describe('catalog oracle', () => {
  it('lists complete, published providers of active owners only (BR-01)', () => {
    const ids = listedProviders(world).map((p) => p.id);
    expect(ids).toContain('p01');
    expect(ids).not.toContain('p11'); // Kasun's draft
    expect(ids).not.toContain('p14'); // owner suspended
    expect(ids).toContain('p13'); // paused providers stay listed
    expect(ids.length).toBeGreaterThan(10); // Discover needs 2 pages
  });
  it('q=plumb is the Plumbing category (BR-02)', () => {
    const r = expectedSearch(world, { q: 'plumb' });
    expect(r.matchedCategoryId).toBe('plumbing');
    expect(r.total).toBeGreaterThan(0);
  });
  it('featured has ≤ 4 verified providers with ≥ 1 review (BR-08)', () => {
    const ids = expectedFeatured(world);
    expect(ids.length).toBeGreaterThan(0);
    expect(ids.length).toBeLessThanOrEqual(4);
  });
  it('at least two listed providers have no reviews (collation tie test, T18)', () => {
    expect(listedProviders(world).filter((p) => p.reviewCount === 0).length).toBeGreaterThanOrEqual(2);
  });
});
```
**Verify:** `VITEST_MAX_WORKERS=1 pnpm --filter @fixit/api test:unit -- test/catalog-oracle.test.ts` → 4 passed. If an assertion about p11/p13/p14 fails, **STOP** (fixture assumptions changed). Then `VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git commit -m "test(api): catalog oracle over the fixture world (M16-T2)"`

---

### T3 — Listed predicate (`listed.repo.ts`)
- [x] done
**Files:** `api/src/modules/catalog/listed.repo.ts`, `api/test/listed.int.test.ts`
**Context:** PRODUCT BR-01, BR-41; D-1; `web/src/mocks/lib/cards.ts` (`isListed`, `toProviderCard` null cases).
**Do:**
1. Create `api/src/modules/catalog/listed.repo.ts`:
```ts
import { Prisma } from '@prisma/client';

/** BR-01 listed (decision 009 §1) as a Prisma filter. Spread it into a `where` with the id. */
export const LISTED_WHERE = {
  onboardingComplete: true,
  publishedAt: { not: null },
  user: { status: 'active' },
  businessName: { not: null },
  categoryId: { not: null },
  baseTownId: { not: null },
  startingPrice: { not: null },
  startingUnit: { not: null },
} satisfies Prisma.ProviderProfileWhereInput;

/** FROM clause every raw catalog query uses: `p` = provider, `u` = its owner. */
export const LISTED_FROM = Prisma.sql`"ProviderProfile" p JOIN "User" u ON u.id = p."userId"`;

/** The same predicate as LISTED_WHERE, for raw SQL over LISTED_FROM. */
export const LISTED_SQL = Prisma.sql`p."onboardingComplete" AND p."publishedAt" IS NOT NULL AND u.status = 'active'
  AND p."businessName" IS NOT NULL AND p."categoryId" IS NOT NULL AND p."baseTownId" IS NOT NULL
  AND p."startingPrice" IS NOT NULL AND p."startingUnit" IS NOT NULL`;
```
2. Create `api/test/listed.int.test.ts`:
```ts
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
      await prisma.$queryRaw<{ id: string }[]>(Prisma.sql`SELECT p.id FROM ${LISTED_FROM} WHERE ${LISTED_SQL}`)
    )
      .map((r) => r.id)
      .sort(byId);
    expect(viaPrisma).toEqual(expected);
    expect(viaSql).toEqual(expected);
  });
});
```
(`seedWorld` truncates first, so no `resetDb` call is needed.)
**Verify:** `VITEST_MAX_WORKERS=1 pnpm --filter @fixit/api test:int -- test/listed.int.test.ts` → 1 passed. `VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git commit -m "feat(api): listed provider predicate for Prisma and SQL (M16-T3)"`

---

### T4 — Mappers: category and provider card
- [x] done
**Files:** `api/src/modules/catalog/mappers.ts`, `api/src/modules/catalog/mappers.test.ts`
**Context:** ARCH §2.5 `Category`, `ProviderCard`; BR-27 (`rating` null when no visible reviews → "New"); `web/src/mocks/lib/cards.ts` `toProviderCard` (same mapping); `api/src/infra/prisma/enum-map.ts` `fromPrismaIcon`. Seeded providers have no photo (M17 serves `/api/files/photos/:key`).
**Do:**
1. Create `api/src/modules/catalog/mappers.ts`:
```ts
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
```
2. Create `api/src/modules/catalog/mappers.test.ts`:
```ts
import { ProviderCard } from '@fixit/contracts';
import { describe, expect, it } from 'vitest';
import { toCategory, toProviderCard, type CardRow } from './mappers';

const cardRow = (over: Partial<CardRow> = {}): CardRow => ({
  id: 'p01',
  businessName: 'Bell & Sons Plumbing',
  photoKey: null,
  yearsExperience: 12,
  bio: 'Family plumbers.',
  verificationStatus: 'verified',
  paused: false,
  ratingAvg: 4.9,
  reviewCount: 212,
  startingPrice: 2500,
  startingUnit: 'per_hour',
  category: { id: 'plumbing', name: 'Plumbing', icon: 'wrench' },
  baseTown: { id: 'colombo', name: 'Colombo' },
  ...over,
});

describe('toCategory', () => {
  it('maps the Prisma icon to the contract icon', () => {
    expect(toCategory({ id: 'cleaning', name: 'Cleaning', blurb: 'b', icon: 'spray_can', order: 3 })).toEqual({
      id: 'cleaning',
      name: 'Cleaning',
      blurb: 'b',
      icon: 'spray-can',
      order: 3,
    });
  });
});

describe('toProviderCard', () => {
  it('maps a listed row to a valid ProviderCard', () => {
    const card = toProviderCard(cardRow());
    expect(card).toEqual({
      id: 'p01',
      businessName: 'Bell & Sons Plumbing',
      photoUrl: null,
      category: { id: 'plumbing', name: 'Plumbing', icon: 'wrench' },
      baseTown: { id: 'colombo', name: 'Colombo' },
      yearsExperience: 12,
      bio: 'Family plumbers.',
      verified: true,
      paused: false,
      rating: 4.9,
      reviewCount: 212,
      startingPrice: { amount: 2500, unit: 'per_hour' },
    });
    expect(ProviderCard.safeParse(card).success).toBe(true);
  });
  it('rating is null with 0 reviews even if ratingAvg is stale (BR-27)', () => {
    expect(toProviderCard(cardRow({ ratingAvg: 5, reviewCount: 0 }))?.rating).toBeNull();
  });
  it('not verified unless verificationStatus is verified', () => {
    expect(toProviderCard(cardRow({ verificationStatus: 'pending_review' }))?.verified).toBe(false);
  });
  it('photoUrl points at the public photo route when a photo is set', () => {
    expect(toProviderCard(cardRow({ photoKey: 'abc.jpg' }))?.photoUrl).toBe('/api/files/photos/abc.jpg');
  });
  it('null years and bio become 0 and empty', () => {
    expect(toProviderCard(cardRow({ yearsExperience: null, bio: null }))).toMatchObject({
      yearsExperience: 0,
      bio: '',
    });
  });
  it('returns null when a card field is missing', () => {
    expect(toProviderCard(cardRow({ startingPrice: null }))).toBeNull();
    expect(toProviderCard(cardRow({ startingUnit: null }))).toBeNull();
    expect(toProviderCard(cardRow({ businessName: null }))).toBeNull();
    expect(toProviderCard(cardRow({ category: null }))).toBeNull();
    expect(toProviderCard(cardRow({ baseTown: null }))).toBeNull();
  });
});
```
**Verify:** `VITEST_MAX_WORKERS=1 pnpm --filter @fixit/api test:unit -- src/modules/catalog/mappers.test.ts` → 7 passed. `VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git commit -m "feat(api): catalog category and provider card mappers (M16-T4)"`

---

### T5 — Mapper: public profile
- [x] done
**Files:** `api/src/modules/catalog/mappers.ts` (add), `api/src/modules/catalog/mappers.test.ts` (add)
**Context:** ARCH §2.5 `ProviderPublicProfile`; SPEC S3.E13 areas: base first, rest alphabetical (contracts `orderAreas`); M07 AC1 `Owned & run by Marcus Bell` (= `ownerName`, the owner's full name); `web/src/mocks/lib/profile.ts` `toPublicProfile`.
**Do:**
1. In `mappers.ts`, change the contracts import to
   `import { orderAreas, type Category, type ProviderCard, type ProviderPublicProfile } from '@fixit/contracts';`
   and add at the end:
```ts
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
```
2. In `mappers.test.ts`, extend the import to `import { toCategory, toProviderCard, toPublicProfile, type CardRow, type ProfileRow } from './mappers';`, add `ProviderPublicProfile` to the contracts import, and add:
```ts
const profileRow = (over: Partial<ProfileRow> = {}): ProfileRow => ({
  ...cardRow(),
  user: { fullName: 'Marcus Bell' },
  services: [
    { id: 'p01-s1', name: 'Leak repair', price: 2500, unit: 'per_hour' },
    { id: 'p01-s2', name: 'Water heater install', price: 30000, unit: 'fixed' },
  ],
  areas: [
    { isBase: false, town: { id: 'nugegoda', name: 'Nugegoda' } },
    { isBase: true, town: { id: 'colombo', name: 'Colombo' } },
    { isBase: false, town: { id: 'dehiwala-mount-lavinia', name: 'Dehiwala-Mount Lavinia' } },
  ],
  ...over,
});

describe('toPublicProfile', () => {
  it('adds owner, services, ordered areas and the rating summary', () => {
    const p = toPublicProfile(profileRow());
    expect(p).toMatchObject({
      ownerName: 'Marcus Bell',
      services: [
        { id: 'p01-s1', name: 'Leak repair', price: 2500, unit: 'per_hour' },
        { id: 'p01-s2', name: 'Water heater install', price: 30000, unit: 'fixed' },
      ],
      areas: [
        { id: 'colombo', name: 'Colombo', isBase: true },
        { id: 'dehiwala-mount-lavinia', name: 'Dehiwala-Mount Lavinia', isBase: false },
        { id: 'nugegoda', name: 'Nugegoda', isBase: false },
      ],
      ratingSummary: { rating: 4.9, reviewCount: 212 },
    });
    expect(ProviderPublicProfile.safeParse(p).success).toBe(true);
  });
  it('summary says New (null) with no reviews', () => {
    expect(toPublicProfile(profileRow({ reviewCount: 0, ratingAvg: null }))?.ratingSummary).toEqual({
      rating: null,
      reviewCount: 0,
    });
  });
  it('null when the card is incomplete', () => {
    expect(toPublicProfile(profileRow({ startingPrice: null }))).toBeNull();
  });
});
```
**Verify:** `VITEST_MAX_WORKERS=1 pnpm --filter @fixit/api test:unit -- src/modules/catalog/mappers.test.ts` → 10 passed. `VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git commit -m "feat(api): public provider profile mapper (M16-T5)"`

---

### T6 — Mapper: public review
- [x] done
**Files:** `api/src/modules/catalog/mappers.ts` (add), `api/src/modules/catalog/mappers.test.ts` (add)
**Context:** ARCH §2.5 `PublicReview` (`authorDisplayName` "Sarah K."; never the author's email or id); contracts `displayNameOf`; `web/src/mocks/lib/profile.ts` `publicReviewsPage` (reply mapping: `updatedAt` falls back to `createdAt`).
**Do:**
1. In `mappers.ts`, change the contracts import to
   `import { displayNameOf, orderAreas, type Category, type ProviderCard, type ProviderPublicProfile, type PublicReview } from '@fixit/contracts';`
   and add at the end:
```ts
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
```
2. In `mappers.test.ts`, add `toPublicReview, type ReviewRow` to the `./mappers` import, add `PublicReview` to the contracts import, and add:
```ts
const reviewRow = (over: Partial<ReviewRow> = {}): ReviewRow => ({
  id: 'v1',
  rating: 5,
  text: 'Fixed the leak in an hour.',
  createdAt: new Date('2026-09-12T05:00:00.000Z'),
  replyText: null,
  replyCreatedAt: null,
  replyUpdatedAt: null,
  author: { fullName: 'Sarah Kumari Perera' },
  ...over,
});

describe('toPublicReview', () => {
  it('shows "First L." and no reply', () => {
    const r = toPublicReview(reviewRow());
    expect(r).toEqual({
      id: 'v1',
      authorDisplayName: 'Sarah P.',
      rating: 5,
      text: 'Fixed the leak in an hour.',
      createdAt: '2026-09-12T05:00:00.000Z',
      reply: null,
    });
    expect(PublicReview.safeParse(r).success).toBe(true);
  });
  it('maps a reply; updatedAt falls back to createdAt', () => {
    const at = new Date('2026-09-13T05:00:00.000Z');
    expect(toPublicReview(reviewRow({ replyText: 'Thanks!', replyCreatedAt: at })).reply).toEqual({
      text: 'Thanks!',
      createdAt: at.toISOString(),
      updatedAt: at.toISOString(),
    });
  });
});
```
**Verify:** `VITEST_MAX_WORKERS=1 pnpm --filter @fixit/api test:unit -- src/modules/catalog/mappers.test.ts` → 12 passed. (If `displayNameOf('Sarah Kumari Perera')` is not `Sarah P.`, read `contracts/src/auth/names.ts` — it uses first + last initial — and **STOP** if it differs.) `VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git commit -m "feat(api): public review mapper (M16-T6)"`

---

### T7 — Search SQL fragments (`search.repo.ts`, builders)
- [x] done
**Files:** `api/src/modules/catalog/search.repo.ts`, `api/src/modules/catalog/search.repo.test.ts`
**Context:** ARCH §7.6; BR-03 (free text), BR-04 (town via service areas), BR-05 (filters, counts), BR-06 (sorts); D-3, D-4; contracts `NormalizedDiscover` (`search/match.ts`).
**Do:**
1. Create `api/src/modules/catalog/search.repo.ts`:
```ts
import { Prisma } from '@prisma/client';
import type { NormalizedDiscover, SortKey } from '@fixit/contracts';
import { LISTED_SQL } from './listed.repo';

/** BR-03: free text matches literally. `\`, `%` and `_` are escaped for ILIKE … ESCAPE '\'. */
export const escapeLike = (s: string): string => s.replace(/[\\%_]/g, (c) => `\\${c}`);

/**
 * Top rated (BR-06) = compareProviders('rating'): rating desc with no-review providers last, review count desc,
 * name (ICU root = localeCompare 'en'), id (code-unit order = JS `<`). Decision 009 §4.
 */
export const TOP_RATED = Prisma.sql`CASE WHEN p."reviewCount" > 0 THEN p."ratingAvg" END DESC NULLS LAST, p."reviewCount" DESC, p."businessName" COLLATE "und-x-icu" ASC, p.id COLLATE "C" ASC`;

/** ARCH §7.6 "base": listed + every active filter except category, so counts reflect all other filters (BR-05). */
export function baseWhere(n: NormalizedDiscover): Prisma.Sql {
  const parts: Prisma.Sql[] = [LISTED_SQL];
  if (n.text !== null) parts.push(Prisma.sql`p."searchText" ILIKE ${`%${escapeLike(n.text)}%`} ESCAPE '\\'`);
  if (n.loc !== null)
    parts.push(
      Prisma.sql`EXISTS (SELECT 1 FROM "ServiceArea" a WHERE a."providerId" = p.id AND a."townId" = ${n.loc})`,
    );
  if (n.minRating !== null) parts.push(Prisma.sql`p."reviewCount" > 0 AND p."ratingAvg" >= ${n.minRating}`);
  if (n.verifiedOnly) parts.push(Prisma.sql`p."verificationStatus" = 'verified'`);
  if (n.maxPrice !== null) parts.push(Prisma.sql`p."startingPrice" <= ${n.maxPrice}`);
  return Prisma.join(
    parts.map((x) => Prisma.sql`(${x})`),
    ' AND ',
  );
}

/** Several categories combine as OR (BR-05). */
export const categoryWhere = (cats: readonly string[] | null): Prisma.Sql =>
  cats === null ? Prisma.sql`TRUE` : Prisma.sql`p."categoryId" IN (${Prisma.join([...cats])})`;

/** BR-06, equal to compareProviders(sort, loc). "Town first" without a town is Top rated. */
export function discoverOrder(sort: SortKey, loc: string | null): Prisma.Sql {
  if (sort === 'reviews') return Prisma.sql`p."reviewCount" DESC, ${TOP_RATED}`;
  if (sort === 'town' && loc !== null)
    return Prisma.sql`CASE WHEN p."baseTownId" = ${loc} THEN 0 ELSE 1 END, ${TOP_RATED}`;
  return TOP_RATED;
}
```
   Note: inside the tagged template, `ESCAPE '\\'` reaches SQL as `ESCAPE '\'` (Prisma uses the cooked string; verified in planning).
2. Create `api/src/modules/catalog/search.repo.test.ts`:
```ts
import type { NormalizedDiscover } from '@fixit/contracts';
import { describe, expect, it } from 'vitest';
import { baseWhere, categoryWhere, discoverOrder, escapeLike, TOP_RATED } from './search.repo';

const n = (over: Partial<NormalizedDiscover> = {}): NormalizedDiscover => ({
  text: null,
  cats: null,
  matchedCategoryId: null,
  loc: null,
  minRating: null,
  verifiedOnly: false,
  maxPrice: null,
  sort: 'rating',
  page: 1,
  ...over,
});

describe('escapeLike (BR-03)', () => {
  it('escapes backslash, percent and underscore', () => {
    expect(escapeLike('50%_\\')).toBe('50\\%\\_\\\\');
    expect(escapeLike('leak repair')).toBe('leak repair');
  });
});

describe('baseWhere', () => {
  it('no filters → listed only, no parameters', () => {
    const sql = baseWhere(n());
    expect(sql.values).toEqual([]);
    expect(sql.text).toContain('"onboardingComplete"');
    expect(sql.text).not.toContain('ILIKE');
  });
  it('free text is a bound, escaped ILIKE pattern', () => {
    const sql = baseWhere(n({ text: '50%_\\' }));
    expect(sql.values).toEqual(['%50\\%\\_\\\\%']);
    expect(sql.text).toContain(`ILIKE $1 ESCAPE '\\'`);
  });
  it('every filter adds one bound value, in order', () => {
    const sql = baseWhere(n({ text: 'leak', loc: 'colombo', minRating: 4.5, verifiedOnly: true, maxPrice: 2000 }));
    expect(sql.values).toEqual(['%leak%', 'colombo', 4.5, 2000]);
    expect(sql.text).toContain('"ServiceArea"');
    expect(sql.text).toContain(`p."reviewCount" > 0 AND p."ratingAvg" >=`);
    expect(sql.text).toContain(`p."verificationStatus" = 'verified'`);
    expect(sql.text).toContain(`p."startingPrice" <=`);
  });
  it('never contains the category filter (counts, BR-05)', () => {
    expect(baseWhere(n({ cats: ['plumbing'] })).text).not.toContain('"categoryId"');
  });
});

describe('categoryWhere', () => {
  it('null → TRUE; ids → IN list', () => {
    expect(categoryWhere(null).text).toBe('TRUE');
    const sql = categoryWhere(['plumbing', 'cleaning']);
    expect(sql.values).toEqual(['plumbing', 'cleaning']);
    expect(sql.text).toContain('IN ($1,$2)');
  });
});

describe('discoverOrder (BR-06)', () => {
  it('rating and town-without-loc are Top rated', () => {
    expect(discoverOrder('rating', null).text).toBe(TOP_RATED.text);
    expect(discoverOrder('rating', 'colombo').text).toBe(TOP_RATED.text);
    expect(discoverOrder('town', null).text).toBe(TOP_RATED.text);
  });
  it('reviews = review count first, then Top rated', () => {
    const sql = discoverOrder('reviews', 'colombo');
    expect(sql.text.startsWith('p."reviewCount" DESC, ')).toBe(true);
    expect(sql.values).toEqual([]);
  });
  it('town with loc puts the base town first', () => {
    const sql = discoverOrder('town', 'colombo');
    expect(sql.text).toContain('CASE WHEN p."baseTownId" = $1 THEN 0 ELSE 1 END');
    expect(sql.values).toEqual(['colombo']);
  });
  it('ties use ICU names and C ids (decision 009 §4)', () => {
    expect(TOP_RATED.text).toContain('COLLATE "und-x-icu"');
    expect(TOP_RATED.text).toContain('p.id COLLATE "C"');
  });
});
```
**Verify:** `VITEST_MAX_WORKERS=1 pnpm --filter @fixit/api test:unit -- src/modules/catalog/search.repo.test.ts` → 10 passed. If `.text` uses a different placeholder style than `$1`, **STOP** (Prisma API differs). `VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git commit -m "feat(api): Discover SQL fragments with escaping and BR-06 order (M16-T7)"`

---

### T8 — Search SQL execution (`runDiscover`, `featuredIds`, `loadCards`)
- [x] done
**Files:** `api/src/modules/catalog/search.repo.ts` (add)
**Context:** D-2 (one REPEATABLE READ transaction, page clamp), D-4 (featured SQL order), ARCH §7.6 "load the cards for those ids and keep the SQL order"; `PAGE_SIZE.discover` = 10; `FEATURED_LIMIT` = 4 (contracts `search/compare.ts`). Behaviour is covered by the integration tests in T16–T19.
**Do:**
1. In `search.repo.ts`, replace the two import lines at the top with:
```ts
import { Prisma, type PrismaClient } from '@prisma/client';
import {
  FEATURED_LIMIT,
  PAGE_SIZE,
  type NormalizedDiscover,
  type ProviderCard,
  type SortKey,
} from '@fixit/contracts';
import { LISTED_FROM, LISTED_SQL } from './listed.repo';
import { CARD_SELECT, toProviderCard } from './mappers';

type Db = Prisma.TransactionClient;
```
2. Add at the end of `search.repo.ts`:
```ts
/** Cards for these ids, in the given order (the SQL order). */
export async function loadCards(db: Db, ids: readonly string[]): Promise<ProviderCard[]> {
  if (ids.length === 0) return [];
  const rows = await db.providerProfile.findMany({ where: { id: { in: [...ids] } }, select: CARD_SELECT });
  const byId = new Map(rows.map((r) => [r.id, r]));
  return ids.flatMap((id) => {
    const row = byId.get(id);
    const card = row === undefined ? null : toProviderCard(row);
    return card === null ? [] : [card];
  });
}

export interface DiscoverPage {
  cards: ProviderCard[];
  total: number;
  totalPages: number;
  page: number; // clamped: beyond the last page → the last page (ARCH §2.6)
  counts: ReadonlyMap<string, number>; // categoryId → count over the base filter (BR-05); absent = 0
}

/** ARCH §7.6 in one REPEATABLE READ snapshot (decision 009 §2). */
export function runDiscover(prisma: PrismaClient, n: NormalizedDiscover): Promise<DiscoverPage> {
  const where = baseWhere(n);
  const filtered = Prisma.sql`${where} AND ${categoryWhere(n.cats)}`;
  const size = PAGE_SIZE.discover;
  return prisma.$transaction(
    async (tx) => {
      const counts = await tx.$queryRaw<{ categoryId: string; n: number }[]>(
        Prisma.sql`SELECT p."categoryId" AS "categoryId", count(*)::int AS n FROM ${LISTED_FROM} WHERE ${where} GROUP BY p."categoryId"`,
      );
      const [row] = await tx.$queryRaw<{ n: number }[]>(
        Prisma.sql`SELECT count(*)::int AS n FROM ${LISTED_FROM} WHERE ${filtered}`,
      );
      const total = row?.n ?? 0;
      const totalPages = Math.ceil(total / size);
      const page = Math.min(n.page, Math.max(totalPages, 1));
      const ids = await tx.$queryRaw<{ id: string }[]>(
        Prisma.sql`SELECT p.id FROM ${LISTED_FROM} WHERE ${filtered} ORDER BY ${discoverOrder(n.sort, n.loc)} LIMIT ${size} OFFSET ${(page - 1) * size}`,
      );
      const cards = await loadCards(
        tx,
        ids.map((r) => r.id),
      );
      return { cards, total, totalPages, page, counts: new Map(counts.map((c) => [c.categoryId, c.n])) };
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
  );
}

/** BR-08: up to 4 verified listed providers with ≥ 1 review, Top rated (= selectFeatured). */
export async function featuredIds(db: Db): Promise<string[]> {
  const rows = await db.$queryRaw<{ id: string }[]>(
    Prisma.sql`SELECT p.id FROM ${LISTED_FROM} WHERE ${LISTED_SQL} AND p."verificationStatus" = 'verified' AND p."reviewCount" >= 1 ORDER BY ${TOP_RATED} LIMIT ${FEATURED_LIMIT}`,
  );
  return rows.map((r) => r.id);
}
```
**Verify:** `pnpm --filter @fixit/api typecheck` and `pnpm --filter @fixit/api lint` clean. `VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git commit -m "feat(api): Discover and featured queries in one snapshot (M16-T8)"`

---

### T9 — `CatalogService`
- [x] done
**Files:** `api/src/modules/catalog/catalog.service.ts`
**Context:** ARCH §3.2 `GET /catalog` "active categories/towns only"; contracts `CatalogResponse` comment (categories by `order`; districts by `order`; towns by district order, then town order); `web/src/mocks/handlers/catalog.ts` `catalog_get` (same order). `lookup()` feeds `normalizeDiscoverQuery` (BR-02 match + dropping unknown/hidden `cat`/`loc` ids, ARCH §2.6).
**Do:** Create `api/src/modules/catalog/catalog.service.ts`:
```ts
import { Injectable } from '@nestjs/common';
import type { CatalogResponse, NamedCategory } from '@fixit/contracts';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { CATEGORY_SELECT, toCategory } from './mappers';

/** What normalizeDiscoverQuery needs: active categories and active towns only. */
export interface DiscoverLookup {
  categories: NamedCategory[];
  towns: { id: string }[];
}

@Injectable()
export class CatalogService {
  constructor(private readonly prisma: PrismaService) {}

  async getCatalog(): Promise<CatalogResponse> {
    const [categories, districts, towns] = await this.prisma.$transaction([
      this.prisma.category.findMany({
        where: { active: true },
        orderBy: [{ order: 'asc' }, { id: 'asc' }],
        select: CATEGORY_SELECT,
      }),
      this.prisma.district.findMany({
        orderBy: [{ order: 'asc' }, { id: 'asc' }],
        select: { id: true, name: true, order: true },
      }),
      this.prisma.town.findMany({
        where: { active: true },
        orderBy: [{ district: { order: 'asc' } }, { order: 'asc' }, { id: 'asc' }],
        select: { id: true, name: true, districtId: true },
      }),
    ]);
    return { categories: categories.map(toCategory), districts, towns };
  }

  async lookup(): Promise<DiscoverLookup> {
    const [categories, towns] = await this.prisma.$transaction([
      this.prisma.category.findMany({ where: { active: true }, select: { id: true, name: true, order: true } }),
      this.prisma.town.findMany({ where: { active: true }, select: { id: true } }),
    ]);
    return { categories, towns };
  }
}
```
**Verify:** `pnpm --filter @fixit/api typecheck` clean. `VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git commit -m "feat(api): CatalogService (M16-T9)"`

---

### T10 — `SearchService`
- [x] done
**Files:** `api/src/modules/catalog/search.service.ts`
**Context:** ARCH §7.6 (`normalizeDiscoverQuery`), §2.6 `DiscoverResult` (`categoryCounts` has every active category, 0 included — as the mock); BR-02, BR-05, BR-08.
**Do:** Create `api/src/modules/catalog/search.service.ts`:
```ts
import { Injectable } from '@nestjs/common';
import {
  normalizeDiscoverQuery,
  PAGE_SIZE,
  type DiscoverQuery,
  type DiscoverResult,
  type ProviderCard,
} from '@fixit/contracts';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { CatalogService } from './catalog.service';
import { featuredIds, loadCards, runDiscover } from './search.repo';

@Injectable()
export class SearchService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly catalog: CatalogService,
  ) {}

  /** GET /providers (F-06, F-07, F-08). */
  async search(q: DiscoverQuery): Promise<DiscoverResult> {
    const lookup = await this.catalog.lookup();
    const n = normalizeDiscoverQuery(q, lookup);
    const r = await runDiscover(this.prisma, n);
    return {
      items: r.cards,
      page: r.page,
      pageSize: PAGE_SIZE.discover,
      total: r.total,
      totalPages: r.totalPages,
      categoryCounts: Object.fromEntries(lookup.categories.map((c) => [c.id, r.counts.get(c.id) ?? 0])),
      matchedCategoryId: n.matchedCategoryId,
    };
  }

  /** GET /providers/featured (F-05, BR-08). */
  async featured(): Promise<ProviderCard[]> {
    return loadCards(this.prisma, await featuredIds(this.prisma));
  }
}
```
**Verify:** `pnpm --filter @fixit/api typecheck` clean. `VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git commit -m "feat(api): SearchService for Discover and featured (M16-T10)"`

---

### T11 — `ProfileService`
- [x] done
**Files:** `api/src/modules/catalog/profile.service.ts`
**Context:** ARCH §3.2 `/providers/:id` (unlisted/suspended/draft → 404) and `/providers/:id/reviews` (visible only; provider listed); decision 003 (`reviewsWindow`, `reviewsTotalPages`; `page` echoed as `max(page, 1)` like the mock); D-1, D-5; BR-41; `web/src/mocks/lib/profile.ts` (same behaviour, newest first, ties by id desc).
**Do:** Create `api/src/modules/catalog/profile.service.ts`:
```ts
import { Injectable } from '@nestjs/common';
import {
  Id,
  reviewsTotalPages,
  reviewsWindow,
  type ProviderPublicProfile,
  type PublicReviewPage,
} from '@fixit/contracts';
import { AppError } from '../../common/errors/app-error';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { LISTED_WHERE } from './listed.repo';
import { PROFILE_SELECT, REVIEW_SELECT, toPublicProfile, toPublicReview } from './mappers';

@Injectable()
export class ProfileService {
  constructor(private readonly prisma: PrismaService) {}

  /** GET /providers/:id (F-09). Unknown, malformed, draft or suspended-owner → 404 (BR-01, BR-41, decision 009 §5). */
  async profile(id: string): Promise<ProviderPublicProfile> {
    const row = Id.safeParse(id).success
      ? await this.prisma.providerProfile.findFirst({ where: { id, ...LISTED_WHERE }, select: PROFILE_SELECT })
      : null;
    const profile = row === null ? null : toPublicProfile(row);
    if (profile === null) throw AppError.notFound('Provider');
    return profile;
  }

  /** GET /providers/:id/reviews: visible reviews, newest first, decision 003 window. */
  async reviews(id: string, page: number): Promise<PublicReviewPage> {
    await this.assertListed(id);
    const where = { providerId: id, visibility: 'visible' as const };
    const { offset, limit } = reviewsWindow(page);
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.review.count({ where }),
      this.prisma.review.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: offset,
        take: limit,
        select: REVIEW_SELECT,
      }),
    ]);
    return {
      items: rows.map(toPublicReview),
      page: Math.max(page, 1),
      pageSize: limit,
      total,
      totalPages: reviewsTotalPages(total),
    };
  }

  private async assertListed(id: string): Promise<void> {
    const found = Id.safeParse(id).success
      ? await this.prisma.providerProfile.count({ where: { id, ...LISTED_WHERE } })
      : 0;
    if (found === 0) throw AppError.notFound('Provider');
  }
}
```
**Verify:** `pnpm --filter @fixit/api typecheck` clean. `VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git commit -m "feat(api): ProfileService for public profile and reviews (M16-T11)"`

---

### T12 — Matrix world: listed L1/L2, R1 and V1
- [x] done
**Files:** `api/test/world.ts`
**Context:** ARCH §9.3 personas ("customer owns request R1 and review V1; provider owns listing L1, the provider on R1"); D-7. L1/L2 today have no service/starting price, so they are not listed under D-1 and `/providers/m-l1` would be 404.
**Do:** Edit `api/test/world.ts`:
1. Add to `MatrixWorld` (after `listings`):
```ts
  r1: { id: string; ref: string }; // completed request: customer → L1
  v1: { id: string }; // the customer's visible review of L1 on R1
```
2. Replace the `listing` helper and the `prisma.providerProfile.createMany(...)` call with:
```ts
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
      { id: 'm-l1-s1', providerId: 'm-l1', name: 'Leak repair', nameKey: 'leak repair', price: 2500, unit: 'per_hour' },
      { id: 'm-l2-s1', providerId: 'm-l2', name: 'Leak repair', nameKey: 'leak repair', price: 3000, unit: 'per_hour' },
    ],
  });
  await prisma.serviceArea.createMany({
    data: [
      { providerId: 'm-l1', townId: 'colombo', isBase: true },
      { providerId: 'm-l2', townId: 'colombo', isBase: true },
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
```
3. In the returned object, after `listings`, add `r1: { id: 'm-r1', ref: 'FX-0901' },` and `v1: { id: 'm-v1' },`.
**Verify:** `VITEST_MAX_WORKERS=1 pnpm --filter @fixit/api test:int -- test/authz-matrix.int.test.ts` → all existing rows still pass (catalog ids still `todo`). `VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git commit -m "test(api): matrix world listings are listed; add R1 and V1 (M16-T12)"`

---

### T13 — Catalog routes, module and matrix rows
- [x] done
**Files:** `api/src/modules/catalog/catalog.controller.ts`, `api/src/modules/catalog/catalog.module.ts`, `api/src/app.module.ts`, `api/test/matrix-fixtures.ts`
**Context:** ARCH §3.2 (5 rows, all **Pub**), §7.1 (controller = decorators + parse + one service call + `respond`), §9.3; `ENDPOINTS.catalog_get / providers_search / providers_featured / providers_get / providers_reviews`; the boot route audit requires each route to match exactly one entry and `@Public()` to match `access: ['public']`; the matrix guard requires a fixture for every routed id (so routes and rows land together). D-5, D-8.
**Do:**
1. Create `api/src/modules/catalog/catalog.controller.ts`:
```ts
import { Controller, Get, Param } from '@nestjs/common';
import {
  CatalogResponse,
  DiscoverQuery,
  DiscoverResult,
  ENDPOINTS,
  PageQuery,
  ProviderPublicProfile,
  PublicReviewPage,
  type ProviderCard,
} from '@fixit/contracts';
import { Public } from '../../common/decorators/public';
import { ZQuery } from '../../common/decorators/zod';
import { respond } from '../../common/http/respond';
import { CatalogService } from './catalog.service';
import { ProfileService } from './profile.service';
import { SearchService } from './search.service';

/** ARCH §3.2 public catalog routes. `providers/featured` is declared before `providers/:id` so Express matches it first. */
@Controller()
export class CatalogController {
  constructor(
    private readonly catalog: CatalogService,
    private readonly searchService: SearchService,
    private readonly profiles: ProfileService,
  ) {}

  @Public()
  @Get('catalog')
  async getCatalog(): Promise<CatalogResponse> {
    return respond(CatalogResponse, await this.catalog.getCatalog());
  }

  @Public()
  @Get('providers')
  async search(@ZQuery(DiscoverQuery) query: DiscoverQuery): Promise<DiscoverResult> {
    return respond(DiscoverResult, await this.searchService.search(query));
  }

  @Public()
  @Get('providers/featured')
  async featured(): Promise<ProviderCard[]> {
    return respond(ENDPOINTS.providers_featured.response, await this.searchService.featured());
  }

  /** `:id` is checked with the contracts Id schema in the service: malformed → 404 (decision 009 §5). */
  @Public()
  @Get('providers/:id')
  async profile(@Param('id') id: string): Promise<ProviderPublicProfile> {
    return respond(ProviderPublicProfile, await this.profiles.profile(id));
  }

  @Public()
  @Get('providers/:id/reviews')
  async reviews(@Param('id') id: string, @ZQuery(PageQuery) query: PageQuery): Promise<PublicReviewPage> {
    return respond(PublicReviewPage, await this.profiles.reviews(id, query.page));
  }
}
```
2. Create `api/src/modules/catalog/catalog.module.ts`:
```ts
import { Module } from '@nestjs/common';
import { CatalogController } from './catalog.controller';
import { CatalogService } from './catalog.service';
import { ProfileService } from './profile.service';
import { SearchService } from './search.service';

@Module({
  controllers: [CatalogController],
  providers: [CatalogService, SearchService, ProfileService],
})
export class CatalogModule {}
```
3. In `api/src/app.module.ts`: add `import { CatalogModule } from './modules/catalog/catalog.module';` and add `CatalogModule,` to `imports` right after `AuthModule,`.
4. In `api/test/matrix-fixtures.ts`, add these rows at the end of the `matrixFixtures` object:
```ts
  catalog_get: () => ({}),
  providers_search: () => ({ query: { q: 'plumbing', loc: 'colombo' } }),
  providers_featured: () => ({}),
  providers_get: (w) => ({ params: { id: w.listings.provider } }),
  providers_reviews: (w) => ({ params: { id: w.listings.provider }, query: { page: '1' } }),
```
**Verify:**
- `VITEST_MAX_WORKERS=1 pnpm --filter @fixit/api test:int -- test/authz-matrix.int.test.ts` → the 5 new `describe`s (`GET /catalog`, `GET /providers`, `GET /providers/featured`, `GET /providers/:id`, `GET /providers/:id/reviews`) each pass for anon, customer, otherCustomer, provider, otherProvider, admin, suspended; none of these ids is `todo`; the matrix guard tests pass.
- Quick manual probe (optional): `pnpm db:up && pnpm db:reset && pnpm --filter @fixit/api dev`, then `curl -s 'localhost:3000/api/providers?q=plumb' | jq '.matchedCategoryId, .total'` → `"plumbing"` and a number > 0; `curl -s -o /dev/null -w '%{http_code}' localhost:3000/api/providers/p11` → `404`.
- `VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git commit -m "feat(api): public catalog, search, featured and profile routes (M16-T13)"`

---

### T14 — Matrix privacy probe for catalog responses
- [x] done
**Files:** `api/test/authz-matrix.int.test.ts`
**Context:** ARCH §9.3 "every response body is checked: no other user's email/mobile/address appears unless the endpoint allows it (privacy probe)"; milestone AC6 ("never emails/ids of authors (privacy probe in the matrix)"); D-7 (V1 is authored by the `customer` persona, so `providers_reviews` returns it).
**Do:** Edit `api/test/authz-matrix.int.test.ts`:
1. Below the `send` function, add:
```ts
/** Privacy probe (ARCH §9.3) for public catalog responses: no account email or user id ever appears. */
const privateStrings = (w: MatrixWorld): string[] => [
  '@matrix.test',
  ...Object.values(w.users).map((u) => u.id),
  w.login.id,
];
```
2. Inside `it(persona, async () => { … })`, after the existing `expect(exp.accepts(…)…).toBe(true);`, add:
```ts
        if (ep.domain === 'catalog' && res.status < 300) {
          for (const secret of privateStrings(world))
            expect(res.text, `${ep.id} leaks "${secret}" to ${persona}`).not.toContain(secret);
        }
```
**Verify:** `VITEST_MAX_WORKERS=1 pnpm --filter @fixit/api test:int -- test/authz-matrix.int.test.ts` → all rows pass. Sanity (do not commit): temporarily add `authorId: true` to `REVIEW_SELECT` and `authorId: r.authorId` to the object `toPublicReview` returns — `respond()` strips it, so the probe still passes; that is expected and shows the strip works. Revert the sanity change. `VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git commit -m "test(api): privacy probe on public catalog responses (M16-T14)"`

---

### T15 — `GET /catalog` integration test
- [x] done
**Files:** `api/test/catalog.int.test.ts`
**Context:** ARCH §3.2 (active only), contracts `CatalogResponse` order rules; M05 AC1 (Location grouped Colombo / Gampaha / Kalutara); ARCH §2.6 (unknown/hidden `cat`/`loc` ignored).
**Do:** Create `api/test/catalog.int.test.ts`:
```ts
import { CatalogResponse, DiscoverResult } from '@fixit/contracts';
import { buildWorld } from '@fixit/fixtures';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { seedWorld } from '../prisma/seed-world';
import { createTestApp, TEST_NOW, type TestHarness } from './app';

let h: TestHarness;
const world = buildWorld(TEST_NOW);
beforeAll(async () => {
  h = await createTestApp();
  await seedWorld(h.prisma, TEST_NOW);
}, 120_000);
afterAll(async () => {
  await h.close();
});

const getCatalog = async () =>
  CatalogResponse.parse((await request(h.server).get('/api/catalog').expect(200)).body);

describe('GET /catalog', () => {
  it('returns active categories, districts and towns in order (S1, S2)', async () => {
    const c = await getCatalog();
    expect(c.categories).toEqual(
      world.categories
        .filter((x) => x.active)
        .sort((a, b) => a.order - b.order)
        .map(({ id, name, blurb, icon, order }) => ({ id, name, blurb, icon, order })),
    );
    const districts = [...world.districts].sort((a, b) => a.order - b.order);
    expect(c.districts).toEqual(districts.map(({ id, name, order }) => ({ id, name, order })));
    const dOrder = new Map(districts.map((d, i) => [d.id, i]));
    expect(c.towns).toEqual(
      world.towns
        .filter((t) => t.active)
        .sort(
          (a, b) =>
            (dOrder.get(a.districtId) ?? 0) - (dOrder.get(b.districtId) ?? 0) ||
            a.order - b.order ||
            a.id.localeCompare(b.id),
        )
        .map(({ id, name, districtId }) => ({ id, name, districtId })),
    );
    expect([c.categories.length, c.districts.length, c.towns.length]).toEqual([8, 3, 18]);
  });

  it('hidden categories and towns are left out, and search ignores their ids', async () => {
    await h.prisma.category.update({ where: { id: 'handyman' }, data: { active: false } });
    await h.prisma.town.update({ where: { id: 'negombo' }, data: { active: false } });
    try {
      const c = await getCatalog();
      expect(c.categories.map((x) => x.id)).not.toContain('handyman');
      expect(c.towns.map((t) => t.id)).not.toContain('negombo');
      const filtered = DiscoverResult.parse(
        (await request(h.server).get('/api/providers').query({ cat: 'handyman', loc: 'negombo' }).expect(200))
          .body,
      );
      const plain = DiscoverResult.parse((await request(h.server).get('/api/providers').expect(200)).body);
      expect(Object.keys(filtered.categoryCounts)).not.toContain('handyman');
      expect(filtered.total).toBe(plain.total);
    } finally {
      await h.prisma.category.update({ where: { id: 'handyman' }, data: { active: true } });
      await h.prisma.town.update({ where: { id: 'negombo' }, data: { active: true } });
    }
  });
});
```
**Verify:** `VITEST_MAX_WORKERS=1 pnpm --filter @fixit/api test:int -- test/catalog.int.test.ts` → 2 passed. If the town order differs only for towns with equal `order` inside one district, **STOP** with a blocker (fixture order assumption). `VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git commit -m "test(api): GET /catalog order and hidden entries (M16-T15)"`

---

### T16 — Search equals the contracts oracle (sorts × towns × filters)
- [x] done
**Files:** `api/test/search.int.test.ts`
**Context:** Milestone AC4 (order of `sort=rating|reviews|town&loc=…` equals `compareProviders()`; `categoryCounts` with all other filters; no-review providers excluded under any minimum rating); ARCH §7.6 contract test; BR-02…BR-06; T2 oracle.
**Do:** Create `api/test/search.int.test.ts`:
```ts
import { DiscoverResult } from '@fixit/contracts';
import { buildWorld } from '@fixit/fixtures';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { seedWorld } from '../prisma/seed-world';
import { createTestApp, TEST_NOW, type TestHarness } from './app';
import { expectedSearch } from './catalog-oracle';

let h: TestHarness;
const world = buildWorld(TEST_NOW);
beforeAll(async () => {
  h = await createTestApp();
  await seedWorld(h.prisma, TEST_NOW);
}, 120_000);
afterAll(async () => {
  await h.close();
});

/** Page 1 plus the ids of every page, in order. */
async function allPages(raw: Record<string, string>): Promise<{ first: DiscoverResult; ids: string[] }> {
  const first = DiscoverResult.parse((await request(h.server).get('/api/providers').query(raw).expect(200)).body);
  const ids = first.items.map((c) => c.id);
  for (let page = 2; page <= first.totalPages; page++) {
    const next = DiscoverResult.parse(
      (await request(h.server).get('/api/providers').query({ ...raw, page: String(page) }).expect(200)).body,
    );
    ids.push(...next.items.map((c) => c.id));
  }
  return { first, ids };
}

const TOWNS = ['colombo', 'dehiwala-mount-lavinia', 'maharagama', 'sri-jayawardenepura-kotte'];
const SORTS = ['rating', 'reviews', 'town'];
const COMBOS: Record<string, string>[] = [
  {},
  { sort: 'reviews' },
  { sort: 'town' }, // no town → Top rated (BR-06)
  ...TOWNS.flatMap((loc) => SORTS.map((sort) => ({ loc, sort }))),
  { q: 'plumb' },
  { q: 'plumb', loc: 'dehiwala-mount-lavinia' },
  { q: 'PLUMBING' },
  { q: 'pl' }, // < 4 chars → free text
  { q: 'repair' },
  { q: 'leak' },
  { cat: 'plumbing,cleaning' },
  { cat: 'plumbing', sort: 'reviews' },
  { rating: '3.5' },
  { rating: '4' },
  { rating: '4.5' },
  { verified: '1' },
  { price: '2000' },
  { price: '5000' },
  { price: '10000' },
  { rating: '4.5', verified: '1', loc: 'colombo' },
  { cat: 'painting', price: '2000', sort: 'town', loc: 'negombo' },
  { q: 'repair', cat: 'appliance,electrical', rating: '4', sort: 'reviews' },
];

describe('GET /providers equals compareProviders() + filters over the fixture world (AC4)', () => {
  it('the default search spans more than one page', () => {
    expect(expectedSearch(world, {}).totalPages).toBeGreaterThan(1);
  });
  for (const raw of COMBOS) {
    it(new URLSearchParams(raw).toString() || '(no params)', async () => {
      const exp = expectedSearch(world, raw);
      const got = await allPages(raw);
      expect(got.ids).toEqual(exp.ids);
      expect(got.first.total).toBe(exp.total);
      expect(got.first.totalPages).toBe(exp.totalPages);
      expect(got.first.pageSize).toBe(10);
      expect(got.first.categoryCounts).toEqual(exp.categoryCounts);
      expect(got.first.matchedCategoryId).toBe(exp.matchedCategoryId);
    });
  }
  it('providers with no reviews are excluded under every minimum rating', async () => {
    for (const rating of ['3.5', '4', '4.5']) {
      const { first, ids } = await allPages({ rating });
      expect(first.items.every((c) => c.reviewCount > 0)).toBe(true);
      expect(ids.length).toBe(first.total);
    }
  });
});
```
**Verify:** `VITEST_MAX_WORKERS=1 pnpm --filter @fixit/api test:int -- test/search.int.test.ts` → 35 passed. If an order assertion fails only between providers with equal rating and review count, **STOP** with a blocker naming the two ids and names (collation mismatch, decision 009 §4). `VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git commit -m "test(api): Discover SQL order and counts equal the contracts oracle (M16-T16)"`

---

### T17 — Search edge cases (BR-02, escaping, unknown ids, page clamp)
- [x] done
**Files:** `api/test/search-edge.int.test.ts`
**Context:** Milestone AC3; ARCH §2.6 (unknown `cat`/`loc` dropped; `page` beyond last → last); M06 AC4 (junk URL → defaults); `DiscoverQuery` `.catch()` defaults.
**Do:** Create `api/test/search-edge.int.test.ts`:
```ts
import { DiscoverResult } from '@fixit/contracts';
import { buildWorld } from '@fixit/fixtures';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { seedWorld } from '../prisma/seed-world';
import { createTestApp, TEST_NOW, type TestHarness } from './app';

let h: TestHarness;
const world = buildWorld(TEST_NOW);
beforeAll(async () => {
  h = await createTestApp();
  await seedWorld(h.prisma, TEST_NOW);
}, 120_000);
afterAll(async () => {
  await h.close();
});

const search = async (raw: Record<string, string>): Promise<DiscoverResult> =>
  DiscoverResult.parse((await request(h.server).get('/api/providers').query(raw).expect(200)).body);

describe('Discover query edge cases (AC3)', () => {
  it('q=plumb applies the Plumbing category, not free text (BR-02)', async () => {
    const r = await search({ q: 'plumb' });
    expect(r.matchedCategoryId).toBe('plumbing');
    expect(r.total).toBeGreaterThan(0);
    expect(r.items.every((c) => c.category.id === 'plumbing')).toBe(true);
  });

  for (const q of ['50%_\\', '%', '_', '\\', "'; DROP TABLE x; --"]) {
    it(`q=${JSON.stringify(q)} is matched literally: 0 results, no SQL error`, async () => {
      const r = await search({ q });
      expect(r.total).toBe(0);
      expect(r.items).toEqual([]);
      expect(r.matchedCategoryId).toBeNull();
    });
  }

  it('unknown cat and loc ids are ignored', async () => {
    const withJunk = await search({ cat: 'atlantis,plumbing', loc: 'atlantis' });
    const clean = await search({ cat: 'plumbing' });
    expect(withJunk).toEqual(clean);
  });

  it('page=999 returns the last page', async () => {
    const first = await search({});
    const last = await search({ page: String(first.totalPages) });
    const r = await search({ page: '999' });
    expect(r.page).toBe(first.totalPages);
    expect(r.items.map((c) => c.id)).toEqual(last.items.map((c) => c.id));
  });

  it('junk params render the defaults (M06 AC4)', async () => {
    const junk = await search({ rating: '9', page: '-1', cat: ',,x', sort: 'nope', price: '1', verified: 'yes' });
    expect(junk).toEqual(await search({}));
  });

  it('no matches → empty page 1 with every active category counted', async () => {
    const r = await search({ q: 'zzzz nothing here' });
    expect([r.total, r.totalPages, r.page, r.items.length]).toEqual([0, 0, 1, 0]);
    expect(Object.keys(r.categoryCounts).sort()).toEqual(
      world.categories
        .filter((c) => c.active)
        .map((c) => c.id)
        .sort(),
    );
  });
});
```
**Verify:** `VITEST_MAX_WORKERS=1 pnpm --filter @fixit/api test:int -- test/search-edge.int.test.ts` → 10 passed. `VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git commit -m "test(api): Discover escaping, unknown ids and page clamp (M16-T17)"`

---

### T18 — Stored columns, name collation, timing
- [ ] done
**Files:** `api/test/search-columns.int.test.ts`
**Context:** Milestone AC4 ("Verified only and price steps filter on stored columns"; no-review providers excluded), AC7 (< 100 ms, logged, informational); D-9 in ARCH §11 (aggregates stored); decision 009 §4 (collation). Each test changes one stored value and restores it in `finally`.
**Do:** Create `api/test/search-columns.int.test.ts`:
```ts
import { compareProviders, DiscoverResult } from '@fixit/contracts';
import { buildWorld } from '@fixit/fixtures';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { seedWorld } from '../prisma/seed-world';
import { createTestApp, TEST_NOW, type TestHarness } from './app';
import { listedProviders } from './catalog-oracle';

let h: TestHarness;
const listed = listedProviders(buildWorld(TEST_NOW));
beforeAll(async () => {
  h = await createTestApp();
  await seedWorld(h.prisma, TEST_NOW);
}, 120_000);
afterAll(async () => {
  await h.close();
});

async function allIds(raw: Record<string, string>): Promise<string[]> {
  const first = DiscoverResult.parse((await request(h.server).get('/api/providers').query(raw).expect(200)).body);
  const ids = first.items.map((c) => c.id);
  for (let page = 2; page <= first.totalPages; page++) {
    const next = DiscoverResult.parse(
      (await request(h.server).get('/api/providers').query({ ...raw, page: String(page) }).expect(200)).body,
    );
    ids.push(...next.items.map((c) => c.id));
  }
  return ids;
}

function pick<T>(list: readonly T[], what: string): T {
  const [x] = list;
  if (x === undefined) throw new Error(`fixture has no ${what}`);
  return x;
}

describe('filters read the stored columns (AC4, D9)', () => {
  it('Verified only reads verificationStatus', async () => {
    const p = pick(
      listed.filter((x) => !x.verified),
      'unverified listed provider',
    );
    const before = await h.prisma.providerProfile.findUniqueOrThrow({
      where: { id: p.id },
      select: { verificationStatus: true },
    });
    expect(await allIds({ verified: '1' })).not.toContain(p.id);
    await h.prisma.providerProfile.update({ where: { id: p.id }, data: { verificationStatus: 'verified' } });
    try {
      expect(await allIds({ verified: '1' })).toContain(p.id);
    } finally {
      await h.prisma.providerProfile.update({
        where: { id: p.id },
        data: { verificationStatus: before.verificationStatus },
      });
    }
  });

  it('price steps read startingPrice', async () => {
    const p = pick(
      listed.filter((x) => x.startingPrice > 2000),
      'provider starting above LKR 2,000',
    );
    expect(await allIds({ price: '2000' })).not.toContain(p.id);
    await h.prisma.providerProfile.update({ where: { id: p.id }, data: { startingPrice: 100 } });
    try {
      expect(await allIds({ price: '2000' })).toContain(p.id);
    } finally {
      await h.prisma.providerProfile.update({ where: { id: p.id }, data: { startingPrice: p.startingPrice } });
    }
  });

  it('a stale ratingAvg on a provider with 0 reviews never passes a minimum rating', async () => {
    const p = pick(
      listed.filter((x) => x.reviewCount === 0),
      'listed provider without reviews',
    );
    await h.prisma.providerProfile.update({ where: { id: p.id }, data: { ratingAvg: 5 } });
    try {
      expect(await allIds({ rating: '3.5' })).not.toContain(p.id);
      expect(await allIds({})).toContain(p.id);
    } finally {
      await h.prisma.providerProfile.update({ where: { id: p.id }, data: { ratingAvg: null } });
    }
  });
});

describe('ties use the same name order as compareProviders (decision 009 §4)', () => {
  it('"apple…" sorts before "Banana…" like localeCompare(en)', async () => {
    const [a, b] = listed.filter((x) => x.reviewCount === 0);
    if (a === undefined || b === undefined) throw new Error('need two listed providers without reviews');
    const renamed = [
      { ...a, businessName: 'Banana Paint Works' },
      { ...b, businessName: 'apple Tree Care' },
    ];
    for (const r of renamed)
      await h.prisma.providerProfile.update({ where: { id: r.id }, data: { businessName: r.businessName } });
    try {
      const ids = (await allIds({})).filter((id) => id === a.id || id === b.id);
      expect(ids).toEqual([...renamed].sort(compareProviders('rating')).map((x) => x.id));
      expect(ids).toEqual([b.id, a.id]);
    } finally {
      for (const x of [a, b])
        await h.prisma.providerProfile.update({ where: { id: x.id }, data: { businessName: x.businessName } });
    }
  });
});

describe('timing (AC7, informational)', () => {
  it('logs the median GET /providers time over the seeded world', async () => {
    const q = { q: 'repair', loc: 'colombo', rating: '4', sort: 'town' };
    await request(h.server).get('/api/providers').query(q).expect(200); // warm-up
    const times: number[] = [];
    for (let i = 0; i < 10; i++) {
      const t0 = performance.now();
      await request(h.server).get('/api/providers').query(q).expect(200);
      times.push(performance.now() - t0);
    }
    times.sort((x, y) => x - y);
    const median = times[5] ?? Number.NaN;
    console.info(`[M16 AC7] GET /providers median ${median.toFixed(1)} ms over 10 runs (target < 100 ms)`);
    expect(median).toBeLessThan(1000); // loose guard only; the < 100 ms target is read from the log
  });
});
```
**Verify:** `VITEST_MAX_WORKERS=1 pnpm --filter @fixit/api test:int -- test/search-columns.int.test.ts` → 5 passed; the output shows the `[M16 AC7]` line (write the number in your T23 report). If the collation test fails, **STOP** with a blocker (decision 009 §4 does not hold on this DB). `VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git commit -m "test(api): Discover filters on stored columns, tie order, timing (M16-T18)"`

---

### T19 — Featured and suspension visibility
- [ ] done
**Files:** `api/test/visibility.int.test.ts`
**Context:** Milestone AC5; BR-08 (≤ 4 verified, ≥ 1 review, Top rated), BR-01, BR-41 (suspended → hidden from search, featured and direct link; the suspension is done in SQL, as an admin would in M20).
**Do:** Create `api/test/visibility.int.test.ts`:
```ts
import { DiscoverResult, ENDPOINTS, ErrorEnvelope } from '@fixit/contracts';
import { buildWorld } from '@fixit/fixtures';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { seedWorld } from '../prisma/seed-world';
import { createTestApp, TEST_NOW, type TestHarness } from './app';
import { expectedFeatured } from './catalog-oracle';

let h: TestHarness;
const world = buildWorld(TEST_NOW);
beforeAll(async () => {
  h = await createTestApp();
  await seedWorld(h.prisma, TEST_NOW);
}, 120_000);
afterAll(async () => {
  await h.close();
});

const featured = async () =>
  ENDPOINTS.providers_featured.response.parse(
    (await request(h.server).get('/api/providers/featured').expect(200)).body,
  );

async function allIds(raw: Record<string, string>): Promise<string[]> {
  const first = DiscoverResult.parse((await request(h.server).get('/api/providers').query(raw).expect(200)).body);
  const ids = first.items.map((c) => c.id);
  for (let page = 2; page <= first.totalPages; page++) {
    const next = DiscoverResult.parse(
      (await request(h.server).get('/api/providers').query({ ...raw, page: String(page) }).expect(200)).body,
    );
    ids.push(...next.items.map((c) => c.id));
  }
  return ids;
}

describe('GET /providers/featured (BR-08, AC5)', () => {
  it('returns ≤ 4 verified providers with ≥ 1 review in Top rated order', async () => {
    const cards = await featured();
    expect(cards.map((c) => c.id)).toEqual(expectedFeatured(world));
    expect(cards.length).toBeGreaterThan(0);
    expect(cards.length).toBeLessThanOrEqual(4);
    for (const c of cards) {
      expect(c.verified).toBe(true);
      expect(c.reviewCount).toBeGreaterThanOrEqual(1);
    }
  });
});

describe('a provider whose user is suspended disappears (BR-41, AC5)', () => {
  it('from Discover, featured, its profile and its reviews', async () => {
    const target = expectedFeatured(world)[0];
    if (target === undefined) throw new Error('fixture has no featured provider');
    const { userId } = await h.prisma.providerProfile.findUniqueOrThrow({
      where: { id: target },
      select: { userId: true },
    });
    expect(await allIds({})).toContain(target);
    await h.prisma.$executeRaw`UPDATE "User" SET status = 'suspended' WHERE id = ${userId}`;
    try {
      expect(await allIds({})).not.toContain(target);
      expect((await featured()).map((c) => c.id)).not.toContain(target);
      for (const path of [`/api/providers/${target}`, `/api/providers/${target}/reviews`]) {
        const res = await request(h.server).get(path).expect(404);
        expect(ErrorEnvelope.parse(res.body).error.code).toBe('NOT_FOUND');
      }
    } finally {
      await h.prisma.$executeRaw`UPDATE "User" SET status = 'active' WHERE id = ${userId}`;
    }
    expect((await featured()).map((c) => c.id)).toContain(target);
  });
});
```
**Verify:** `VITEST_MAX_WORKERS=1 pnpm --filter @fixit/api test:int -- test/visibility.int.test.ts` → 2 passed. (If `$executeRaw` complains about comparing the enum column to text, change `'suspended'` to `'suspended'::"AccountStatus"` and `'active'` likewise — a 2-line fix.) `VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git commit -m "test(api): featured order and suspended providers hidden (M16-T19)"`

---

### T20 — Public profile integration test
- [ ] done
**Files:** `api/test/profile.int.test.ts`
**Context:** Milestone AC1 (suspended/draft → 404); M07 AC1 (`Owned & run by Marcus Bell`, base town first then alphabetical, `Starting at` LKR 2,500 / hour), AC6 (`/providers/unknown`, a suspended provider, Kasun's draft → not found); D-5. Fixture facts (guarded in T2): p11 = Kasun's draft, p14 = owner suspended, p13 = paused.
**Do:** Create `api/test/profile.int.test.ts`:
```ts
import { ErrorEnvelope, ProviderPublicProfile } from '@fixit/contracts';
import { buildWorld } from '@fixit/fixtures';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { seedWorld } from '../prisma/seed-world';
import { createTestApp, TEST_NOW, type TestHarness } from './app';
import { listedProviders } from './catalog-oracle';

let h: TestHarness;
const world = buildWorld(TEST_NOW);
beforeAll(async () => {
  h = await createTestApp();
  await seedWorld(h.prisma, TEST_NOW);
}, 120_000);
afterAll(async () => {
  await h.close();
});

const profile = async (id: string) =>
  ProviderPublicProfile.parse((await request(h.server).get(`/api/providers/${id}`).expect(200)).body);

describe('GET /providers/:id (F-09, M07 AC1)', () => {
  it('returns p01 with owner, services, ordered areas and stored aggregates', async () => {
    const p = await profile('p01');
    const exp = listedProviders(world).find((x) => x.id === 'p01');
    expect(p).toMatchObject({
      id: 'p01',
      businessName: 'Bell & Sons Plumbing',
      ownerName: 'Marcus Bell',
      verified: true,
      paused: false,
      photoUrl: null,
      category: { id: 'plumbing' },
      baseTown: { id: 'colombo' },
      startingPrice: { amount: 2500, unit: 'per_hour' },
      rating: exp?.rating,
      reviewCount: exp?.reviewCount,
    });
    expect(p.ratingSummary).toEqual({ rating: p.rating, reviewCount: p.reviewCount });
    expect(p.services.map((s) => s.id)).toEqual(
      world.services.filter((s) => s.providerId === 'p01').map((s) => s.id),
    );
    expect(p.areas[0]).toMatchObject({ id: 'colombo', isBase: true });
    const rest = p.areas.slice(1);
    expect(rest.every((a) => !a.isBase)).toBe(true);
    expect(rest.map((a) => a.name)).toEqual(
      rest.map((a) => a.name).sort((x, y) => x.localeCompare(y, 'en', { sensitivity: 'base' })),
    );
    expect(p.areas.map((a) => a.id).sort()).toEqual(
      world.areas
        .filter((a) => a.providerId === 'p01')
        .map((a) => a.townId)
        .sort(),
    );
  });

  it('a paused provider is still public, flagged paused', async () => {
    expect((await profile('p13')).paused).toBe(true);
  });

  for (const [id, why] of [
    ['unknown', 'unknown id'],
    ['p11', 'draft listing (Kasun)'],
    ['p14', 'owner suspended'],
    ['x'.repeat(60), 'malformed id'],
  ] as const) {
    it(`${why} → 404 NOT_FOUND`, async () => {
      const res = await request(h.server).get(`/api/providers/${id}`).expect(404);
      expect(ErrorEnvelope.parse(res.body).error.code).toBe('NOT_FOUND');
    });
  }
});
```
**Verify:** `VITEST_MAX_WORKERS=1 pnpm --filter @fixit/api test:int -- test/profile.int.test.ts` → 6 passed. `VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git commit -m "test(api): public provider profile and not-found cases (M16-T20)"`

---

### T21 — Public reviews window and privacy
- [ ] done
**Files:** `api/test/profile-reviews.int.test.ts`
**Context:** Milestone AC6 (read with D-6: `page=1` then `page=2`); decision 003; M07 AC3 (5 newest, `Sarah K.` names, `Show more reviews` loads 10 more); S3.E11; hidden reviews never public (fixture: `v-FX-2028` on p10 is hidden); BR-27.
**Do:** Create `api/test/profile-reviews.int.test.ts`:
```ts
import { displayNameOf, ErrorEnvelope, PublicReviewPage, reviewsTotalPages } from '@fixit/contracts';
import { buildWorld } from '@fixit/fixtures';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { seedWorld } from '../prisma/seed-world';
import { createTestApp, TEST_NOW, type TestHarness } from './app';

let h: TestHarness;
const world = buildWorld(TEST_NOW);
beforeAll(async () => {
  h = await createTestApp();
  await seedWorld(h.prisma, TEST_NOW);
}, 120_000);
afterAll(async () => {
  await h.close();
});

const visibleOf = (providerId: string) =>
  world.reviews
    .filter((v) => v.providerId === providerId && v.visibility === 'visible')
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));
const fullName = new Map(world.users.map((u) => [u.id, u.fullName]));

async function reviews(id: string, page?: number): Promise<{ body: PublicReviewPage; text: string }> {
  const req = request(h.server).get(`/api/providers/${id}/reviews`);
  const res = await (page === undefined ? req : req.query({ page: String(page) })).expect(200);
  return { body: PublicReviewPage.parse(res.body), text: res.text };
}

describe('GET /providers/:id/reviews (decision 003, AC6)', () => {
  it('page 1 = the 5 newest visible reviews, page 2 = the next 10', async () => {
    const exp = visibleOf('p01');
    expect(exp.length).toBeGreaterThan(15);
    const p1 = (await reviews('p01')).body;
    const p2 = (await reviews('p01', 2)).body;
    expect([p1.page, p1.pageSize, p1.total, p1.totalPages]).toEqual([
      1,
      5,
      exp.length,
      reviewsTotalPages(exp.length),
    ]);
    expect(p1.items.map((r) => r.id)).toEqual(exp.slice(0, 5).map((r) => r.id));
    expect([p2.page, p2.pageSize]).toEqual([2, 10]);
    expect(p2.items.map((r) => r.id)).toEqual(exp.slice(5, 15).map((r) => r.id));
  });

  it('authors show as "First L." and the body has no author email or id (privacy)', async () => {
    const exp = visibleOf('p01');
    const { body, text } = await reviews('p01');
    body.items.forEach((r, i) => {
      const fx = exp[i];
      if (fx === undefined) throw new Error('fixture shorter than page 1');
      expect(r.authorDisplayName).toBe(displayNameOf(fullName.get(fx.authorId) ?? ''));
      expect(Object.keys(r).sort()).toEqual(['authorDisplayName', 'createdAt', 'id', 'rating', 'reply', 'text']);
      expect(text).not.toContain(fx.authorId);
    });
    expect(text).not.toContain('@fixit.test');
  });

  it('hidden reviews never appear and are not counted', async () => {
    const hidden = world.reviews.find((v) => v.visibility === 'hidden');
    if (hidden === undefined) throw new Error('fixture has no hidden review');
    const exp = visibleOf(hidden.providerId);
    const first = (await reviews(hidden.providerId)).body;
    expect(first.total).toBe(exp.length);
    const ids = first.items.map((r) => r.id);
    for (let page = 2; page <= first.totalPages; page++)
      ids.push(...(await reviews(hidden.providerId, page)).body.items.map((r) => r.id));
    expect(ids).toEqual(exp.map((r) => r.id));
    expect(ids).not.toContain(hidden.id);
  });

  it('a provider reply is included', async () => {
    const newest = visibleOf('p01')[0];
    if (newest === undefined) throw new Error('p01 has no reviews');
    const at = new Date('2026-11-20T04:30:00.000Z');
    await h.prisma.review.update({ where: { id: newest.id }, data: { replyText: 'Thank you!', replyCreatedAt: at } });
    try {
      expect((await reviews('p01')).body.items[0]?.reply).toEqual({
        text: 'Thank you!',
        createdAt: at.toISOString(),
        updatedAt: at.toISOString(),
      });
    } finally {
      await h.prisma.review.update({ where: { id: newest.id }, data: { replyText: null, replyCreatedAt: null } });
    }
  });

  it('a provider with no reviews returns an empty first page (BR-27 "New")', async () => {
    const id = 'p13'; // listed, 0 reviews (guarded in T2)
    expect(visibleOf(id)).toEqual([]);
    expect((await reviews(id)).body).toEqual({ items: [], page: 1, pageSize: 5, total: 0, totalPages: 0 });
  });

  it('junk page values fall back to page 1', async () => {
    const r = (await request(h.server).get('/api/providers/p01/reviews').query({ page: 'abc' }).expect(200)).body;
    expect(PublicReviewPage.parse(r).page).toBe(1);
  });

  for (const id of ['p14', 'p11', 'unknown']) {
    it(`${id} → 404 (not listed)`, async () => {
      const res = await request(h.server).get(`/api/providers/${id}/reviews`).expect(404);
      expect(ErrorEnvelope.parse(res.body).error.code).toBe('NOT_FOUND');
    });
  }
});
```
**Verify:** `VITEST_MAX_WORKERS=1 pnpm --filter @fixit/api test:int -- test/profile-reviews.int.test.ts` → 9 passed. `VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git commit -m "test(api): public reviews window, hidden reviews and author privacy (M16-T21)"`

---

### T22 — Web: `catalog` leaves the default mock domains
- [ ] done
**Files:** `.env.example` (and your untracked `apps/web/.env.local`)
**Context:** milestone header (`providers,requests,reviews,admin`); `docs/milestones/M00-index.md` "Mock domains over time" (M16 row); ARCH §4.4, D23. MSW `catalog` handlers stay registered for web tests (`web/src/mocks/node.ts` uses all handlers).
**Do:**
1. In `.env.example`, replace these two lines:
```
# Phase C: each backend milestone removes its domain (docs/milestones/M00-index.md). After M15: auth is real.
VITE_MOCK_DOMAINS=catalog,providers,requests,reviews,admin
```
   with:
```
# Phase C: each backend milestone removes its domain (docs/milestones/M00-index.md). After M16: auth and catalog are real.
VITE_MOCK_DOMAINS=providers,requests,reviews,admin
```
2. In `apps/web/.env.local` (untracked, do not commit), set `VITE_MOCK_DOMAINS=providers,requests,reviews,admin`.
**Verify:** `grep -n VITE_MOCK_DOMAINS .env.example apps/web/.env.local` → both `providers,requests,reviews,admin`. `git status --short` shows only `.env.example`. `VITEST_MAX_WORKERS=1 pnpm verify` green (web tests still use every MSW handler).
**Commit:** `git commit -m "chore(web): catalog domain is real by default (M16-T22)"`

---

### T23 — M16 acceptance checks
- [ ] done
**Files:** none (results go in your final report; a human records the manual ones in the M16 review)
**Context:** `docs/milestones/M16-catalog-search-api.md` acceptance criteria; M05, M06, M07 acceptance criteria.
**Do:** run every check; mark each ✅/❌ with the evidence in your report.
1. **AC1 matrix:** `VITEST_MAX_WORKERS=1 pnpm --filter @fixit/api test:int -- test/authz-matrix.int.test.ts` → the 5 catalog endpoints pass for all 7 personas (public: never 401/403) with the privacy probe; `profile.int.test.ts` passes (p11 draft, p14 suspended, unknown → 404).
2. **AC3:** `search-edge.int.test.ts` passes (`q=plumb` → `matchedCategoryId=plumbing`; `q=50%_\` → 0 results, 200; unknown `cat`/`loc` ignored; `page=999` → last page).
3. **AC4:** `search.int.test.ts` (sort × town × filter combos equal `compareProviders()` + oracle counts; no-review exclusion) and `search-columns.int.test.ts` (verified/price/rating on stored columns; collation tie) pass.
4. **AC5:** `visibility.int.test.ts` passes.
5. **AC6:** `profile-reviews.int.test.ts` passes (`page=1` → 5, `page=2` → next 10, newest first, `First L.` names, no emails/ids; decision 009 §6 explains `size`).
6. **AC7:** copy the `[M16 AC7] … median … ms` line from the `search-columns.int.test.ts` output; ✅ if < 100 ms (informational, never blocks).
7. Other new tests: `catalog.int.test.ts`, `listed.int.test.ts`, `catalog-oracle.test.ts`, `mappers.test.ts`, `search.repo.test.ts` pass.
8. `pnpm format && VITEST_MAX_WORKERS=1 pnpm verify` green; `git log --oneline m16-start..` shows one commit per task T1–T22.
9. **AC2 manual checks for the human** (write them in the report as "needs human", with these exact steps):
   - `pnpm db:reset && pnpm dev` with `apps/web/.env.local` from T22. In DevTools → Network, `/api/catalog`, `/api/providers…` must **not** be served by the service worker (real API); `/api/me/request-eligibility/…` must be (mocked `requests`).
   - At 1440px and 390px (and 800px where the criterion says so), walk **M05 AC1–AC4**: Home hero search with towns grouped Colombo / Gampaha / Kalutara; 8 categories; Featured = ≤ 4 verified cards with reviews, Top rated, category-icon tiles (no photos), `From LKR 2,500 / hour`; "plumb" + Dehiwala-Mount Lavinia → `/discover?q=plumb&loc=dehiwala-mount-lavinia`; category card → `/discover?cat=plumbing`.
   - **M06 AC1–AC7**: the above URL shows Plumbing ticked, `{n} providers found`, `Showing Plumbing in Dehiwala-Mount Lavinia`; every filter, category counts, sorts (incl. town first without a town = Top rated), new-search reset rules, `Clear all`, Back/Forward, junk URL `rating=9&page=-1&cat=,,x`, pagination (> 10 results with no filters), empty state with `Clear filters`, phone filter sheet (`Show {n} providers`), 800px side sheet.
   - **M07 AC1–AC3, AC5, AC6**: `/providers/p01` header, `Owned & run by Marcus Bell`, services, areas (base first, `Based here`), Verified tooltip (hover, focus, tap, Esc), reviews 5 + `Show more reviews` 10 more until all shown, `New` / `No reviews yet` on p13; `/providers/unknown`, `/providers/p14`, `/providers/p11` → `This provider couldn't be found.`; 390px layout with sticky bottom bar.
   - **M07 AC4** (Request Service states, still from the mocked `requests` domain): Admin hidden; Marcus on p01 → `Edit your listing`; guest → login → back on `/providers/p01/request`; Olivia with an open request → `View your request`; paused p13 → disabled helper.
   - Suspension in SQL: `docker compose exec postgres psql -U fixit fixit -c "update \"User\" set status='suspended' where id=(select \"userId\" from \"ProviderProfile\" where id='p01')"` → p01 gone from Home featured and Discover; `/providers/p01` shows not-found. Set it back to `active`.
   - Loading/error states (M05 AC6, M06 AC7, M07 AC7): DevPanel "force error" only affects mocked endpoints, so check them with `pnpm dev:mock` (unchanged UI); with the real API, stop the API process and reload `/discover` → the section error with `Try again` shows while the page shell renders.
   - No horizontal scroll at 390 / 800 / 1440 on `/`, `/discover`, `/providers/p01`.
**Verify:** all automated items ✅; manual items listed for the human.
**Commit:** none (no file changes). If any automated item fails, fix it in a new commit `fix(api): … (M16-T23)` with a test that failed before the fix, or **STOP** with a blocker.

## Checkpoints
- After T8: "Human (optional): read `search.repo.ts` against ARCH §7.6 and decision 009 before services are wired."
- After T13: "Human: `pnpm db:reset && pnpm --filter @fixit/api dev`; `curl -s 'localhost:3000/api/providers?q=plumb&loc=dehiwala-mount-lavinia' | jq '.matchedCategoryId, .total, [.items[].businessName]'`; `curl -s localhost:3000/api/providers/featured | jq 'map(.businessName)'`; `curl -s -o /dev/null -w '%{http_code}\n' localhost:3000/api/providers/p14` → 404."
- After T21: "Human: `VITEST_MAX_WORKERS=1 pnpm --filter @fixit/api test:int` — all M16 int files green; note the AC7 timing line."
- After T22: "Human: `pnpm db:reset && pnpm dev`, open `/`, `/discover?q=plumb&loc=dehiwala-mount-lavinia` and `/providers/p01` at 1440 and 390; compare with the M05–M07 screenshots in `reference/screens/` and run the T23 manual list."

## Blockers
(executor writes here; leave empty)

## Nice-to-haves (not tasks)
- Cache `CatalogService.lookup()` per request or for a few seconds (search does 2 small catalog queries before the SQL).
- Fold the three Discover statements into one CTE with window functions once the page clamp can be expressed in SQL.
- Raise or skip the 300/min default throttle in the integration test env as the matrix grows (carried over from M15).
- A web Vitest that runs `fetchDiscover` against a recorded real-API response to catch contract drift early.
