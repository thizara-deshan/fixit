# PLAN-M19 — Reviews API (post a review, rating recompute)
Milestone: `docs/milestones/M19-reviews-api.md` · Start tag: `m19-start` · Verify-all: `pnpm verify`
Mock domains at start → end: `reviews,admin` → `admin` (the `reviews` domain becomes real). The MSW `reviews` handler stays (web tests use it).

Conventions for the executor:
- T1 creates tag `m19-start` and branch `m19-reviews-api` from the current HEAD (`main`). One commit per task, using the message given, ending with the attribution lines from your session instructions.
- Run `pnpm format` before `pnpm verify` in every task. Code below may not be Prettier-exact.
- Run tests with `VITEST_MAX_WORKERS=1` (e.g. `VITEST_MAX_WORKERS=1 pnpm verify`); the laptop freezes otherwise.
- Code blocks are complete files unless the step says "add", "replace" or "edit". Tests import `describe/expect/it/beforeAll/afterAll` from `vitest` explicitly.
- Paths are relative to the repo root. `api/` means `apps/api/`, `web/` means `apps/web/`, `contracts/` means `packages/contracts/`.
- `pnpm verify` needs Docker running (Postgres via `pnpm db:test:up`). If Docker is not running or a port is taken, **STOP** and write a blocker.
- TypeScript rules for `apps/api` (same as M14–M18):
  - Interfaces/type aliases (`AuthUser`, `Tx`, `OwnReviewRow`, …) are imported with `import type` / `type` specifiers.
  - Classes used for Nest DI (`PrismaService`, `Clock`, `ReviewsService`) are imported as **values**.
  - zod schemas used in `@ZBody` / `respond()` / `.parse()` (`CreateReviewBody`, `Review`, `ErrorEnvelope`, `ProviderPublicProfile`, `DiscoverResult`, `ProviderDashboard`, `CustomerRequestView`, `PublicReviewPage`) are imported as values; the same name is usable as the type.
  - `@prisma/client` may only be imported in `infra/`, `modules/**/mappers*.ts`, `*.repo.ts`, `prisma/`, `test/` and `*.test.ts` (lint). The service uses the `Tx` type re-exported by `modules/requests/request.repo.ts`.
  - No `!` non-null assertions. Never call `new Date()` in `src/` (use `Clock`). `new Date(<value>)` that converts a stored value is fine.
- If `pnpm lint` flags plan code with `no-unsafe-*`, `no-unnecessary-type-assertion`, `no-unnecessary-condition`, `restrict-template-expressions` or `require-await`, apply the smallest fix the message names. Never add `eslint-disable`. If the fix needs more than 2 changed lines, **STOP** and write a blocker.
- Never set `PRISMA_USER_CONSENT_FOR_DANGEROUS_AI_ACTION`. **No schema change or migration**: `Review` (with `requestId @unique`), `ProviderProfile.ratingAvg` / `reviewCount` exist since M14. If you think one is needed, **STOP**.
- **No contracts change.** `CreateReviewBody`, `Review`, `reviewEligibility`, `ratingFrom`, `ENDPOINTS.reviews_create` exist (M09). If a contracts function seems wrong, **STOP** with a blocker; don't edit it.
- **No web code change.** S15/S16 already call `POST /me/requests/:ref/review` through `http()` with the contract schema, handle `already_reviewed` / `review_window_closed` / `review_not_eligible`, and invalidate `myRequests` + `catalog` queries (`web/src/features/requests/hooks.ts` `usePostReview`). Only `.env.example` changes (T12).

Planner's decisions the executor must follow (T1 records them as decision 012):
- **D-1 Module layout.** `api/src/modules/reviews/`: `rating.repo.ts` (`recomputeRating`, reused by M20 hide/restore), `mappers.ts` (`OWN_REVIEW_SELECT`, `toReview`, built on catalog's `REVIEW_SELECT` / `toPublicReview`), `reviews.service.ts`, `reviews.controller.ts`, `reviews.module.ts`.
- **D-2 Status code = the mock.** `POST /me/requests/:ref/review` returns **200** (`@HttpCode(200)`), like the MSW handler and every M18 POST (decision 011 §2). The milestone's "one 201" in the concurrency line is read as "one success"; the test asserts 200.
- **D-3 Order of checks = the mock.** Body validation (400, pipe) → role (`@Roles('user')`: admin 403, anon/suspended 401) → `lockRequest(tx, ref, { customerId: me })`: unknown, malformed, another customer's or the provider's own request → **404** → `reviewEligibility(request, existingReview, me, now)` → **422 `RULE_VIOLATION`** with `details.rule` ∈ `review_not_eligible | review_window_closed | already_reviewed`.
- **D-4 Transaction and lock order (ARCH §7.4, §7.7).** One `$transaction`: lock the request row (`FOR UPDATE`, by ref + customer) → re-read status/completedAt/existing review → eligibility → lock the provider row (`lockProvider`) → insert `Review` (`createdAt = clock.now()`) → `recomputeRating` (`ratingFrom()` over **visible** reviews, stored rounded to 1 dp, `reviewCount` = visible count). Lock order is always request → provider; M20 hide/restore locks the provider only, so no deadlock. The request lock serialises double posts, so the second post sees the first review and gets `already_reviewed`; `requestId @unique` is the backstop (P2002 → 409 `CONFLICT`).
- **D-5 Nothing else changes.** The request row (status, `updatedAt`) and `searchText` are untouched (milestone note; the mock doesn't touch them either). No email: SPEC §8.6 has no review event.
- **D-6 Response.** `Review` = `PublicReview` (`authorDisplayName` = `displayNameOf(fullName)`, e.g. `Olivia M.`) + `requestRef`, `serviceName` (the request's stored `serviceName`), `providerId` (profile id), `visibility`. Never the author's id or email. Loaded after commit and passed through `respond(Review, …)`.
- **D-7 Matrix.** The `reviews` domain rows run in `authz-matrix-requests.int.test.ts` (its own throttle budget, decision 011 §11) with the same privacy probe; the main matrix file skips `reviews` like `requests`. `world.mintRequest('completed')` gives the customer a fresh, unreviewed, completed request per call, so the owner row gets a 200.
- **D-8 Mixed mode ends.** After T12 the default `VITE_MOCK_DOMAINS` is `admin`; S16 posts to the real API.

## File map
| File | Create/Modify | Responsibility |
|---|---|---|
| `docs/decisions/012-reviews-api-details.md` | Create | records D-1…D-8 |
| `api/src/modules/reviews/rating.repo.ts`, `api/test/rating-repo.int.test.ts` | Create | `recomputeRating(tx, providerId)` (BR-27, ARCH §7.7) |
| `api/test/reviews.ts` | Create | int-test helpers: `seedReview`, `syncRating`, `reviewOf` |
| `api/src/modules/reviews/mappers.ts`, `api/src/modules/reviews/mappers.test.ts` | Create | `OWN_REVIEW_SELECT`, `toReview` |
| `api/src/modules/reviews/reviews.service.ts` | Create | `create(user, ref, body)` (D-3, D-4) |
| `api/src/modules/reviews/reviews.controller.ts` | Create | `POST /me/requests/:ref/review` |
| `api/src/modules/reviews/reviews.module.ts`, `api/src/app.module.ts` | Create/Modify | wiring |
| `api/test/world.ts`, `api/test/matrix-fixtures.ts`, `api/test/authz-matrix.int.test.ts`, `api/test/authz-matrix-requests.int.test.ts` | Modify | D-7, AC1 |
| `api/test/reviews.int.test.ts` | Create | post, validation (AC4), rules, ownership, privacy (AC5) |
| `api/test/reviews-concurrency.int.test.ts` | Create | double post → one 200 |
| `api/test/reviews-aggregates.int.test.ts` | Create | AC2/AC3/AC5 on the seeded world |
| `api/test/reviews-rank.int.test.ts` | Create | AC3 Top rated order |
| `.env.example` (+ untracked `web/.env.local`) | Modify | default mock domains `admin` (T12) |

## Tasks

### T1 — Start tag, branch, decision record 012
- [x] done
**Files:** `docs/decisions/012-reviews-api-details.md`
**Context:** CLAUDE.md "Changing an approved decision needs a record"; ARCH §3.5, §7.4, §7.7, §9.3; decision 011 §2, §11; milestone M19 scope ("one 201").
**Do:**
1. `git tag m19-start && git switch -c m19-reviews-api`
2. Create `docs/decisions/012-reviews-api-details.md`:
```md
# 012 — Reviews API: status code, checks, locking, matrix
Date: 2026-12-03 · Status: accepted · Milestone: M19

## Context
ARCHITECTURE §3.5 lists `POST /me/requests/:ref/review`; §7.4 and §7.7 require the rating recompute inside the posting transaction after locking the provider row. The MSW handler (which M19 must match) answers 200, checks ownership before eligibility (other owner → 404) and returns 422 `RULE_VIOLATION` with `details.rule` for BR-24/25. Milestone M19 says "concurrent double post → one 201". Decision 011 made every request POST answer 200 and split the requests rows into their own matrix file because of the 300/min throttle.

## Decision
1. **Module** `modules/reviews` (rating repo, mappers, service, controller, module). `recomputeRating(tx, providerId)` lives in `rating.repo.ts` so M20 hide/restore reuse it.
2. **Status code:** 200, like the mock and decision 011 §2. The milestone's "one 201" means "one success".
3. **Checks:** body 400 → role 403/401 → request of mine by ref (else 404) → `reviewEligibility` (422 `review_not_eligible` | `review_window_closed` | `already_reviewed`).
4. **Transaction:** lock request row → re-read → eligibility → lock provider row → insert review → recompute `ratingAvg` (1 dp, `ratingFrom` over visible reviews) and `reviewCount`. Lock order request → provider. `requestId @unique` is the backstop for a double post.
5. **Untouched:** the request row and `searchText`. No email (no SPEC §8.6 event).
6. **Response:** `Review` with `authorDisplayName` ("Olivia M."), never the author's id or email.
7. **Matrix:** `reviews` rows run in `authz-matrix-requests.int.test.ts` with the privacy probe.
8. **Mock domains:** default becomes `admin`.

## Consequences
The real API and the MSW `reviews` handler give the same answers to S15/S16. Discover, the profile and the S20 tile read the recomputed columns, so they change on the next fetch. Two simultaneous posts produce one review.
```
**Verify:** `git describe --tags --abbrev=0` → `m19-start`; `git branch --show-current` → `m19-reviews-api`.
**Commit:** `git add docs/decisions/012-reviews-api-details.md && git commit -m "docs: decision 012 reviews API details (M19-T1)"`

---

### T2 — Int-test helpers for reviews
- [x] done
**Files:** `api/test/reviews.ts`
**Context:** existing `api/test/requests.ts` (`createCustomer`, `seedRequest`, `hoursBefore`), `api/test/providers.ts` (`createListing`, `Persona`). `seedRequest(…, { status: 'completed', createdAt })` sets `completedAt = createdAt + 1.5 h`.
**Do:** create `api/test/reviews.ts`:
```ts
import type { PrismaClient, ReviewVisibility } from '@prisma/client';
import { ratingFrom } from '@fixit/contracts';
import { TEST_NOW } from './app';
import { hoursBefore, seedRequest } from './requests';

/** A completed request customer → provider with a review on it (visible unless said otherwise). Aggregates are NOT updated: call syncRating. */
export async function seedReview(
  prisma: PrismaClient,
  o: {
    customer: { id: string; mobile: string };
    provider: { providerId: string; userId: string };
    rating: number;
    visibility?: ReviewVisibility;
  },
): Promise<{ id: string; requestId: string }> {
  const r = await seedRequest(prisma, {
    customer: o.customer,
    provider: o.provider,
    status: 'completed',
    createdAt: hoursBefore(72),
  });
  const v = await prisma.review.create({
    data: {
      requestId: r.id,
      providerId: o.provider.providerId,
      authorId: o.customer.id,
      rating: o.rating,
      text: 'Seeded review text, long enough.',
      visibility: o.visibility ?? 'visible',
      createdAt: hoursBefore(48),
    },
    select: { id: true },
  });
  return { id: v.id, requestId: r.id };
}

/** Sets ratingAvg/reviewCount from the visible reviews, as the API does (used to set up a consistent "before"). */
export async function syncRating(prisma: PrismaClient, providerId: string): Promise<void> {
  const rows = await prisma.review.findMany({
    where: { providerId, visibility: 'visible' },
    select: { rating: true },
  });
  const agg = ratingFrom(rows.map((r) => r.rating));
  await prisma.providerProfile.update({
    where: { id: providerId },
    data: { ratingAvg: agg.rating, reviewCount: agg.count },
  });
}

/** The stored aggregates of a listing. */
export async function aggregatesOf(
  prisma: PrismaClient,
  providerId: string,
): Promise<{ ratingAvg: number | null; reviewCount: number }> {
  return prisma.providerProfile.findUniqueOrThrow({
    where: { id: providerId },
    select: { ratingAvg: true, reviewCount: true },
  });
}

/** A completed request `daysAgo` days after completion, not reviewed. */
export function completedDaysAgo(days: number): { status: 'completed'; createdAt: Date } {
  // seedRequest completes 1.5 h after createdAt
  return { status: 'completed', createdAt: new Date(TEST_NOW.getTime() - days * 86_400_000 - 90 * 60_000) };
}

export const REVIEW_BODY = { rating: 4, text: 'Fixed the leak quickly and tidied up.' };
```
**Verify:** `pnpm --filter @fixit/api typecheck` passes. `pnpm format && VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git add apps/api/test/reviews.ts && git commit -m "test(api): review int-test helpers (M19-T2)"`

---

### T3 — `recomputeRating` (BR-27, ARCH §7.7)
- [x] done
**Files:** `api/src/modules/reviews/rating.repo.ts`, `api/test/rating-repo.int.test.ts`
**Context:** PRODUCT BR-27, F-29; ARCH §7.7 ("recomputed (not incremented) with `ratingFrom()` over the visible reviews … rounded to 1 dp"); contracts `ratingFrom`; `Tx` from `modules/requests/request.repo.ts`.
**Do:**
1. Create `api/src/modules/reviews/rating.repo.ts`:
```ts
import { ratingFrom } from '@fixit/contracts';
import type { Tx } from '../requests/request.repo';

/**
 * BR-27 / ARCH §7.7: rating = average of VISIBLE reviews rounded to 1 dp (null = "New"), count = visible reviews.
 * Recomputed, never incremented. Call inside the writing transaction, after lockProvider (D-4). M20 hide/restore reuse it.
 */
export async function recomputeRating(
  tx: Tx,
  providerId: string,
): Promise<{ rating: number | null; count: number }> {
  const rows = await tx.review.findMany({
    where: { providerId, visibility: 'visible' },
    select: { rating: true },
  });
  const agg = ratingFrom(rows.map((r) => r.rating));
  await tx.providerProfile.update({
    where: { id: providerId },
    data: { ratingAvg: agg.rating, reviewCount: agg.count },
  });
  return agg;
}
```
**Test:** create `api/test/rating-repo.int.test.ts`:
```ts
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { recomputeRating } from '../src/modules/reviews/rating.repo';
import { createTestApp, type TestHarness } from './app';
import { resetDb } from './db';
import { createListing, seedProviderCatalog } from './providers';
import { createCustomer } from './requests';
import { aggregatesOf, seedReview } from './reviews';

let h: TestHarness;
beforeAll(async () => {
  h = await createTestApp();
  await resetDb(h.prisma);
  await seedProviderCatalog(h.prisma);
});
afterAll(async () => {
  await h.close();
});

const recompute = (providerId: string) => h.prisma.$transaction((tx) => recomputeRating(tx, providerId));

describe('recomputeRating (BR-27)', () => {
  it('no reviews → null rating ("New"), count 0', async () => {
    const l = await createListing(h.prisma);
    await h.prisma.providerProfile.update({ where: { id: l.providerId }, data: { ratingAvg: 4, reviewCount: 3 } });
    expect(await recompute(l.providerId)).toEqual({ rating: null, count: 0 });
    expect(await aggregatesOf(h.prisma, l.providerId)).toEqual({ ratingAvg: null, reviewCount: 0 });
  });

  it('averages visible reviews only, rounded to 1 dp (5,4,4,4 → 4.3; hidden 1 ignored)', async () => {
    const l = await createListing(h.prisma);
    for (const rating of [5, 4, 4, 4])
      await seedReview(h.prisma, { customer: await createCustomer(h.prisma), provider: l, rating });
    await seedReview(h.prisma, {
      customer: await createCustomer(h.prisma),
      provider: l,
      rating: 1,
      visibility: 'hidden',
    });
    expect(await recompute(l.providerId)).toEqual({ rating: 4.3, count: 4 });
    expect(await aggregatesOf(h.prisma, l.providerId)).toEqual({ ratingAvg: 4.3, reviewCount: 4 });
  });

  it("touches only that provider's row", async () => {
    const a = await createListing(h.prisma);
    const b = await createListing(h.prisma);
    await h.prisma.providerProfile.update({ where: { id: b.providerId }, data: { ratingAvg: 3.5, reviewCount: 2 } });
    await seedReview(h.prisma, { customer: await createCustomer(h.prisma), provider: a, rating: 2 });
    await recompute(a.providerId);
    expect(await aggregatesOf(h.prisma, b.providerId)).toEqual({ ratingAvg: 3.5, reviewCount: 2 });
  });
});
```
**Verify:** `VITEST_MAX_WORKERS=1 pnpm --filter @fixit/api test:int -- test/rating-repo.int.test.ts` → 3 passed. `pnpm format && VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git add -A && git commit -m "feat(api): recompute provider rating from visible reviews (M19-T3)"`

---

### T4 — Review mapper (`toReview`)
- [x] done
**Files:** `api/src/modules/reviews/mappers.ts`, `api/src/modules/reviews/mappers.test.ts`
**Context:** ARCH §2.5 `Review = PublicReview.extend({ requestRef, serviceName, providerId, visibility })`; existing `REVIEW_SELECT` / `toPublicReview` in `api/src/modules/catalog/mappers.ts` (author → display name only); D-6; PRODUCT §6.3 privacy.
**Do:** create `api/src/modules/reviews/mappers.ts`:
```ts
import type { Prisma } from '@prisma/client';
import type { Review } from '@fixit/contracts';
import { REVIEW_SELECT, toPublicReview } from '../catalog/mappers';

/** What POST …/review answers: the public review + the request it belongs to. No author id/email is selected (D-6). */
export const OWN_REVIEW_SELECT = {
  ...REVIEW_SELECT,
  providerId: true,
  visibility: true,
  request: { select: { ref: true, serviceName: true } },
} satisfies Prisma.ReviewSelect;
export type OwnReviewRow = Prisma.ReviewGetPayload<{ select: typeof OWN_REVIEW_SELECT }>;

export function toReview(r: OwnReviewRow): Review {
  return {
    ...toPublicReview(r),
    requestRef: r.request.ref,
    serviceName: r.request.serviceName,
    providerId: r.providerId,
    visibility: r.visibility,
  };
}
```
If `r.visibility` does not type-check as the contracts `ReviewVisibility` (it is the Prisma enum with the same values; `api/src/infra/prisma/enums.test.ts` asserts they match), **STOP** with a blocker.
**Test:** create `api/src/modules/reviews/mappers.test.ts`:
```ts
import { Review } from '@fixit/contracts';
import { describe, expect, it } from 'vitest';
import { toReview, type OwnReviewRow } from './mappers';

const row: OwnReviewRow = {
  id: 'v1',
  rating: 4,
  text: 'Fixed the leak quickly and tidied up.',
  createdAt: new Date('2026-11-22T04:30:00.000Z'),
  replyText: null,
  replyCreatedAt: null,
  replyUpdatedAt: null,
  author: { fullName: 'Olivia Martinez' },
  providerId: 'p01',
  visibility: 'visible',
  request: { ref: 'FX-2046', serviceName: 'Leak repair' },
};

describe('toReview (D-6)', () => {
  it('maps to the Review contract with "First L." and no author id or email', () => {
    const v = toReview(row);
    expect(Review.parse(v)).toEqual({
      id: 'v1',
      authorDisplayName: 'Olivia M.',
      rating: 4,
      text: 'Fixed the leak quickly and tidied up.',
      createdAt: '2026-11-22T04:30:00.000Z',
      reply: null,
      requestRef: 'FX-2046',
      serviceName: 'Leak repair',
      providerId: 'p01',
      visibility: 'visible',
    });
    expect(Object.keys(v)).not.toContain('authorId');
    expect(JSON.stringify(v)).not.toContain('Martinez');
  });
});
```
**Verify:** `VITEST_MAX_WORKERS=1 pnpm --filter @fixit/api test:unit -- src/modules/reviews/mappers.test.ts` → 1 passed. `pnpm format && VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git add -A && git commit -m "feat(api): review response mapper (M19-T4)"`

---

### T5 — `ReviewsService.create` (BR-24/25/26/27)
- [x] done
**Files:** `api/src/modules/reviews/reviews.service.ts`
**Context:** PRODUCT F-28, F-29, BR-24–BR-27; ARCH §3.5 row 1, §7.4 (transaction + locks), §7.7; D-3, D-4, D-5; MSW handler `web/src/mocks/handlers/reviews.ts` (same order of checks); reuse `lockRequest` + `Tx` (`modules/requests/request.repo.ts`), `lockProvider` (`modules/providers/provider.repo.ts`), `recomputeRating` (T3), `OWN_REVIEW_SELECT` / `toReview` (T4), `AppError.notFound` / `AppError.rule`.
**Do:** create `api/src/modules/reviews/reviews.service.ts`:
```ts
import { Injectable } from '@nestjs/common';
import { reviewEligibility, type CreateReviewBody, type Review } from '@fixit/contracts';
import type { AuthUser } from '../../common/auth/auth-user';
import { AppError } from '../../common/errors/app-error';
import { Clock } from '../../infra/clock/clock';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { lockProvider } from '../providers/provider.repo';
import { lockRequest } from '../requests/request.repo';
import { OWN_REVIEW_SELECT, toReview } from './mappers';
import { recomputeRating } from './rating.repo';

/** ARCH §3.5 POST /me/requests/:ref/review. "My" request comes from the token, never from the client (D3). */
@Injectable()
export class ReviewsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: Clock,
  ) {}

  /** A19 (D-3, D-4): lock request → eligibility → lock provider → insert → recompute, one transaction. */
  async create(user: AuthUser, ref: string, body: CreateReviewBody): Promise<Review> {
    const now = this.clock.now();
    const reviewId = await this.prisma.$transaction(async (tx) => {
      const requestId = await lockRequest(tx, ref, { customerId: user.id }); // other owner / unknown / malformed → null
      if (requestId === null) throw AppError.notFound('Request');
      const r = await tx.serviceRequest.findUniqueOrThrow({
        where: { id: requestId },
        select: {
          status: true,
          customerId: true,
          completedAt: true,
          providerId: true,
          review: { select: { id: true } },
        },
      });
      const check = reviewEligibility(
        { status: r.status, customerId: r.customerId, completedAt: r.completedAt?.toISOString() ?? null },
        r.review,
        user.id,
        now,
      );
      if (!check.ok) throw AppError.rule(check.rule); // BR-24 / BR-25
      await lockProvider(tx, r.providerId); // ARCH §7.7: aggregates are written under the provider lock
      const created = await tx.review.create({
        data: {
          requestId,
          providerId: r.providerId,
          authorId: user.id,
          rating: body.rating,
          text: body.text, // trimmed by CreateReviewBody (BR-26)
          createdAt: now,
        },
        select: { id: true },
      });
      await recomputeRating(tx, r.providerId); // F-29 / BR-27, same transaction
      return created.id;
    });
    return toReview(
      await this.prisma.review.findUniqueOrThrow({ where: { id: reviewId }, select: OWN_REVIEW_SELECT }),
    );
  }
}
```
**Verify:** `pnpm --filter @fixit/api typecheck` and `pnpm --filter @fixit/api lint` pass. (Behaviour is tested from T6 on, once the route exists.) `pnpm format && VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git add -A && git commit -m "feat(api): reviews service posts a review and recomputes the rating (M19-T5)"`

---

### T6 — Route `POST /me/requests/:ref/review` with its matrix rows (AC1)
- [x] done
**Files:** `api/src/modules/reviews/reviews.controller.ts`, `api/src/modules/reviews/reviews.module.ts`, `api/src/app.module.ts`, `api/test/world.ts`, `api/test/matrix-fixtures.ts`, `api/test/authz-matrix.int.test.ts`, `api/test/authz-matrix-requests.int.test.ts`
**Context:** ARCH §3.5 row 1 (Roles **U**, `CreateReviewBody` → `Review`); `ENDPOINTS.reviews_create` (`access: ['user']`, `owner: 'request_customer'`, path `/me/requests/:ref/review`); D-2 (200), D-7; pattern: `modules/requests/customer-requests.controller.ts`. The boot route audit refuses a route without `@Roles`/`@Public` or without an ENDPOINTS row, and the matrix guard test fails if a routed endpoint has no matrix fixture (or a fixture has no route) — so the route and its rows land in one commit. ARCH §9.3; milestone AC1 (provider-of-the-request and other customers → 404, admin → 403, anon → 401); `expectedFor` in `test/matrix.ts` (`request_customer` → only `customer` succeeds; `suspended` → 401).
**Do:**
1. Create `api/src/modules/reviews/reviews.controller.ts`:
```ts
import { Controller, HttpCode, Param, Post } from '@nestjs/common';
import { CreateReviewBody, Review } from '@fixit/contracts';
import type { AuthUser } from '../../common/auth/auth-user';
import { CurrentUser } from '../../common/decorators/current-user';
import { Roles } from '../../common/decorators/roles';
import { ZBody } from '../../common/decorators/zod';
import { respond } from '../../common/http/respond';
import { ReviewsService } from './reviews.service';

/** ARCH §3.5 row 1 (F-28, S16, A19). Admin → 403 (role), another customer / the provider → 404 (service). */
@Controller('me')
export class ReviewsController {
  constructor(private readonly reviews: ReviewsService) {}

  @Roles('user')
  @Post('requests/:ref/review')
  @HttpCode(200) // D-2: = the mock
  async create(
    @CurrentUser() user: AuthUser,
    @Param('ref') ref: string,
    @ZBody(CreateReviewBody) body: CreateReviewBody,
  ): Promise<Review> {
    return respond(Review, await this.reviews.create(user, ref, body));
  }
}
```
2. Create `api/src/modules/reviews/reviews.module.ts`:
```ts
import { Module } from '@nestjs/common';
import { ReviewsController } from './reviews.controller';
import { ReviewsService } from './reviews.service';

/** ARCH §3.5 (D-1). M27 adds the provider review list and replies here. */
@Module({
  controllers: [ReviewsController],
  providers: [ReviewsService],
})
export class ReviewsModule {}
```
3. Edit `api/src/app.module.ts`: add `import { ReviewsModule } from './modules/reviews/reviews.module';` after the `RequestsModule` import, and add `ReviewsModule,` to `imports` right after `RequestsModule,`.
4. In `api/test/world.ts`:
   - In `MatrixWorld`, replace the `mintRequest` doc + signature with:
```ts
  /** A fresh request customer → L1 per call (M18 transition rows; M19 review row). Pending ones expire 25 Nov 00:00 Colombo; completed ones were completed 21 Nov and are not reviewed. */
  mintRequest: (status: 'pending' | 'accepted' | 'completed', preferredDate?: string) => Promise<string>;
```
   - In the `mintRequest` implementation, replace the object passed as `data` fields `status,` and `expiresAt: …` and the `events.create` array so that a completed request is consistent. Concretely, edit the implementation to:
```ts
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
```
   Pending and accepted rows stay byte-for-byte what they were (same `preferredDate`, `createdAt`, `updatedAt`, events).
5. In `api/test/matrix-fixtures.ts`, add after the `requests_agreed_price` row:
```ts
  reviews_create: async (w) => ({
    params: { ref: await w.mintRequest('completed') },
    body: { rating: 4, text: 'Matrix review: quick and tidy work.' },
  }),
```
6. In `api/test/authz-matrix.int.test.ts`, replace
```ts
  if (ep.domain === 'requests') continue; // D-11: authz-matrix-requests.int.test.ts
```
   with
```ts
  if (ep.domain === 'requests' || ep.domain === 'reviews') continue; // M18 D-11 / M19 D-7: authz-matrix-requests.int.test.ts
```
7. In `api/test/authz-matrix-requests.int.test.ts`:
   - Replace the comment line `// D-11: the requests rows get their own app (and throttle budget). …` with `// M18 D-11 / M19 D-7: the requests and reviews rows get their own app (and throttle budget). Top-level await as in authz-matrix.int.test.ts.`
   - Replace the privacy-probe doc comment with `/** Privacy probe (ARCH §9.3, PRODUCT §6.3): no account email and no user id ever appears in a request or review response. */`
   - Replace
```ts
const endpoints = (Object.values(ENDPOINTS) as EndpointDef[]).filter((ep) => ep.domain === 'requests');

it('covers the 11 §3.4 endpoints', () => {
  expect(endpoints).toHaveLength(11);
});
```
   with
```ts
const endpoints = (Object.values(ENDPOINTS) as EndpointDef[]).filter(
  (ep) => ep.domain === 'requests' || ep.domain === 'reviews',
);

it('covers the 11 §3.4 endpoints and the §3.5 review post', () => {
  expect(endpoints.filter((ep) => ep.domain === 'requests')).toHaveLength(11);
  expect(endpoints.map((ep) => ep.id)).toContain('reviews_create');
});
```
**Verify:**
- `VITEST_MAX_WORKERS=1 pnpm --filter @fixit/api test:int -- test/authz-matrix.int.test.ts test/authz-matrix-requests.int.test.ts` → all pass, including the two guard tests; the output lists `POST /me/requests/:ref/review` with 7 personas passing (customer 200; otherCustomer 404; provider 404; otherProvider 404; admin 403; anon 401; suspended 401), and no privacy-probe failure. The M18 rows still pass (pending/accepted mints are unchanged).
- `pnpm format && VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git add -A && git commit -m "feat(api): POST /me/requests/:ref/review route and matrix rows (M19-T6)"`

---

### T7 — Integration: post, validation, privacy (AC4, AC5)
- [ ] done
**Files:** `api/test/reviews.int.test.ts`
**Context:** PRODUCT F-28, BR-26, BR-27; SPEC S16 messages (`Choose a star rating.`, `Write at least 10 characters.`, `Keep your review under 1,000 characters.`); milestone AC4, AC5; D-5, D-6. `createCustomer` defaults to `Olivia Martinez`.
**Do:** create `api/test/reviews.int.test.ts`:
```ts
import { CustomerRequestView, ErrorEnvelope, PublicReviewPage, Review } from '@fixit/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestApp, TEST_NOW, type TestHarness } from './app';
import { resetDb } from './db';
import { createListing, seedProviderCatalog } from './providers';
import { createCustomer, seedRequest } from './requests';
import { aggregatesOf, completedDaysAgo, REVIEW_BODY, seedReview, syncRating } from './reviews';

let h: TestHarness;
beforeAll(async () => {
  h = await createTestApp();
  await resetDb(h.prisma);
  await seedProviderCatalog(h.prisma);
});
afterAll(async () => {
  await h.close();
});

const post = (ref: string, auth: { Authorization: string }, body: unknown = REVIEW_BODY) =>
  request(h.server).post(`/api/me/requests/${ref}/review`).set(auth).send(body as object);

describe('POST /me/requests/:ref/review — success (F-28, F-29)', () => {
  it('200 Review, stored, aggregates recomputed from visible reviews in the same request', async () => {
    const l = await createListing(h.prisma);
    await seedReview(h.prisma, { customer: await createCustomer(h.prisma), provider: l, rating: 5 });
    await seedReview(h.prisma, {
      customer: await createCustomer(h.prisma),
      provider: l,
      rating: 1,
      visibility: 'hidden',
    });
    await syncRating(h.prisma, l.providerId); // before: 5.0 · 1
    const c = await createCustomer(h.prisma);
    const r = await seedRequest(h.prisma, { customer: c, provider: l, ...completedDaysAgo(2) });
    const before = await h.prisma.serviceRequest.findUniqueOrThrow({
      where: { id: r.id },
      select: { status: true, updatedAt: true },
    });

    const res = await post(r.ref, c.auth, { rating: 2, text: '  Arrived late but fixed it.  ' }).expect(200);
    const v = Review.parse(res.body);
    expect(v).toMatchObject({
      authorDisplayName: 'Olivia M.',
      rating: 2,
      text: 'Arrived late but fixed it.', // trimmed (BR-26)
      createdAt: TEST_NOW.toISOString(),
      reply: null,
      requestRef: r.ref,
      serviceName: 'Leak repair',
      providerId: l.providerId,
      visibility: 'visible',
    });
    expect(await aggregatesOf(h.prisma, l.providerId)).toEqual({ ratingAvg: 3.5, reviewCount: 2 }); // [5, 2]
    // D-5: the request row is untouched
    expect(
      await h.prisma.serviceRequest.findUniqueOrThrow({
        where: { id: r.id },
        select: { status: true, updatedAt: true },
      }),
    ).toEqual(before);
  });

  it('S15 shows "Your review" and the eligibility is gone afterwards', async () => {
    const l = await createListing(h.prisma);
    const c = await createCustomer(h.prisma);
    const r = await seedRequest(h.prisma, { customer: c, provider: l, ...completedDaysAgo(2) });
    const v = Review.parse((await post(r.ref, c.auth).expect(200)).body);
    const view = CustomerRequestView.parse(
      (await request(h.server).get(`/api/me/requests/${r.ref}`).set(c.auth).expect(200)).body,
    );
    expect(view.review?.eligible).toBe(false);
    expect(view.review?.own).toMatchObject({ id: v.id, rating: 4, text: REVIEW_BODY.text, visibility: 'visible' });
  });

  it('AC5: first on the public profile reviews, as "Olivia M.", with no author email or id (privacy probe)', async () => {
    const l = await createListing(h.prisma);
    await seedReview(h.prisma, { customer: await createCustomer(h.prisma), provider: l, rating: 5 });
    await syncRating(h.prisma, l.providerId);
    const c = await createCustomer(h.prisma);
    const r = await seedRequest(h.prisma, { customer: c, provider: l, ...completedDaysAgo(2) });
    const res = await post(r.ref, c.auth).expect(200);
    for (const secret of [c.email, c.id, 'Martinez']) expect(res.text).not.toContain(secret);
    const page = await request(h.server).get(`/api/providers/${l.providerId}/reviews`).expect(200);
    const first = PublicReviewPage.parse(page.body).items[0];
    expect(first).toMatchObject({ id: Review.parse(res.body).id, authorDisplayName: 'Olivia M.' });
    for (const secret of [c.email, c.id]) expect(page.text).not.toContain(secret);
  });
});

describe('validation (AC4, BR-26) → 400 with the SPEC copy, nothing stored', () => {
  it.each([
    [{ rating: 4, text: '123456789' }, 'text', 'Write at least 10 characters.'],
    [{ rating: 4, text: '   short   ' }, 'text', 'Write at least 10 characters.'],
    [{ rating: 4, text: 'x'.repeat(1001) }, 'text', 'Keep your review under 1,000 characters.'],
    [{ rating: 0, text: REVIEW_BODY.text }, 'rating', 'Choose a star rating.'],
    [{ rating: 6, text: REVIEW_BODY.text }, 'rating', 'Choose a star rating.'],
    [{ rating: 3.5, text: REVIEW_BODY.text }, 'rating', 'Choose a star rating.'],
    [{ text: REVIEW_BODY.text }, 'rating', 'Choose a star rating.'],
  ])('%j → %s: %s', async (body, field, message) => {
    const l = await createListing(h.prisma);
    const c = await createCustomer(h.prisma);
    const r = await seedRequest(h.prisma, { customer: c, provider: l, ...completedDaysAgo(2) });
    const res = await post(r.ref, c.auth, body).expect(400);
    const err = ErrorEnvelope.parse(res.body).error;
    expect(err.code).toBe('VALIDATION_FAILED');
    expect(err.fieldErrors?.[field]).toEqual([message]);
    expect(await h.prisma.review.count({ where: { requestId: r.id } })).toBe(0);
  });
});
```
**Verify:** `VITEST_MAX_WORKERS=1 pnpm --filter @fixit/api test:int -- test/reviews.int.test.ts` → 10 passed (3 + 7). If the `fieldErrors` shape differs from `Record<string, string[]>` (check `ErrorEnvelope` in contracts), **STOP**. `pnpm format && VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git add -A && git commit -m "test(api): review post, validation and privacy (M19-T7)"`

---

### T8 — Integration: eligibility rules and ownership (BR-24, BR-25)
- [ ] done
**Files:** `api/test/reviews.int.test.ts` (add a `describe`)
**Context:** PRODUCT BR-24 (own Completed request, within 30 days), BR-25 (one per request); decision 005; D-3 (404 before 422); milestone scope `review_not_eligible`, `review_window_closed`, `already_reviewed`, other customer → 404.
**Do:**
1. Add `authAs` to the existing `./providers` import of `api/test/reviews.int.test.ts` (`import { authAs, createListing, seedProviderCatalog } from './providers';`).
2. Append:
```ts
describe('rules (BR-24, BR-25) → 422, ownership → 404; aggregates unchanged', () => {
  const ruleOf = (res: { body: unknown }) => ErrorEnvelope.parse(res.body).error.details?.rule;

  it.each(['pending', 'accepted', 'declined', 'cancelled', 'expired'] as const)(
    '%s request → 422 review_not_eligible',
    async (status) => {
      const l = await createListing(h.prisma);
      const c = await createCustomer(h.prisma);
      const r = await seedRequest(h.prisma, { customer: c, provider: l, status });
      const res = await post(r.ref, c.auth).expect(422);
      expect(ruleOf(res)).toBe('review_not_eligible');
    },
  );

  it('completed 31 days ago → 422 review_window_closed; 29 days ago → 200', async () => {
    const l = await createListing(h.prisma);
    const c = await createCustomer(h.prisma);
    const old = await seedRequest(h.prisma, { customer: c, provider: l, ...completedDaysAgo(31) });
    expect(ruleOf(await post(old.ref, c.auth).expect(422))).toBe('review_window_closed');
    const recent = await seedRequest(h.prisma, { customer: c, provider: l, ...completedDaysAgo(29) });
    await post(recent.ref, c.auth).expect(200);
  });

  it('second post → 422 already_reviewed; one review; aggregates unchanged', async () => {
    const l = await createListing(h.prisma);
    const c = await createCustomer(h.prisma);
    const r = await seedRequest(h.prisma, { customer: c, provider: l, ...completedDaysAgo(2) });
    await post(r.ref, c.auth).expect(200);
    const after1 = await aggregatesOf(h.prisma, l.providerId);
    expect(ruleOf(await post(r.ref, c.auth, { rating: 1, text: 'Changed my mind about it.' }).expect(422))).toBe(
      'already_reviewed',
    );
    expect(await h.prisma.review.count({ where: { requestId: r.id } })).toBe(1);
    expect(await aggregatesOf(h.prisma, l.providerId)).toEqual(after1);
  });

  it("another customer's request → 404 NOT_FOUND", async () => {
    const l = await createListing(h.prisma);
    const owner = await createCustomer(h.prisma);
    const other = await createCustomer(h.prisma);
    const r = await seedRequest(h.prisma, { customer: owner, provider: l, ...completedDaysAgo(2) });
    const res = await post(r.ref, other.auth).expect(404);
    expect(ErrorEnvelope.parse(res.body).error.code).toBe('NOT_FOUND');
    expect(await h.prisma.review.count({ where: { requestId: r.id } })).toBe(0);
  });

  it("the request's provider (signed in as a user) → 404", async () => {
    const l = await createListing(h.prisma);
    const c = await createCustomer(h.prisma);
    const r = await seedRequest(h.prisma, { customer: c, provider: l, ...completedDaysAgo(2) });
    await post(r.ref, authAs(l.userId, ['customer', 'provider'])).expect(404);
  });

  it('unknown and malformed refs → 404', async () => {
    const c = await createCustomer(h.prisma);
    await post('FX-99999', c.auth).expect(404);
    await post('not-a-ref', c.auth).expect(404);
  });

  it('a 422 or 404 leaves the aggregates as they were', async () => {
    const l = await createListing(h.prisma);
    await seedReview(h.prisma, { customer: await createCustomer(h.prisma), provider: l, rating: 5 });
    await syncRating(h.prisma, l.providerId);
    const c = await createCustomer(h.prisma);
    const r = await seedRequest(h.prisma, { customer: c, provider: l, status: 'accepted' });
    await post(r.ref, c.auth).expect(422);
    expect(await aggregatesOf(h.prisma, l.providerId)).toEqual({ ratingAvg: 5, reviewCount: 1 });
  });
});
```
**Verify:** `VITEST_MAX_WORKERS=1 pnpm --filter @fixit/api test:int -- test/reviews.int.test.ts` → 21 passed (10 from T7 + 11 here). `pnpm format && VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git add -A && git commit -m "test(api): review eligibility rules and ownership (M19-T8)"`

---

### T9 — Integration: concurrent double post → one review
- [ ] done
**Files:** `api/test/reviews-concurrency.int.test.ts`
**Context:** milestone scope "concurrent double post → one 201" (= one 200, D-2); D-4 (request lock serialises; `requestId @unique` backstop); pattern: `test/requests-concurrency.int.test.ts`.
**Do:** create `api/test/reviews-concurrency.int.test.ts`:
```ts
import { ErrorEnvelope } from '@fixit/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestApp, type TestHarness } from './app';
import { resetDb } from './db';
import { createListing, seedProviderCatalog } from './providers';
import { createCustomer, seedRequest } from './requests';
import { aggregatesOf, completedDaysAgo } from './reviews';

let h: TestHarness;
beforeAll(async () => {
  h = await createTestApp();
  await resetDb(h.prisma);
  await seedProviderCatalog(h.prisma);
});
afterAll(async () => {
  await h.close();
});

describe('race (D-4)', () => {
  it('two simultaneous posts on one request → one 200 and one 422 already_reviewed; one review; count 1', async () => {
    const l = await createListing(h.prisma);
    const c = await createCustomer(h.prisma);
    const r = await seedRequest(h.prisma, { customer: c, provider: l, ...completedDaysAgo(2) });
    const send = (rating: number) =>
      request(h.server)
        .post(`/api/me/requests/${r.ref}/review`)
        .set(c.auth)
        .send({ rating, text: 'Simultaneous review text here.' });
    const [a, b] = await Promise.all([send(5), send(1)]);
    expect([a.status, b.status].sort()).toEqual([200, 422]);
    const loser = a.status === 422 ? a : b;
    expect(ErrorEnvelope.parse(loser.body).error.details?.rule).toBe('already_reviewed');
    expect(await h.prisma.review.count({ where: { requestId: r.id } })).toBe(1);
    const winner = a.status === 200 ? 5 : 1;
    expect(await aggregatesOf(h.prisma, l.providerId)).toEqual({ ratingAvg: winner, reviewCount: 1 });
  });

  it('posts on two requests of the same provider at once → both counted', async () => {
    const l = await createListing(h.prisma);
    const c1 = await createCustomer(h.prisma);
    const c2 = await createCustomer(h.prisma);
    const r1 = await seedRequest(h.prisma, { customer: c1, provider: l, ...completedDaysAgo(2) });
    const r2 = await seedRequest(h.prisma, { customer: c2, provider: l, ...completedDaysAgo(2) });
    const [a, b] = await Promise.all([
      request(h.server).post(`/api/me/requests/${r1.ref}/review`).set(c1.auth).send({ rating: 5, text: 'Great work, thanks a lot.' }),
      request(h.server).post(`/api/me/requests/${r2.ref}/review`).set(c2.auth).send({ rating: 2, text: 'Not great, came late.' }),
    ]);
    expect([a.status, b.status]).toEqual([200, 200]);
    expect(await aggregatesOf(h.prisma, l.providerId)).toEqual({ ratingAvg: 3.5, reviewCount: 2 }); // provider lock: no lost update
  });
});
```
**Verify:** run `VITEST_MAX_WORKERS=1 pnpm --filter @fixit/api test:int -- test/reviews-concurrency.int.test.ts` **3 times**; 2 passed each time. A flaky failure (e.g. 409 `CONFLICT` instead of 422, or a reviewCount of 1 in the second test) means the locks are wrong: **STOP** with a blocker quoting the output. `pnpm format && VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git add -A && git commit -m "test(api): concurrent review posts make one review (M19-T9)"`

---

### T10 — Integration: seeded world — profile, Discover, S20 tile, S15/S16 states (AC2, AC3, AC5)
- [ ] done
**Files:** `api/test/reviews-aggregates.int.test.ts`
**Context:** milestone AC2 (Olivia reviews the seeded completed request; 30+-day request window closed), AC3 (`GET /providers/p01`, Discover, S20 Average rating), AC5; fixtures: `FX-2046` (Olivia → p01, completed 48 h before `now`, not reviewed), `FX-2029` (Olivia → p09, completed 35 days before `now`); p01 owner `u-marcus`; seeding as in `test/profile-reviews.int.test.ts` (`seedWorld(h.prisma, TEST_NOW)`, 120 s timeout).
**Do:** create `api/test/reviews-aggregates.int.test.ts`:
```ts
import {
  DiscoverResult,
  ErrorEnvelope,
  ProviderDashboard,
  ProviderPublicProfile,
  PublicReviewPage,
  ratingFrom,
  Review,
} from '@fixit/contracts';
import { buildWorld } from '@fixit/fixtures';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { seedWorld } from '../prisma/seed-world';
import { createTestApp, TEST_NOW, type TestHarness } from './app';
import { authAs } from './providers';

let h: TestHarness;
const world = buildWorld(TEST_NOW);
const olivia = authAs('u-olivia');
const marcus = authAs('u-marcus', ['customer', 'provider']);
beforeAll(async () => {
  h = await createTestApp();
  await seedWorld(h.prisma, TEST_NOW);
}, 120_000);
afterAll(async () => {
  await h.close();
});

const visibleP01 = world.reviews
  .filter((v) => v.providerId === 'p01' && v.visibility === 'visible')
  .map((v) => v.rating);
const expected = ratingFrom([...visibleP01, 1]);

describe('Olivia posts 1 star on FX-2046 (p01) — AC2, AC3, AC5', () => {
  let posted: Review;

  it('200; the review is hers as "Olivia M."', async () => {
    const res = await request(h.server)
      .post('/api/me/requests/FX-2046/review')
      .set(olivia)
      .send({ rating: 1, text: 'Did not fix the leak properly.' })
      .expect(200);
    posted = Review.parse(res.body);
    expect(posted).toMatchObject({ authorDisplayName: 'Olivia M.', providerId: 'p01', requestRef: 'FX-2046' });
    expect(res.text).not.toContain('olivia@fixit.test');
    expect(res.text).not.toContain('u-olivia');
  });

  it('GET /providers/p01 shows the recomputed rating (1 dp) and count', async () => {
    const p = ProviderPublicProfile.parse((await request(h.server).get('/api/providers/p01').expect(200)).body);
    expect(p.ratingSummary).toEqual({ rating: expected.rating, reviewCount: expected.count });
    expect(p.ratingSummary.reviewCount).toBe(visibleP01.length + 1);
  });

  it('Discover card shows the same figures; Top rated is ordered by the stored rating', async () => {
    const byName = DiscoverResult.parse(
      (await request(h.server).get('/api/providers').query({ q: 'Bell & Sons' }).expect(200)).body,
    );
    expect(byName.items.find((c) => c.id === 'p01')).toMatchObject({
      rating: expected.rating,
      reviewCount: expected.count,
    });
    const top = DiscoverResult.parse(
      (await request(h.server).get('/api/providers').query({ cat: 'plumbing', sort: 'rating' }).expect(200)).body,
    );
    const ratings = top.items.map((c) => c.rating ?? -1); // "New" sorts last
    expect(ratings).toEqual([...ratings].sort((a, b) => b - a));
  });

  it("S20: Marcus's Average rating tile shows the new figures", async () => {
    const dash = ProviderDashboard.parse(
      (await request(h.server).get('/api/me/provider/dashboard').set(marcus).expect(200)).body,
    );
    expect(dash.stats).toMatchObject({ rating: expected.rating, reviewCount: expected.count });
  });

  it('S3: the new review is first on page 1', async () => {
    const page = PublicReviewPage.parse(
      (await request(h.server).get('/api/providers/p01/reviews').expect(200)).body,
    );
    expect(page.items[0]).toMatchObject({ id: posted.id, authorDisplayName: 'Olivia M.', rating: 1 });
  });

  it('reposting FX-2046 → 422 already_reviewed (S16 then redirects to S15)', async () => {
    const res = await request(h.server)
      .post('/api/me/requests/FX-2046/review')
      .set(olivia)
      .send({ rating: 5, text: 'Trying to post twice here.' })
      .expect(422);
    expect(ErrorEnvelope.parse(res.body).error.details?.rule).toBe('already_reviewed');
  });

  it('FX-2029 (completed 35 days ago) → 422 review_window_closed', async () => {
    const res = await request(h.server)
      .post('/api/me/requests/FX-2029/review')
      .set(olivia)
      .send({ rating: 5, text: 'Late review for an old job.' })
      .expect(422);
    expect(ErrorEnvelope.parse(res.body).error.details?.rule).toBe('review_window_closed');
  });
});
```
If the first test returns 422 `already_reviewed` (FX-2046 already reviewed in the fixtures) or the `ProviderDashboard` stats field names differ from `rating` / `reviewCount`, **STOP** with a blocker. If the `q: 'Bell & Sons'` search does not return p01, **STOP** with a blocker. The Top rated order is checked explicitly in T11.
**Verify:** `VITEST_MAX_WORKERS=1 pnpm --filter @fixit/api test:int -- test/reviews-aggregates.int.test.ts` → 7 passed. `pnpm format && VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git add -A && git commit -m "test(api): review recompute reaches profile, Discover and dashboard (M19-T10)"`

---

### T11 — Integration: Top rated order changes after a review (AC3)
- [ ] done
**Files:** `api/test/reviews-rank.int.test.ts`
**Context:** milestone AC3 "sorting Top rated reflects it"; ARCH §7.6 order (`ratingAvg DESC NULLS LAST, reviewCount DESC, businessName`); BR-06.
**Do:** create `api/test/reviews-rank.int.test.ts`:
```ts
import { DiscoverResult } from '@fixit/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestApp, type TestHarness } from './app';
import { resetDb } from './db';
import { createListing, seedProviderCatalog } from './providers';
import { createCustomer, seedRequest } from './requests';
import { completedDaysAgo, seedReview, syncRating } from './reviews';

let h: TestHarness;
beforeAll(async () => {
  h = await createTestApp();
  await resetDb(h.prisma);
  await seedProviderCatalog(h.prisma);
});
afterAll(async () => {
  await h.close();
});

const topRated = async (): Promise<string[]> =>
  DiscoverResult.parse(
    (await request(h.server).get('/api/providers').query({ q: 'zephyr', sort: 'rating' }).expect(200)).body,
  ).items.map((c) => c.businessName);

describe('Top rated reflects a new review (AC3)', () => {
  it('A (5.0 · 1) above B (4.0 · 1); a 1-star on A → A 3.0 drops below B', async () => {
    const a = await createListing(h.prisma, { businessName: 'Zephyr Alpha Plumbing' });
    const b = await createListing(h.prisma, { businessName: 'Zephyr Beta Plumbing' });
    await seedReview(h.prisma, { customer: await createCustomer(h.prisma), provider: a, rating: 5 });
    await seedReview(h.prisma, { customer: await createCustomer(h.prisma), provider: b, rating: 4 });
    await syncRating(h.prisma, a.providerId);
    await syncRating(h.prisma, b.providerId);
    expect(await topRated()).toEqual(['Zephyr Alpha Plumbing', 'Zephyr Beta Plumbing']);

    const c = await createCustomer(h.prisma);
    const r = await seedRequest(h.prisma, { customer: c, provider: a, ...completedDaysAgo(2) });
    await request(h.server)
      .post(`/api/me/requests/${r.ref}/review`)
      .set(c.auth)
      .send({ rating: 1, text: 'Did not turn up on time.' })
      .expect(200);
    expect(await topRated()).toEqual(['Zephyr Beta Plumbing', 'Zephyr Alpha Plumbing']);
  });
});
```
If `createListing` has no `businessName` option or the search doesn't match `zephyr` (searchText is built from the business name), **STOP** with a blocker.
**Verify:** `VITEST_MAX_WORKERS=1 pnpm --filter @fixit/api test:int -- test/reviews-rank.int.test.ts` → 1 passed. `pnpm format && VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git add -A && git commit -m "test(api): Top rated order follows the recomputed rating (M19-T11)"`

---

### T12 — Web: `reviews` leaves the default mock domains
- [ ] done
**Files:** `.env.example` (and your untracked `apps/web/.env.local`)
**Context:** milestone header (`admin`); `docs/milestones/M00-index.md` "Mock domains over time" (M19 → `admin`); ARCH §4.4; D-8. The MSW `reviews` handler stays registered for web tests.
**Do:**
1. In `.env.example`, replace these two lines:
```
# Phase C: each backend milestone removes its domain (docs/milestones/M00-index.md). After M18: auth, catalog, providers and requests are real.
VITE_MOCK_DOMAINS=reviews,admin
```
   with:
```
# Phase C: each backend milestone removes its domain (docs/milestones/M00-index.md). After M19: auth, catalog, providers, requests and reviews are real.
VITE_MOCK_DOMAINS=admin
```
   If the comment line differs, change only the `VITE_MOCK_DOMAINS=` line and update the "After M1x" sentence in place.
2. In `apps/web/.env.local` (untracked, do not commit), set `VITE_MOCK_DOMAINS=admin`.
**Verify:** `grep -n VITE_MOCK_DOMAINS .env.example apps/web/.env.local` → both `admin`. `git status --short` shows only `.env.example`. `pnpm format && VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git commit -am "chore(web): reviews domain is real by default (M19-T12)"`

---

### T13 — M19 acceptance checks
- [ ] done
**Files:** this plan (tick boxes only); results go in your final report (a human records the manual ones in the M19 review)
**Context:** `docs/milestones/M19-reviews-api.md` acceptance criteria; M09 AC7–AC8; decision 012.
**Do:** run every check; mark each ✅/❌ with the evidence in your report.
1. **AC1:** `VITEST_MAX_WORKERS=1 pnpm --filter @fixit/api test:int -- test/authz-matrix-requests.int.test.ts test/authz-matrix.int.test.ts` → the `POST /me/requests/:ref/review` block passes for all 7 personas (customer 200, otherCustomer 404, provider 404, otherProvider 404, admin 403, anon 401, suspended 401) with no privacy-probe failure; `reviews.int.test.ts` "the request's provider … → 404" passes.
2. **AC2 (API part):** `reviews-aggregates.int.test.ts` "200; the review is hers …", "reposting FX-2046 → 422 already_reviewed", "FX-2029 … review_window_closed" pass.
3. **AC3:** `reviews-aggregates.int.test.ts` (profile, Discover, S20) and `reviews-rank.int.test.ts` pass; `rating-repo.int.test.ts` passes (1 dp, visible only).
4. **AC4:** `reviews.int.test.ts` validation block passes (`123456789` → `Write at least 10 characters.`; rating 0 → `Choose a star rating.`).
5. **AC5:** `reviews.int.test.ts` "AC5: first on the public profile …" and `reviews-aggregates.int.test.ts` "S3: the new review is first …" pass; `mappers.test.ts` passes.
6. **Scope rules:** `reviews.int.test.ts` rules block (`review_not_eligible` × 5 statuses, `review_window_closed`, `already_reviewed`, other customer 404) and `reviews-concurrency.int.test.ts` (3 runs in a row) pass.
7. `pnpm format && VITEST_MAX_WORKERS=1 pnpm verify` green; `git log --oneline m19-start..` shows one commit per task T1–T12.
8. **Manual checks for the human** (write them in the report as "needs human", with these exact steps):
   - `pnpm db:reset && pnpm dev` with `apps/web/.env.local` from T12. In DevTools → Network, `POST /api/me/requests/FX-2046/review` must **not** be served by the service worker (no "(ServiceWorker)" in the Size column).
   - **AC2 at 1440px:** as Olivia (dev panel), `/requests` → the FX-2046 row shows `Leave a review` → `/requests/FX-2046/review`. Submit empty → `Choose a star rating.` and `Write at least 10 characters.` Choose 1 star, type `Did not fix the leak properly.` → `Post review` → lands on `/requests/FX-2046` with toast `Thanks — your review is live.` and the block `Your review` with 1 star. Open `/requests/FX-2046/review` again → redirected to `/requests/FX-2046`. Open `/requests/FX-2029` → `The review window for this job has closed.`
   - **AC2 at 390px:** repeat with `pnpm db:reset` first: star targets ≥ 44×44, sticky `Post review` bar at the bottom, no horizontal scroll on `/requests/FX-2046/review` and `/requests/FX-2046`.
   - **AC3:** before posting, note p01's rating/count on `/providers/p01` and on `/discover?cat=plumbing`; after posting the 1-star, both show the new values (count +1, rating = 1 dp) without a manual reload of cached data (navigate there). Switch to Marcus → `/dashboard` → the Average rating tile shows the same figures. `/discover?cat=plumbing&sort=rating` keeps descending ratings.
   - **AC5:** `/providers/p01` → the reviews list shows the new review first, author `Olivia M.`; in DevTools the POST response has no `olivia@fixit.test` and no `u-olivia`.
**Verify:** all automated items ✅; manual items listed for the human.
**Commit:** none (no file changes besides ticked boxes; tick them in each task's commit). If any automated item fails, fix it in a new commit `fix(api): … (M19-T13)` with a test that failed before the fix, or **STOP** with a blocker.

## Checkpoints
- After T5: "Human (optional): read `reviews.service.ts` and `rating.repo.ts` against ARCH §7.4/§7.7 and decision 012 (lock order request → provider) before the route is wired."
- After T6: "Human: `VITEST_MAX_WORKERS=1 pnpm --filter @fixit/api test:int -- test/authz-matrix-requests.int.test.ts` — read the 7 `POST /me/requests/:ref/review` rows."
- After T12: "Human: `pnpm db:reset && pnpm dev`, run the T13 manual list at 1440 and 390; compare S15/S16 with the M09 screenshots in `reference/screens/`."

## Blockers
(executor writes here; leave empty)

## Nice-to-haves (not tasks)
- Return 201 for the review POST (and other creates) in both mock and API, if the team wants REST-strict codes; today both say 200.
- A DB `CHECK (rating BETWEEN 1 AND 5)` on `Review` as a second line behind the schema.
- Notify the provider by email when a review is posted (not in SPEC §8.6).
- Raise the default throttle in the test env instead of growing the split matrix file (M20 adds ~15 admin rows).
