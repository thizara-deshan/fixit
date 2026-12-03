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
