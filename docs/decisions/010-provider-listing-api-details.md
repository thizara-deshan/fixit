# 010 — Provider listing API: uploads, blobs, derived fields, status codes
Date: 2026-12-01 · Status: accepted · Milestone: M17

## Context
ARCHITECTURE §3.3 lists the own-listing routes; §7.7/§7.6 ask for `startingPrice` and `searchText` to be maintained in the writing transaction; §7.8 and D12 describe private storage, magic-byte checks and `image-size`. The M11/M12 MSW handlers (which M17 must match) answer 200 for every route with a body, return 409 `CONFLICT` for `already_in_state` and `service_name_taken`, and reject over-long town/service lists through the contracts schemas. Milestone M17 AC1 says documents return 404 "to customers", but ARCH §3 says a user without the route's role gets 403.

## Decision
1. **Module:** `modules/providers` with three controllers (`/me/provider…`, `/me/provider/verification…`, `/files…`). Pause (M24) is not built.
2. **Status codes:** routes with a response body → 200 (POSTs too); `DELETE` → 204.
3. **Derived fields:** one `refreshDerived(tx, id)` recomputes `startingPrice`/`startingUnit` and `searchText` at the end of every transaction that writes the name, category or services (onboarding steps, publish, business, services). Drafts included.
4. **Locking:** every listing write is one transaction starting with `SELECT … FOR UPDATE` on the provider row.
5. **Uploads:** multer 5 MB → 413; content type by magic bytes → 415 with the SPEC type copy; photo < 400×400 → 400 `VALIDATION_FAILED` with `fieldErrors.file`; missing file → 400 `Choose a file.`. The detected type is stored. File checks run before state checks.
6. **Blobs:** keys `photos/{providerId}/{uuid}.{ext}` (`photoKey` = `{uuid}.{ext}`) and `documents/{providerId}/{uuid}.{ext}`. New blobs are written before the transaction and removed if it fails; old blobs are deleted after commit, document blobs only when no row references the key any more.
7. **Schema-enforced limits:** ≤ 9 other towns and 1–20 services in step 3 are 400 `VALIDATION_FAILED` with SPEC copy (the API never emits `towns_max`). `services_max`/`services_min` are 422 on the single-service routes; `service_name_taken` and `already_in_state` are 409 `CONFLICT`.
8. **Error order** per endpoint equals the M11/M12 mocks (listed in PLAN-M17 D-8).
9. **Documents:** owner and admins 200 (`Cache-Control: no-store`), another provider 404, users without the provider role 403, missing blob 404. Photos: public, long cache, only keys a provider currently holds.
10. **Registry:** `verification_document_delete.owner` = `resource_provider`.
11. **Matrix world:** drafts for the two customer personas, `mintPhoto`/`mintService`/`mintDocument`, multipart calls.
12. **Dashboard:** `pending` rows past `expiresAt` count as expired.
13. **BR-21:** only from `verified` (decision 006); attempt n+1 copies the latest approved documents; provider emailed after commit.
14. **Dev seed** writes placeholder blobs for seeded documents.

## Consequences
The real API and the MSW `providers` handlers give the same answers to the M11/M12 screens. A PNG renamed `.pdf` is accepted as an image; a text file renamed `.jpg` is refused whatever its name. Documents are never reachable without the owner's or an admin's token.
**Verify:** `git describe --tags --abbrev=0` → `m17-start`; `git branch --show-current` → `m17-provider-listing-api`.
**Commit:** `git add docs/decisions/010-provider-listing-api-details.md && git commit -m "docs: decision 010 provider listing API details (M17-T1)"`

---
