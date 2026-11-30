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
