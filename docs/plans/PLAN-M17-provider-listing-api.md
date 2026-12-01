# PLAN-M17 — Provider listing API
Milestone: `docs/milestones/M17-provider-listing-api.md` · Start tag: `m17-start` · Verify-all: `pnpm verify`
Mock domains at start → end: `providers,requests,reviews,admin` → `requests,reviews,admin` (the `providers` domain becomes real). The MSW `providers` handlers stay (web tests use them).

Conventions for the executor:
- T1 creates tag `m17-start` and branch `m17-provider-listing-api` from the current HEAD (`main`). One commit per task, using the message given, ending with the attribution lines from your session instructions.
- Run `pnpm format` before `pnpm verify` in every task. Code below may not be Prettier-exact.
- Run tests with `VITEST_MAX_WORKERS=1` (e.g. `VITEST_MAX_WORKERS=1 pnpm verify`); the laptop freezes otherwise.
- Code blocks are complete files unless the step says "add", "replace" or "edit". Tests import `describe/expect/it/beforeAll/afterAll` from `vitest` explicitly.
- Paths are relative to the repo root. `api/` means `apps/api/`, `web/` means `apps/web/`, `contracts/` means `packages/contracts/`.
- `pnpm verify` needs Docker running (Postgres via `pnpm db:test:up`). If Docker is not running or a port is taken, **STOP** and write a blocker.
- TypeScript rules for `apps/api` (same as M14–M16):
  - Interfaces/type aliases (`AuthUser`, `CheckedUpload`, `OwnRow`, `UploadedPart`, …) are imported with `import type` / `type` specifiers.
  - Classes used for Nest DI (`PrismaService`, `Clock`, `StorageService`, `NotificationsService`, every `*Service` below) are imported as **values**.
  - zod schemas used in `@ZBody` / `respond()` / `.parse()` (`OwnProvider`, `ServiceBody`, `AreasBody`, `UpdateBusinessBody`, `UpdateBusinessResult`, `PhotoResult`, `ProviderDashboard`, `VerificationState`, `DocumentMeta`, `DocumentUploadFields`, `Service`, `Id`) are imported as values; the same name is usable as the type where the contracts file exports a type of that name.
  - `@prisma/client` may only be imported in `infra/`, `modules/**/mappers*.ts`, `*.repo.ts`, `prisma/`, `test/` and `*.test.ts` (lint). Services call `this.prisma.x` / `tx.x` with plain object literals and pass `tx` to `*.repo.ts` functions.
  - No `!` non-null assertions. Where the plan casts with `as`, the comment above it says why it is safe; keep that comment.
- If `pnpm lint` flags plan code with `no-unsafe-*`, `no-unnecessary-type-assertion`, `no-unnecessary-condition`, `restrict-template-expressions` or `require-await`, apply the smallest fix the message names. Never add `eslint-disable`. If the fix needs more than 2 changed lines, **STOP** and write a blocker.
- If a library API differs from what the code assumes (NestJS 11 `FileInterceptor` / `UploadedFile` / `StreamableFile`, Express 5, Prisma 6, supertest 7 `.attach/.field`, zod 4, `file-type` 21 `fileTypeFromBuffer`, `image-size` 2 `imageSize`), **STOP** and write a blocker.
- Never set `PRISMA_USER_CONSENT_FOR_DANGEROUS_AI_ACTION`. **No schema change or migration** in this milestone: every column of ARCH §8.1 that M17 writes exists since M14. If you think one is needed, **STOP**.
- Web changes are limited to T39 (`upload-errors.ts`) and T40 (env default). The M11/M12 screens already call the §3.3 endpoints through `http()` with the contract schemas.

Planner's decisions the executor must follow (T1 records them as decision 010):
- **D-1 Module layout.** `api/src/modules/providers/`: `provider.repo.ts` (lock, derived fields, areas, services, category check), `verification.repo.ts` (attempts, BR-21 requeue), `mappers.ts`, `blobs.service.ts`, `own-provider.service.ts`, `onboarding.service.ts`, `services.service.ts`, `listing.service.ts` (business + areas), `photo.service.ts`, `dashboard.service.ts`, `verification.service.ts`, three controllers (`own-provider.controller.ts` → `/me/provider…`, `verification.controller.ts` → `/me/provider/verification…`, `files.controller.ts` → `/files…`) and `providers.module.ts`. Upload checks live in `api/src/common/pipes/upload.pipe.ts`. `PUT /me/provider/pause` is **not** built (M24).
- **D-2 Status codes = the mocks.** Every route with a response body returns **200** (POSTs use `@HttpCode(200)`; the MSW handlers answer 200). Routes without a response body (`DELETE …`) return **204**.
- **D-3 Derived fields.** `refreshDerived(tx, providerId)` recomputes `startingPrice`/`startingUnit` (`computeStartingPrice`) and `searchText` (`providerSearchText`) from the rows as they are inside the transaction. It runs at the end of **every** transaction that writes the business name, category or services: onboarding steps 1–4, publish, business PATCH, service POST/PATCH/DELETE. Drafts get it too (they are never listed, BR-01), so `OwnProvider.startingPrice` is set from step 3 on (the mock sets it only at publish; nothing in the web reads it before publish).
- **D-4 Row lock.** Every listing write runs in one `prisma.$transaction(async (tx) => …)` that starts with `lockProvider(tx, id)` (`SELECT … FOR UPDATE`, ARCH §7.4), so `services_max`/`services_min`, unique names and submission attempts can't race.
- **D-5 Upload checks.** `FileInterceptor('file', { limits: { fileSize: 5 MB, files: 1 } })` → multer over-size → **413** `PAYLOAD_TOO_LARGE`. Then `UploadPipe(kind)`: no file → 400 `VALIDATION_FAILED` `fieldErrors.file = ['Choose a file.']`; type by **content** (`file-type` magic bytes; client MIME and extension ignored) not in `UPLOAD_LIMITS[kind].mimeTypes` → **415** `UNSUPPORTED_MEDIA` with `UPLOAD_COPY[kind].type`; photo smaller than 400×400 (`image-size`) → **400** `VALIDATION_FAILED` `fieldErrors.file = ['Image must be at least 400 × 400 pixels.']`. The stored `mimeType` is the detected one (a PNG named `.pdf` is stored as `image/png`); `fileName` is the uploaded name (path and control characters removed, ≤ 120 chars). The web maps a 400 with `fieldErrors.file` to that message (T39). Because multer and the pipe run before the handler, file problems are reported before 404/422 state problems (the mock checks state first; only the order for a doubly-bad call differs).
- **D-6 Storage keys and blob lifecycle (ARCH §7.8).** Photos: storage key `photos/{providerId}/{uuid}.{ext}`; `ProviderProfile.photoKey` stores only `{uuid}.{ext}` (one URL segment, `/api/files/photos/{photoKey}`). Documents: `documents/{providerId}/{uuid}.{ext}` in `VerificationDocument.storageKey`. A new blob is written **before** its DB transaction and deleted again if the transaction throws. A replaced/removed photo blob is deleted **after** commit. A replaced/removed document blob is deleted after commit **only when no `VerificationDocument` row still references its `storageKey`** (BR-21 copies share keys, ARCH §8.1). Blob deletion never fails a request.
- **D-7 Limits that are schema errors.** `AreasBody` (≤ 9 other towns) and `OnboardingStep3Body` (1–20 services, unique names) reject before the service runs: **400** `VALIDATION_FAILED` with the SPEC copy in `fieldErrors` (`otherTownIds: ['You can add up to 9 other towns.']`, `services: ['Add at least one service.' | 'You can list up to 20 services.']`). So the API never emits `RuleCode` `towns_max`; the integration test asserts the 400. `POST /me/provider/services` at 20 → **422** `services_max`; `DELETE` of the last service → **422** `services_min`; duplicate name (case-insensitive, `nameKey`) → **409** `CONFLICT` `details.rule = service_name_taken` (= the M12 mock).
- **D-8 Error order per endpoint = the M11/M12 mocks.** Onboarding save: bad `:step` 404 → bad body 400 → unconfirmed 422 `email_unconfirmed` → published 409 `CONFLICT` `already_in_state` → no draft and step ≠ 1 / step ahead of the draft 422 `onboarding_incomplete` → inactive category/town 400. Publish: no draft 404 → published 409 `already_in_state` → unconfirmed 422 `email_unconfirmed` → steps 1–4 incomplete 422 `onboarding_incomplete` → no mobile 422 `mobile_missing`. Documents: not editable 422 `verification_not_editable`; submit without NIC front+back 422 `documents_missing`; deleting a doc that isn't my staged doc 404 (before the editable check).
- **D-9 `GET /files/documents/:id`.** Owner provider → 200; any admin → 200; another provider → **404**; a signed-in user without the provider role (customer, draft owner) → **403** from `RolesGuard` (ARCH §3 "role not in access → 403"; milestone AC1's "404 to customers" is read as "never 200"); unknown id or missing blob → 404. Headers: `Cache-Control: no-store`, `Content-Type` = stored type, `Content-Disposition: inline; filename*=UTF-8''…`. `GET /files/photos/:key` is public with `Cache-Control: public, max-age=31536000, immutable`; it serves only a key that some provider currently has (drafts included, so S19 step 5 shows the upload).
- **D-10 Registry fix.** `ENDPOINTS.verification_document_delete.owner` becomes `'resource_provider'` (ARCH §3.3 "staged doc of mine", like services), so the matrix expects 404 for the other provider. The mocks don't read `owner`.
- **D-11 Matrix world.** `createMatrixWorld(prisma, storage)` adds: drafts `m-d1` (customer) and `m-d2` (otherCustomer) at step 2, so `U`-access `self` routes return 2xx/rule codes instead of 404 "never started"; `mintPhoto()` (new photo key + blob on L2); `mintService()` (new service on L1) and `mintDocument()` (new staged `trade_certificate` on L1 with its blob) for rows that consume a resource. `MatrixCall` gains `fields` and `upload` for multipart rows.
- **D-12 Dashboard counts.** `dashboardStats()` from contracts over the provider's request rows, where a `pending` row with `expiresAt <= now` counts as `expired` (the mock expires due rows first; the API expiry job arrives in M18).
- **D-13 BR-21 requeue.** Only from `verified` (decision 006, `reverificationFor`). Attempt n+1, `trigger = business_name | category`, `status = pending_review`, copies of the latest **approved** submission's document rows (same `storageKey`); provider → `pending_review`, `verifiedAt = null`, `reverificationReason` set. After commit: `NotificationsService.badgeRemoved` (subject `We're checking your documents again`).
- **D-14 Dev seed blobs.** `pnpm db:seed` also writes a placeholder PNG for every seeded document `storageKey` into the local storage dir, so S26/S32 previews and `/api/files/documents/:id` work on seeded data.

## File map
| File | Create/Modify | Responsibility |
|---|---|---|
| `docs/decisions/010-provider-listing-api-details.md` | Create | records D-1…D-14 |
| `contracts/src/endpoints.ts`, `contracts/src/endpoints.test.ts` | Modify | D-10 owner rule |
| `api/package.json` | Modify | `file-type`, `image-size` |
| `api/src/infra/storage/png.ts` (+ `png.test.ts`) | Create | `solidPng(w, h)` valid PNG bytes (tests, seed placeholders) |
| `api/src/common/pipes/upload.pipe.ts` (+ `upload.pipe.test.ts`) | Create | `inspectUpload`, `cleanFileName`, `UploadPipe`, `UPLOAD_MULTER_OPTIONS` (D-5) |
| `api/test/files.ts` | Create | test bytes: PNG, PDF, text, oversized |
| `api/test/providers.ts` | Create | int-test factories: catalog, listing, draft, request, `authAs` |
| `api/src/modules/providers/provider.repo.ts` | Create | `lockProvider`, `refreshDerived`, `assertActiveCategory`, `replaceAreas`, `replaceServices` |
| `api/test/providers-repo.int.test.ts` | Create | repo functions against Postgres |
| `api/src/modules/providers/verification.repo.ts` | Create | `nextAttempt`, `requeueForReverification` |
| `api/test/verification-repo.int.test.ts` | Create | BR-21 requeue rows |
| `api/src/modules/providers/mappers.ts` (+ `mappers.test.ts`) | Create | selects, `toService`, `toOwnProvider`, `toDocumentMeta`, `toVerificationState` |
| `api/src/infra/mail/templates/auth.ts` | Modify | export `escapeHtml`, `firstName` |
| `api/src/infra/mail/templates/provider.ts` (+ `provider.test.ts`) | Create | `badgeRemovedMail` |
| `api/src/modules/notifications/notifications.service.ts` (+ test) | Modify | `badgeRemoved()` |
| `api/src/modules/providers/blobs.service.ts` (+ `blobs.service.test.ts`) | Create | keys + blob lifecycle (D-6) |
| `api/test/world.ts`, `api/test/matrix-fixtures.ts`, `api/test/authz-matrix.int.test.ts` | Modify | D-11 + one row per M17 endpoint |
| `api/src/modules/providers/*.service.ts`, `*.controller.ts`, `providers.module.ts` | Create | the 18 routes |
| `api/src/app.module.ts` | Modify | import `ProvidersModule` |
| `api/test/providers-onboarding.int.test.ts` | Create | A21 + restart resume |
| `api/test/providers-publish.int.test.ts` | Create | A22 + Discover listing |
| `api/test/providers-services.int.test.ts` | Create | A24 + AC4 |
| `api/test/providers-business.int.test.ts` | Create | A23 + AC5 |
| `api/test/providers-areas.int.test.ts` | Create | A25 |
| `api/test/providers-photo.int.test.ts` | Create | A26 + AC3 photo |
| `api/test/providers-verification.int.test.ts` | Create | S26 + AC1 + AC3 documents |
| `api/test/providers-dashboard.int.test.ts` | Create | AC6 |
| `api/prisma/seed-files.ts`, `api/prisma/seed.ts`, `api/test/seed-files.int.test.ts` | Create/Modify | D-14 |
| `web/src/lib/upload-errors.ts` (+ test) | Modify | 400 `fieldErrors.file` → message |
| `.env.example` (+ untracked `web/.env.local`) | Modify | default mock domains without `providers` |

## Tasks

### T1 — Start tag, branch, decision record 010
- [x] done
**Files:** `docs/decisions/010-provider-listing-api-details.md`
**Context:** CLAUDE.md "Changing an approved decision needs a record"; ARCH §3.3, §7.4, §7.7, §7.8, D12; decisions 006, 009; milestone M17 AC1, AC3.
**Do:**
1. `git tag m17-start && git switch -c m17-provider-listing-api`
2. Create `docs/decisions/010-provider-listing-api-details.md`:
```md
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
```
**Verify:** `git describe --tags --abbrev=0` → `m17-start`; `git branch --show-current` → `m17-provider-listing-api`.
**Commit:** `git add docs/decisions/010-provider-listing-api-details.md && git commit -m "docs: decision 010 provider listing API details (M17-T1)"`

---

### T2 — Registry: document delete is resource-owned
- [x] done
**Files:** `contracts/src/endpoints.ts`, `contracts/src/endpoints.test.ts`
**Context:** D-10; ARCH §3.3 row `DELETE /me/provider/verification/documents/:id` "staged doc of mine"; `api/test/matrix.ts` `OWNERS.resource_provider = ['provider']`.
**Do:**
1. In `contracts/src/endpoints.ts`, in the `verification_document_delete` entry, replace `owner: 'self',` with `owner: 'resource_provider',`.
2. In `contracts/src/endpoints.test.ts`, inside the test `'M12 own-listing rows match ARCHITECTURE §3.3'`, after `expect(ENDPOINTS.provider_service_delete.owner).toBe('resource_provider');` add:
```ts
    expect(ENDPOINTS.verification_document_delete.owner).toBe('resource_provider'); // decision 010 §10
```
**Test:** the line above.
**Verify:** `VITEST_MAX_WORKERS=1 pnpm --filter @fixit/contracts test` green. `pnpm format && VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git commit -am "fix(contracts): document delete is owned by the provider resource (M17-T2)"`

---

### T3 — Upload libraries and a PNG builder
- [x] done
**Files:** `api/package.json`, `pnpm-lock.yaml`, `api/src/infra/storage/png.ts`, `api/src/infra/storage/png.test.ts`
**Context:** ARCH D12, D15 (`file-type` + `image-size`); D-5; D-14.
**Do:**
1. `pnpm --filter @fixit/api add file-type@^21 image-size@^2`
2. Check that the CommonJS API can load the ESM-only `file-type` (Node ≥ 22 `require(esm)`): `cd apps/api && node -e "console.log(typeof require('file-type').fileTypeFromBuffer, typeof require('image-size').imageSize)" && cd ../..` → prints `function function`. Anything else: **STOP** with a blocker (options: pin `file-type@16.5.4` and use `fromBuffer`; or write a magic-byte sniffer for the 4 allowed types).
3. Create `api/src/infra/storage/png.ts`:
```ts
import { crc32, deflateSync } from 'node:zlib';

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function chunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const typed = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(typed), 0);
  return Buffer.concat([length, typed, crc]);
}

/** A valid 8-bit greyscale PNG of one shade. Used by tests (uploads) and the dev seed (placeholder documents, D-14). */
export function solidPng(width: number, height: number, shade = 0xd0): Buffer {
  const header = Buffer.alloc(13); // compression, filter and interlace bytes stay 0
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.writeUInt8(8, 8); // bit depth
  header.writeUInt8(0, 9); // colour type: greyscale
  const row = Buffer.alloc(width + 1, shade);
  row.writeUInt8(0, 0); // filter type None
  const pixels = Buffer.concat(Array.from({ length: height }, () => row));
  return Buffer.concat([
    SIGNATURE,
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(pixels)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}
```
**Test:** create `api/src/infra/storage/png.test.ts`:
```ts
import { fileTypeFromBuffer } from 'file-type';
import { imageSize } from 'image-size';
import { describe, expect, it } from 'vitest';
import { solidPng } from './png';

describe('solidPng', () => {
  it('is a PNG of the requested size', async () => {
    const bytes = solidPng(400, 300);
    expect((await fileTypeFromBuffer(bytes))?.mime).toBe('image/png');
    expect(imageSize(bytes)).toMatchObject({ width: 400, height: 300, type: 'png' });
  });
  it('stays small (deflated)', () => {
    expect(solidPng(400, 400).length).toBeLessThan(10_000);
  });
});
```
**Verify:** `VITEST_MAX_WORKERS=1 pnpm --filter @fixit/api test:unit -- src/infra/storage/png.test.ts` green. `pnpm format && VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git add -A && git commit -m "chore(api): add file-type and image-size, PNG builder (M17-T3)"`

---

### T4 — Upload inspection and `UploadPipe`
- [x] done
**Files:** `api/src/common/pipes/upload.pipe.ts`, `api/src/common/pipes/upload.pipe.test.ts`, `api/test/files.ts`
**Context:** D-5; contracts `UPLOAD_LIMITS`, `UPLOAD_COPY` (`contracts/src/providers/uploads.ts`); `AppError` (`api/src/common/errors/app-error.ts`); SPEC §8.7 Photo / Documents rows; milestone AC3.
**Do:**
1. Create `api/test/files.ts`:
```ts
import { solidPng } from '../src/infra/storage/png';

export { solidPng };
/** Starts with the %PDF magic bytes; enough for file-type. */
export const minimalPdf = (): Buffer =>
  Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n', 'latin1');
export const plainText = (): Buffer => Buffer.from('This is a text file, not an image.\n', 'utf8');
/** A real PNG followed by padding: 6 MB in total (> the 5 MB limit). */
export const oversized = (): Buffer => Buffer.concat([solidPng(400, 400), Buffer.alloc(6 * 1024 * 1024)]);
```
2. Create `api/src/common/pipes/upload.pipe.ts`:
```ts
import type { PipeTransform } from '@nestjs/common';
import { UPLOAD_COPY, UPLOAD_LIMITS, type UploadKind } from '@fixit/contracts';
import { fileTypeFromBuffer } from 'file-type';
import { imageSize } from 'image-size';
import { AppError } from '../errors/app-error';

/** The fields of a multer memory-storage file that we read (no @types/multer needed). */
export interface UploadedPart {
  buffer: Buffer;
  size: number;
  originalname: string;
}

export type UploadExt = 'jpg' | 'png' | 'webp' | 'pdf';
export interface CheckedUpload {
  buffer: Buffer;
  mimeType: string; // detected from the bytes, never the client's
  ext: UploadExt;
  fileName: string; // display name only
  sizeBytes: number;
}

export const CHOOSE_FILE = 'Choose a file.'; // same copy as the M11 mock handlers
const EXT_BY_MIME: Readonly<Record<string, UploadExt>> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'application/pdf': 'pdf',
};

/** FileInterceptor options: memory storage (no `dest`), one file, 5 MB → multer LIMIT_FILE_SIZE → 413 (ARCH §6.3). */
export const UPLOAD_MULTER_OPTIONS = { limits: { fileSize: UPLOAD_LIMITS.maxBytes, files: 1 } };

/** Display name: no directories, no control characters, ≤ 120 characters; empty → `upload.{ext}`. */
export function cleanFileName(name: string, ext: UploadExt): string {
  const base = name.split(/[\\/]/).pop() ?? '';
  const visible = [...base].filter((c) => c.charCodeAt(0) >= 32 && c.charCodeAt(0) !== 127).join('');
  const trimmed = visible.trim().slice(0, 120);
  return trimmed === '' ? `upload.${ext}` : trimmed;
}

function dimensionsOf(buffer: Buffer): { width: number; height: number } | null {
  try {
    const d = imageSize(buffer);
    return { width: d.width, height: d.height };
  } catch {
    return null;
  }
}

/** D-5: type by content (magic bytes); photos ≥ 400 × 400. Size is enforced by multer (413) and re-checked here. */
export async function inspectUpload(kind: UploadKind, part: UploadedPart | undefined): Promise<CheckedUpload> {
  if (part === undefined || part.size === 0) throw AppError.validation({ file: [CHOOSE_FILE] });
  if (part.size > UPLOAD_LIMITS.maxBytes)
    throw new AppError(413, 'PAYLOAD_TOO_LARGE', UPLOAD_COPY[kind].size);
  const detected = await fileTypeFromBuffer(part.buffer);
  const allowed: readonly string[] = UPLOAD_LIMITS[kind].mimeTypes;
  const ext = detected === undefined ? undefined : EXT_BY_MIME[detected.mime];
  if (detected === undefined || ext === undefined || !allowed.includes(detected.mime))
    throw new AppError(415, 'UNSUPPORTED_MEDIA', UPLOAD_COPY[kind].type);
  if (kind === 'photo') {
    const size = dimensionsOf(part.buffer);
    if (size === null) throw new AppError(415, 'UNSUPPORTED_MEDIA', UPLOAD_COPY.photo.type);
    const min = UPLOAD_LIMITS.photo.minPx;
    if (size.width < min || size.height < min)
      throw AppError.validation({ file: [UPLOAD_COPY.photo.dimensions] });
  }
  return {
    buffer: part.buffer,
    mimeType: detected.mime,
    ext,
    fileName: cleanFileName(part.originalname, ext),
    sizeBytes: part.size,
  };
}

/** `@UploadedFile(new UploadPipe('photo'))`. Created by hand, not by DI. */
export class UploadPipe implements PipeTransform<UploadedPart | undefined, Promise<CheckedUpload>> {
  constructor(private readonly kind: UploadKind) {}
  transform(value: UploadedPart | undefined): Promise<CheckedUpload> {
    return inspectUpload(this.kind, value);
  }
}
```
   If TypeScript says `d.width`/`d.height` may be `undefined`, change that line to `return { width: d.width ?? 0, height: d.height ?? 0 };`.
**Test:** create `api/src/common/pipes/upload.pipe.test.ts`:
```ts
import { describe, expect, it } from 'vitest';
import { minimalPdf, oversized, plainText, solidPng } from '../../../test/files';
import { AppError } from '../errors/app-error';
import { cleanFileName, inspectUpload, type UploadedPart } from './upload.pipe';

const part = (buffer: Buffer, originalname: string): UploadedPart => ({ buffer, size: buffer.length, originalname });
async function failure(p: Promise<unknown>): Promise<AppError> {
  try {
    await p;
  } catch (e) {
    if (e instanceof AppError) return e;
    throw e;
  }
  throw new Error('expected an AppError');
}

describe('inspectUpload (D-5)', () => {
  it('accepts a PNG named .pdf as a PNG document (AC3)', async () => {
    const r = await inspectUpload('document', part(solidPng(400, 400), 'nic-front.pdf'));
    expect(r).toMatchObject({ mimeType: 'image/png', ext: 'png', fileName: 'nic-front.pdf' });
  });
  it('accepts a PDF document', async () => {
    expect((await inspectUpload('document', part(minimalPdf(), 'nic.pdf'))).mimeType).toBe('application/pdf');
  });
  it('refuses a text file named .jpg → 415 with the document copy (AC3)', async () => {
    const e = await failure(inspectUpload('document', part(plainText(), 'nic.jpg')));
    expect(e.status).toBe(415);
    expect(e.code).toBe('UNSUPPORTED_MEDIA');
    expect(e.message).toBe('Use a JPG, PNG or PDF file.');
  });
  it('refuses a PDF as a photo → 415 with the photo copy', async () => {
    const e = await failure(inspectUpload('photo', part(minimalPdf(), 'me.png')));
    expect([e.status, e.message]).toEqual([415, 'Use a JPG, PNG or WebP image.']);
  });
  it('refuses a 300 × 300 photo → 400 fieldErrors.file (AC3)', async () => {
    const e = await failure(inspectUpload('photo', part(solidPng(300, 300), 'small.png')));
    expect(e.status).toBe(400);
    expect(e.extra.fieldErrors).toEqual({ file: ['Image must be at least 400 × 400 pixels.'] });
  });
  it('accepts a 400 × 400 photo', async () => {
    expect((await inspectUpload('photo', part(solidPng(400, 400), 'me.png'))).ext).toBe('png');
  });
  it('missing or empty file → 400 Choose a file.', async () => {
    const e = await failure(inspectUpload('photo', undefined));
    expect(e.extra.fieldErrors).toEqual({ file: ['Choose a file.'] });
    expect((await failure(inspectUpload('document', part(Buffer.alloc(0), 'x.png')))).status).toBe(400);
  });
  it('over 5 MB → 413', async () => {
    expect((await failure(inspectUpload('document', part(oversized(), 'big.png')))).status).toBe(413);
  });
});

describe('cleanFileName', () => {
  it('drops directories and control characters, keeps the name', () => {
    expect(cleanFileName('C:\\fakepath\\nic\u0007 front.jpg', 'jpg')).toBe('nic front.jpg');
    expect(cleanFileName('../../etc/passwd', 'png')).toBe('passwd');
    expect(cleanFileName('   ', 'pdf')).toBe('upload.pdf');
    expect(cleanFileName('a'.repeat(200), 'png')).toHaveLength(120);
  });
});
```
**Verify:** `VITEST_MAX_WORKERS=1 pnpm --filter @fixit/api test:unit -- src/common/pipes/upload.pipe.test.ts` green. `pnpm format && VITEST_MAX_WORKERS=1 pnpm verify` green (includes `pnpm build`).
**Commit:** `git add -A && git commit -m "feat(api): upload inspection by content and UploadPipe (M17-T4)"`

---

### T5 — Integration-test factories for providers
- [x] done
**Files:** `api/test/providers.ts`
**Context:** ARCH §9.2 (factories per test file); existing `api/test/auth-helpers.ts` (`createUser`), `api/test/tokens.ts`, `api/prisma/seed-world.ts` (`seedCatalog`); fixtures `CATEGORIES`, `DISTRICTS`, `TOWNS`; D5 (the guard re-derives roles, so the token's roles are only a hint).
**Do:** create `api/test/providers.ts`:
```ts
import { randomUUID } from 'node:crypto';
import type { PrismaClient, RequestStatus } from '@prisma/client';
import {
  computeStartingPrice,
  providerSearchText,
  serviceNameKey,
  type PriceUnit,
  type Role,
} from '@fixit/contracts';
import { CATEGORIES, DISTRICTS, TOWNS } from '@fixit/fixtures';
import { seedCatalog } from '../prisma/seed-world';
import { TEST_NOW } from './app';
import { createUser } from './auth-helpers';
import { bearer, signAccessToken } from './tokens';

export const seedProviderCatalog = (prisma: PrismaClient): Promise<void> =>
  seedCatalog(prisma, { categories: CATEGORIES, districts: DISTRICTS, towns: TOWNS });

/** JwtAuthGuard re-derives roles from the DB (D5); the claim is only a hint. */
export const authAs = (userId: string, roles: Role[] = ['customer']): { Authorization: string } =>
  bearer(signAccessToken(userId, roles));

export interface ServiceSeed {
  name: string;
  price: number;
  unit: PriceUnit;
}
export const LEAK_REPAIR: ServiceSeed = { name: 'Leak repair', price: 2500, unit: 'per_hour' };
export const LISTING_BIO = 'A reliable local business serving Colombo homes for years.';

export interface ListingOptions {
  businessName?: string;
  categoryId?: string;
  services?: ServiceSeed[];
  verified?: boolean; // + an approved attempt 1 with NIC front/back rows
  mobile?: string | null;
  otherTownIds?: string[];
}
export interface Persona {
  userId: string;
  providerId: string;
  email: string;
  auth: { Authorization: string };
}

/** A published listing (BR-01) with derived columns computed like the API does. */
export async function createListing(prisma: PrismaClient, o: ListingOptions = {}): Promise<Persona> {
  const user = await createUser(prisma, { mobile: o.mobile === undefined ? '+94771234567' : o.mobile });
  const businessName = o.businessName ?? `Listing ${randomUUID().slice(0, 6)}`;
  const categoryId = o.categoryId ?? 'plumbing';
  const services = o.services ?? [LEAK_REPAIR];
  const category = await prisma.category.findUniqueOrThrow({ where: { id: categoryId }, select: { name: true } });
  const starting = computeStartingPrice(services);
  const p = await prisma.providerProfile.create({
    data: {
      userId: user.id,
      businessName,
      bio: LISTING_BIO,
      yearsExperience: 8,
      categoryId,
      baseTownId: 'colombo',
      onboardingStep: 5,
      onboardingComplete: true,
      publishedAt: TEST_NOW,
      verificationStatus: o.verified === true ? 'verified' : 'not_submitted',
      verifiedAt: o.verified === true ? TEST_NOW : null,
      startingPrice: starting?.amount ?? null,
      startingUnit: starting?.unit ?? null,
      searchText: providerSearchText({
        businessName,
        categoryName: category.name,
        serviceNames: services.map((s) => s.name),
      }),
      services: {
        create: services.map((s, i) => ({
          ...s,
          nameKey: serviceNameKey(s.name),
          createdAt: new Date(TEST_NOW.getTime() + i),
        })),
      },
      areas: {
        create: [
          { townId: 'colombo', isBase: true },
          ...(o.otherTownIds ?? []).map((townId) => ({ townId, isBase: false })),
        ],
      },
    },
    select: { id: true },
  });
  if (o.verified === true) {
    const sub = await prisma.verificationSubmission.create({
      data: { providerId: p.id, attempt: 1, status: 'approved', submittedAt: TEST_NOW, decidedAt: TEST_NOW },
      select: { id: true },
    });
    await prisma.verificationDocument.createMany({
      data: (['nic_front', 'nic_back'] as const).map((type) => ({
        providerId: p.id,
        submissionId: sub.id,
        type,
        storageKey: `documents/${p.id}/${type}-approved.png`,
        fileName: `${type}.png`,
        mimeType: 'image/png',
        sizeBytes: 100,
      })),
    });
  }
  return { userId: user.id, providerId: p.id, email: user.email, auth: authAs(user.id, ['customer', 'provider']) };
}

export interface DraftOptions {
  step: 1 | 2 | 3 | 4 | 5; // the step the draft is ON (steps before it are saved)
  confirmed?: boolean;
  mobile?: string | null;
}
/** An unpublished draft whose steps 1 … step-1 are saved (S19). */
export async function createDraft(prisma: PrismaClient, o: DraftOptions): Promise<Persona> {
  const user = await createUser(prisma, {
    confirmed: o.confirmed ?? true,
    mobile: o.mobile === undefined ? '+94771234567' : o.mobile,
  });
  const s = o.step;
  const p = await prisma.providerProfile.create({
    data: {
      userId: user.id,
      onboardingStep: s,
      ...(s >= 2
        ? { businessName: `Draft ${randomUUID().slice(0, 6)}`, bio: LISTING_BIO, yearsExperience: 4 }
        : {}),
      ...(s >= 3 ? { categoryId: 'electrical' } : {}),
      ...(s >= 4
        ? { services: { create: [{ name: 'Fan install', nameKey: 'fan install', price: 3000, unit: 'per_visit' as const }] } }
        : {}),
      ...(s >= 5 ? { baseTownId: 'colombo', areas: { create: [{ townId: 'colombo', isBase: true }] } } : {}),
    },
    select: { id: true },
  });
  return { userId: user.id, providerId: p.id, email: user.email, auth: authAs(user.id) };
}

let refSeq = 3000;
/** A request row for dashboard counts (fields the counts don't read are fixed). */
export async function addRequest(
  prisma: PrismaClient,
  providerId: string,
  customerId: string,
  status: RequestStatus,
  o: { expiresAt?: Date; completedAt?: Date | null } = {},
): Promise<void> {
  refSeq += 1;
  await prisma.serviceRequest.create({
    data: {
      ref: `FX-${String(refSeq)}`,
      customerId,
      providerId,
      serviceName: 'Leak repair',
      servicePrice: 2500,
      serviceUnit: 'per_hour',
      preferredDate: new Date('2026-11-25T00:00:00.000Z'),
      slot: 'morning',
      townId: 'colombo',
      addressLine1: '12 Galle Road',
      description: 'Kitchen tap is leaking under the sink.',
      customerMobile: '+94771234567',
      status,
      expiresAt: o.expiresAt ?? new Date('2026-11-24T04:30:00.000Z'),
      completedAt: o.completedAt ?? null,
    },
  });
}
```
**Verify:** `pnpm --filter @fixit/api typecheck && pnpm --filter @fixit/api lint` green (the file is used from T6 on). `pnpm format && VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git add -A && git commit -m "test(api): provider listing factories (M17-T5)"`

---

### T6 — `provider.repo.ts`: lock, derived fields, areas, services, category
- [x] done
**Files:** `api/src/modules/providers/provider.repo.ts`, `api/test/providers-repo.int.test.ts`
**Context:** D-3, D-4, D-8; ARCH §7.4, §7.6 (`searchText`), §7.7; contracts `computeStartingPrice`, `providerSearchText`, `serviceNameKey`, `AreasBody`, `BASE_TOWN_MESSAGE`, `CATEGORY_MESSAGE`; mock `replaceAreas` in `web/src/mocks/lib/own-provider.ts` (same field messages).
**Do:** create `api/src/modules/providers/provider.repo.ts`:
```ts
import type { Prisma } from '@prisma/client';
import {
  BASE_TOWN_MESSAGE,
  CATEGORY_MESSAGE,
  computeStartingPrice,
  providerSearchText,
  serviceNameKey,
  type AreasBody,
  type ServiceBody,
} from '@fixit/contracts';
import { AppError } from '../../common/errors/app-error';

type Db = Prisma.TransactionClient;

/** ARCH §7.4 / D-4: every listing write starts with this row lock. */
export async function lockProvider(tx: Db, providerId: string): Promise<void> {
  await tx.$queryRaw`SELECT id FROM "ProviderProfile" WHERE id = ${providerId} FOR UPDATE`;
}

/** Services in display order (insertion order, as in the mock). */
export const SERVICES_ORDER = [{ createdAt: 'asc' as const }, { id: 'asc' as const }];

/** D-3: BR-10 starting price and BR-03 searchText from the rows as they are now in `tx`. */
export async function refreshDerived(tx: Db, providerId: string): Promise<void> {
  const p = await tx.providerProfile.findUniqueOrThrow({
    where: { id: providerId },
    select: {
      businessName: true,
      category: { select: { name: true } },
      services: { select: { name: true, price: true, unit: true }, orderBy: SERVICES_ORDER },
    },
  });
  const starting = computeStartingPrice(p.services);
  await tx.providerProfile.update({
    where: { id: providerId },
    data: {
      startingPrice: starting?.amount ?? null,
      startingUnit: starting?.unit ?? null,
      searchText: providerSearchText({
        businessName: p.businessName,
        categoryName: p.category?.name ?? null,
        serviceNames: p.services.map((s) => s.name),
      }),
    },
  });
}

/** BR-13: the category must exist and be active (hidden categories can't be chosen). */
export async function assertActiveCategory(tx: Db, categoryId: string): Promise<void> {
  const found = await tx.category.count({ where: { id: categoryId, active: true } });
  if (found === 0) throw AppError.validation({ categoryId: [CATEGORY_MESSAGE] });
}

/** S19 step 4 and S25 (A25, BR-14). Unknown or hidden towns → 400 with the mock's field messages. */
export async function replaceAreas(tx: Db, providerId: string, body: AreasBody): Promise<void> {
  const active = await tx.town.findMany({
    where: { id: { in: [body.baseTownId, ...body.otherTownIds] }, active: true },
    select: { id: true },
  });
  const ok = new Set(active.map((t) => t.id));
  if (!ok.has(body.baseTownId)) throw AppError.validation({ baseTownId: [BASE_TOWN_MESSAGE] });
  if (!body.otherTownIds.every((id) => ok.has(id)))
    throw AppError.validation({ otherTownIds: [BASE_TOWN_MESSAGE] });
  await tx.serviceArea.deleteMany({ where: { providerId } });
  await tx.serviceArea.createMany({
    data: [
      { providerId, townId: body.baseTownId, isBase: true },
      ...body.otherTownIds.map((townId) => ({ providerId, townId, isBase: false })),
    ],
  });
  await tx.providerProfile.update({ where: { id: providerId }, data: { baseTownId: body.baseTownId } });
}

/** S19 step 3: replaces the draft's services. Names are already unique (OnboardingStep3Body). */
export async function replaceServices(
  tx: Db,
  providerId: string,
  services: readonly ServiceBody[],
  now: Date,
): Promise<void> {
  await tx.service.deleteMany({ where: { providerId } });
  await tx.service.createMany({
    data: services.map((s, i) => ({
      providerId,
      name: s.name,
      nameKey: serviceNameKey(s.name),
      price: s.price,
      unit: s.unit,
      createdAt: new Date(now.getTime() + i), // keeps the submitted order
    })),
  });
}
```
**Test:** create `api/test/providers-repo.int.test.ts`:
```ts
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppError } from '../src/common/errors/app-error';
import {
  assertActiveCategory,
  lockProvider,
  refreshDerived,
  replaceAreas,
  replaceServices,
} from '../src/modules/providers/provider.repo';
import { createTestApp, TEST_NOW, type TestHarness } from './app';
import { resetDb } from './db';
import { createDraft, createListing, seedProviderCatalog } from './providers';

let h: TestHarness;
beforeAll(async () => {
  h = await createTestApp();
  await resetDb(h.prisma);
  await seedProviderCatalog(h.prisma);
});
afterAll(async () => {
  await h.close();
});

async function statusOf(p: Promise<unknown>): Promise<number> {
  try {
    await p;
    return 0;
  } catch (e) {
    if (e instanceof AppError) return e.status;
    throw e;
  }
}

describe('provider.repo', () => {
  it('refreshDerived recomputes the starting price and searchText (D-3)', async () => {
    const l = await createListing(h.prisma, { businessName: 'Derived Plumbing' });
    await h.prisma.service.create({
      data: { providerId: l.providerId, name: 'Gutter Cleaning', nameKey: 'gutter cleaning', price: 1500, unit: 'per_visit' },
    });
    await h.prisma.$transaction(async (tx) => {
      await lockProvider(tx, l.providerId);
      await refreshDerived(tx, l.providerId);
    });
    const p = await h.prisma.providerProfile.findUniqueOrThrow({ where: { id: l.providerId } });
    expect([p.startingPrice, p.startingUnit]).toEqual([1500, 'per_visit']);
    expect(p.searchText).toBe('derived plumbing plumbing leak repair gutter cleaning');
  });
  it('refreshDerived clears the starting price when no services are left', async () => {
    const d = await createDraft(h.prisma, { step: 2 });
    await h.prisma.$transaction((tx) => refreshDerived(tx, d.providerId));
    const p = await h.prisma.providerProfile.findUniqueOrThrow({ where: { id: d.providerId } });
    expect([p.startingPrice, p.startingUnit]).toEqual([null, null]);
  });
  it('replaceAreas writes the base and other towns; hidden towns → 400', async () => {
    const l = await createListing(h.prisma, { otherTownIds: ['moratuwa'] });
    await h.prisma.$transaction((tx) =>
      replaceAreas(tx, l.providerId, { baseTownId: 'maharagama', otherTownIds: ['colombo', 'kaduwela'] }),
    );
    const areas = await h.prisma.serviceArea.findMany({ where: { providerId: l.providerId }, orderBy: { townId: 'asc' } });
    expect(areas.map((a) => [a.townId, a.isBase])).toEqual([
      ['colombo', false],
      ['kaduwela', false],
      ['maharagama', true],
    ]);
    expect((await h.prisma.providerProfile.findUniqueOrThrow({ where: { id: l.providerId } })).baseTownId).toBe('maharagama');
    await h.prisma.town.update({ where: { id: 'homagama' }, data: { active: false } });
    expect(
      await statusOf(h.prisma.$transaction((tx) => replaceAreas(tx, l.providerId, { baseTownId: 'homagama', otherTownIds: [] }))),
    ).toBe(400);
    expect(
      await statusOf(h.prisma.$transaction((tx) => replaceAreas(tx, l.providerId, { baseTownId: 'colombo', otherTownIds: ['nope'] }))),
    ).toBe(400);
    await h.prisma.town.update({ where: { id: 'homagama' }, data: { active: true } });
  });
  it('replaceServices keeps the submitted order', async () => {
    const d = await createDraft(h.prisma, { step: 3 });
    await h.prisma.$transaction((tx) =>
      replaceServices(tx, d.providerId, [
        { name: 'Zed job', price: 500, unit: 'fixed' },
        { name: 'Alpha job', price: 900, unit: 'per_hour' },
      ], TEST_NOW),
    );
    const rows = await h.prisma.service.findMany({ where: { providerId: d.providerId }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
    expect(rows.map((r) => [r.name, r.nameKey])).toEqual([
      ['Zed job', 'zed job'],
      ['Alpha job', 'alpha job'],
    ]);
  });
  it('assertActiveCategory refuses unknown and hidden categories', async () => {
    expect(await statusOf(h.prisma.$transaction((tx) => assertActiveCategory(tx, 'plumbing')))).toBe(0);
    expect(await statusOf(h.prisma.$transaction((tx) => assertActiveCategory(tx, 'nope')))).toBe(400);
  });
});
```
**Verify:** `VITEST_MAX_WORKERS=1 pnpm --filter @fixit/api test:int -- test/providers-repo.int.test.ts` green. `pnpm format && VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git add -A && git commit -m "feat(api): provider listing repo (lock, derived fields, areas, services) (M17-T6)"`

---

### T7 — `verification.repo.ts`: attempts and BR-21 requeue
- [x] done
**Files:** `api/src/modules/providers/verification.repo.ts`, `api/test/verification-repo.int.test.ts`
**Context:** D-13; ARCH §8.1 notes ("Re-verification … copies the last approved submission's document rows (same `storageKey`)"); SPEC §8.5 step 4; mock `requeueForReverification` in `web/src/mocks/lib/verification.ts`.
**Do:** create `api/src/modules/providers/verification.repo.ts`:
```ts
import type { Prisma } from '@prisma/client';
import type { ReverificationReason } from '@fixit/contracts';

type Db = Prisma.TransactionClient;

/** The next submission attempt number (1 for the first). Call after lockProvider. */
export async function nextAttempt(tx: Db, providerId: string): Promise<number> {
  const last = await tx.verificationSubmission.findFirst({
    where: { providerId },
    orderBy: { attempt: 'desc' },
    select: { attempt: true },
  });
  return (last?.attempt ?? 0) + 1;
}

/** BR-21 / SPEC §8.5 step 4 (D-13). Only for a verified listing (decision 006 — the caller checks). */
export async function requeueForReverification(
  tx: Db,
  providerId: string,
  reason: ReverificationReason,
  now: Date,
): Promise<void> {
  const attempt = await nextAttempt(tx, providerId);
  const approved = await tx.verificationSubmission.findFirst({
    where: { providerId, status: 'approved' },
    orderBy: { attempt: 'desc' },
    select: {
      documents: { select: { type: true, storageKey: true, fileName: true, mimeType: true, sizeBytes: true } },
    },
  });
  const submission = await tx.verificationSubmission.create({
    data: { providerId, attempt, trigger: reason, status: 'pending_review', submittedAt: now },
    select: { id: true },
  });
  const copies = approved?.documents ?? [];
  if (copies.length > 0)
    await tx.verificationDocument.createMany({
      data: copies.map((d) => ({ ...d, providerId, submissionId: submission.id, createdAt: now })),
    });
  await tx.providerProfile.update({
    where: { id: providerId },
    data: { verificationStatus: 'pending_review', verifiedAt: null, reverificationReason: reason },
  });
}
```
**Test:** create `api/test/verification-repo.int.test.ts`:
```ts
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { nextAttempt, requeueForReverification } from '../src/modules/providers/verification.repo';
import { createTestApp, TEST_NOW, type TestHarness } from './app';
import { resetDb } from './db';
import { createListing, seedProviderCatalog } from './providers';

let h: TestHarness;
beforeAll(async () => {
  h = await createTestApp();
  await resetDb(h.prisma);
  await seedProviderCatalog(h.prisma);
});
afterAll(async () => {
  await h.close();
});

describe('verification.repo', () => {
  it('requeue: attempt n+1 with copies of the approved documents (same keys) (BR-21)', async () => {
    const l = await createListing(h.prisma, { verified: true });
    await h.prisma.$transaction((tx) => requeueForReverification(tx, l.providerId, 'business_name', TEST_NOW));
    const subs = await h.prisma.verificationSubmission.findMany({
      where: { providerId: l.providerId },
      orderBy: { attempt: 'asc' },
      include: { documents: { orderBy: { type: 'asc' } } },
    });
    expect(subs.map((s) => [s.attempt, s.status, s.trigger])).toEqual([
      [1, 'approved', 'provider'],
      [2, 'pending_review', 'business_name'],
    ]);
    const [first, second] = subs;
    expect(second?.documents.map((d) => d.storageKey)).toEqual(first?.documents.map((d) => d.storageKey));
    expect(second?.documents.every((d) => d.id !== first?.documents[0]?.id)).toBe(true);
    const p = await h.prisma.providerProfile.findUniqueOrThrow({ where: { id: l.providerId } });
    expect([p.verificationStatus, p.verifiedAt, p.reverificationReason]).toEqual(['pending_review', null, 'business_name']);
  });
  it('nextAttempt starts at 1', async () => {
    const l = await createListing(h.prisma);
    expect(await h.prisma.$transaction((tx) => nextAttempt(tx, l.providerId))).toBe(1);
  });
});
```
**Verify:** `VITEST_MAX_WORKERS=1 pnpm --filter @fixit/api test:int -- test/verification-repo.int.test.ts` green. `pnpm format && VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git add -A && git commit -m "feat(api): verification attempts and BR-21 requeue (M17-T7)"`

---

### T8 — Mappers: own provider and service
- [x] done
**Files:** `api/src/modules/providers/mappers.ts`, `api/src/modules/providers/mappers.test.ts`
**Context:** contracts `OwnProvider` (`contracts/src/providers/own.ts`), `Service`; mock `toOwnProvider` (`web/src/mocks/lib/own-provider.ts`): other towns alphabetical, `rejectionReason` only while `rejected` (latest rejected attempt), `photoUrl` = `/api/files/photos/{photoKey}`; `fromPrismaIcon`; `SERVICES_ORDER` (T6).
**Do:** create `api/src/modules/providers/mappers.ts`:
```ts
import type { Prisma } from '@prisma/client';
import type { OwnProvider, Service } from '@fixit/contracts';
import { fromPrismaIcon } from '../../infra/prisma/enum-map';
import { SERVICES_ORDER } from './provider.repo';

export const SERVICE_SELECT = { id: true, name: true, price: true, unit: true } satisfies Prisma.ServiceSelect;
export type ServiceRow = Prisma.ServiceGetPayload<{ select: typeof SERVICE_SELECT }>;
export const toService = (s: ServiceRow): Service => ({ id: s.id, name: s.name, price: s.price, unit: s.unit });

export const photoUrlOf = (photoKey: string): string => `/api/files/photos/${photoKey}`;

export const OWN_SELECT = {
  id: true,
  businessName: true,
  bio: true,
  yearsExperience: true,
  photoKey: true,
  onboardingStep: true,
  onboardingComplete: true,
  publishedAt: true,
  verificationStatus: true,
  verifiedAt: true,
  reverificationReason: true,
  paused: true,
  startingPrice: true,
  startingUnit: true,
  user: { select: { fullName: true } },
  category: { select: { id: true, name: true, icon: true } },
  services: { select: SERVICE_SELECT, orderBy: SERVICES_ORDER },
  areas: { select: { isBase: true, town: { select: { id: true, name: true } } } },
  submissions: {
    where: { status: 'rejected' as const },
    orderBy: { attempt: 'desc' as const },
    take: 1,
    select: { rejectionReason: true },
  },
} satisfies Prisma.ProviderProfileSelect;
export type OwnRow = Prisma.ProviderProfileGetPayload<{ select: typeof OWN_SELECT }>;

/** GET /me/provider and every own-listing write response (S19, S23–S26). */
export function toOwnProvider(r: OwnRow): OwnProvider {
  const base = r.areas.find((a) => a.isBase);
  return {
    id: r.id,
    ownerName: r.user.fullName,
    businessName: r.businessName,
    bio: r.bio,
    yearsExperience: r.yearsExperience,
    category: r.category
      ? { id: r.category.id, name: r.category.name, icon: fromPrismaIcon(r.category.icon) }
      : null,
    services: r.services.map(toService),
    baseTown: base ? { id: base.town.id, name: base.town.name } : null,
    otherTowns: r.areas
      .filter((a) => !a.isBase)
      .map((a) => ({ id: a.town.id, name: a.town.name }))
      .sort((a, b) => a.name.localeCompare(b.name)),
    photoUrl: r.photoKey === null ? null : photoUrlOf(r.photoKey),
    onboarding: { complete: r.onboardingComplete, step: r.onboardingStep },
    publishedAt: r.publishedAt?.toISOString() ?? null,
    verificationStatus: r.verificationStatus,
    verifiedAt: r.verifiedAt?.toISOString() ?? null,
    reverificationReason: r.reverificationReason,
    rejectionReason:
      r.verificationStatus === 'rejected' ? (r.submissions[0]?.rejectionReason ?? null) : null,
    paused: r.paused,
    startingPrice:
      r.startingPrice !== null && r.startingUnit !== null
        ? { amount: r.startingPrice, unit: r.startingUnit }
        : null,
  };
}
```
**Test:** create `api/src/modules/providers/mappers.test.ts`:
```ts
import { OwnProvider } from '@fixit/contracts';
import { describe, expect, it } from 'vitest';
import { toOwnProvider, type OwnRow } from './mappers';

const at = new Date('2026-11-20T04:30:00.000Z');
const row: OwnRow = {
  id: 'p01',
  businessName: 'Bell & Sons Plumbing',
  bio: 'Family-run plumbing business serving Colombo for over a decade.',
  yearsExperience: 12,
  photoKey: '0b0e8f4e-6a9e-4f3e-9a51-2b8f1d6c7a10.png',
  onboardingStep: 5,
  onboardingComplete: true,
  publishedAt: at,
  verificationStatus: 'rejected',
  verifiedAt: null,
  reverificationReason: null,
  paused: false,
  startingPrice: 2500,
  startingUnit: 'per_hour',
  user: { fullName: 'Marcus Bell' },
  category: { id: 'cleaning', name: 'Cleaning', icon: 'spray_can' },
  services: [{ id: 's1', name: 'Leak repair', price: 2500, unit: 'per_hour' }],
  areas: [
    { isBase: false, town: { id: 'moratuwa', name: 'Moratuwa' } },
    { isBase: true, town: { id: 'colombo', name: 'Colombo' } },
    { isBase: false, town: { id: 'kaduwela', name: 'Kaduwela' } },
  ],
  submissions: [{ rejectionReason: 'Blurry NIC.' }],
};

describe('toOwnProvider', () => {
  it('maps a listing to the contract', () => {
    const o = OwnProvider.parse(toOwnProvider(row));
    expect(o.category).toEqual({ id: 'cleaning', name: 'Cleaning', icon: 'spray-can' });
    expect(o.baseTown).toEqual({ id: 'colombo', name: 'Colombo' });
    expect(o.otherTowns.map((t) => t.id)).toEqual(['kaduwela', 'moratuwa']);
    expect(o.photoUrl).toBe('/api/files/photos/0b0e8f4e-6a9e-4f3e-9a51-2b8f1d6c7a10.png');
    expect(o.publishedAt).toBe('2026-11-20T04:30:00.000Z');
    expect(o.rejectionReason).toBe('Blurry NIC.');
    expect(o.startingPrice).toEqual({ amount: 2500, unit: 'per_hour' });
  });
  it('a draft has nulls; rejectionReason only while rejected', () => {
    const o = toOwnProvider({
      ...row,
      businessName: null,
      category: null,
      photoKey: null,
      areas: [],
      services: [],
      startingPrice: null,
      startingUnit: null,
      publishedAt: null,
      onboardingComplete: false,
      onboardingStep: 2,
      verificationStatus: 'not_submitted',
    });
    expect(o).toMatchObject({ businessName: null, category: null, photoUrl: null, baseTown: null, startingPrice: null, rejectionReason: null });
    expect(OwnProvider.safeParse(o).success).toBe(true);
  });
});
```
**Verify:** `VITEST_MAX_WORKERS=1 pnpm --filter @fixit/api test:unit -- src/modules/providers/mappers.test.ts` green. `pnpm format && VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git add -A && git commit -m "feat(api): own provider and service mappers (M17-T8)"`

---

### T9 — Mappers: documents and verification state
- [x] done
**Files:** `api/src/modules/providers/mappers.ts`, `api/src/modules/providers/mappers.test.ts`
**Context:** contracts `DocumentMeta`, `VerificationState` (`documents`: staged while editable, else the latest submission's), `isVerificationEditable`, `DocumentType` (its `.options` order = slot order nic_front, nic_back, trade_certificate, business_registration); mock `verificationStateOf`.
**Do:**
1. In `mappers.ts`, change the contracts import to:
```ts
import {
  DocumentType,
  isVerificationEditable,
  type DocumentMeta,
  type OwnProvider,
  type Service,
  type VerificationState,
  type VerificationStatus,
} from '@fixit/contracts';
```
2. Append to `mappers.ts`:
```ts
export const DOC_SELECT = {
  id: true,
  type: true,
  fileName: true,
  mimeType: true,
  sizeBytes: true,
  createdAt: true,
} satisfies Prisma.VerificationDocumentSelect;
export type DocRow = Prisma.VerificationDocumentGetPayload<{ select: typeof DOC_SELECT }>;

export const toDocumentMeta = (d: DocRow): DocumentMeta => ({
  id: d.id,
  type: d.type,
  fileName: d.fileName,
  mimeType: d.mimeType,
  sizeBytes: d.sizeBytes,
  url: `/api/files/documents/${d.id}`,
  createdAt: d.createdAt.toISOString(),
});

const slot = (t: DocumentType): number => DocumentType.options.indexOf(t);

/** S26: `docs` are the staged rows while editable, else the latest submission's (the caller picks). */
export function toVerificationState(
  p: { verificationStatus: VerificationStatus; verifiedAt: Date | null; rejectionReason: string | null },
  docs: readonly DocRow[],
): VerificationState {
  return {
    status: p.verificationStatus,
    editable: isVerificationEditable(p.verificationStatus),
    verifiedAt: p.verifiedAt?.toISOString() ?? null,
    rejectionReason: p.verificationStatus === 'rejected' ? p.rejectionReason : null,
    documents: [...docs].sort((a, b) => slot(a.type) - slot(b.type)).map(toDocumentMeta),
  };
}
```
**Test:** append to `mappers.test.ts` (add `VerificationState` to the contracts import and `toVerificationState, type DocRow` to the `./mappers` import):
```ts
const doc = (id: string, type: DocRow['type']): DocRow => ({
  id,
  type,
  fileName: `${type}.png`,
  mimeType: 'image/png',
  sizeBytes: 1200,
  createdAt: at,
});

describe('toVerificationState', () => {
  it('orders documents by slot and builds owner-only urls', () => {
    const s = VerificationState.parse(
      toVerificationState({ verificationStatus: 'not_submitted', verifiedAt: null, rejectionReason: 'x' }, [
        doc('d3', 'business_registration'),
        doc('d2', 'nic_back'),
        doc('d1', 'nic_front'),
      ]),
    );
    expect(s.documents.map((d) => d.type)).toEqual(['nic_front', 'nic_back', 'business_registration']);
    expect(s.documents[0]?.url).toBe('/api/files/documents/d1');
    expect([s.editable, s.rejectionReason]).toEqual([true, null]);
  });
  it('pending_review / verified are read-only; rejected shows its reason', () => {
    expect(toVerificationState({ verificationStatus: 'pending_review', verifiedAt: null, rejectionReason: null }, []).editable).toBe(false);
    expect(toVerificationState({ verificationStatus: 'verified', verifiedAt: at, rejectionReason: null }, []).verifiedAt).toBe(at.toISOString());
    expect(toVerificationState({ verificationStatus: 'rejected', verifiedAt: null, rejectionReason: 'Blurry.' }, [])).toMatchObject({
      editable: true,
      rejectionReason: 'Blurry.',
    });
  });
});
```
**Verify:** `VITEST_MAX_WORKERS=1 pnpm --filter @fixit/api test:unit -- src/modules/providers/mappers.test.ts` green. `pnpm format && VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git add -A && git commit -m "feat(api): document and verification state mappers (M17-T9)"`

---

### T10 — Badge-removed email
- [x] done
**Files:** `api/src/infra/mail/templates/auth.ts`, `api/src/infra/mail/templates/provider.ts`, `api/src/infra/mail/templates/provider.test.ts`, `api/src/modules/notifications/notifications.service.ts`, `api/src/modules/notifications/notifications.service.test.ts`
**Context:** SPEC §8.6 "Badge removed (re-verification) → Provider → `We're checking your documents again`" (bodies are ours); SPEC §8.5 step 4; ARCH §7.8 (after commit, never throws); web route `/dashboard/verification`.
**Do:**
1. In `api/src/infra/mail/templates/auth.ts`, change `const escapeHtml =` to `export const escapeHtml =` and `const firstName =` to `export const firstName =`.
2. Create `api/src/infra/mail/templates/provider.ts`:
```ts
import type { ReverificationReason } from '@fixit/contracts';
import type { MailMessage } from '../mail.service';
import { escapeHtml, firstName } from './auth';

const CHANGED: Record<ReverificationReason, string> = { business_name: 'business name', category: 'category' };

/** SPEC §8.6 "Badge removed (re-verification)" (A23, BR-21). */
export function badgeRemovedMail(m: {
  to: string;
  fullName: string;
  reason: ReverificationReason;
  link: string;
}): MailMessage {
  const name = firstName(m.fullName);
  const lines = [
    `You changed your ${CHANGED[m.reason]}, so we've removed your Verified badge while we check your documents again.`,
    "You don't need to upload anything. We'll email you when we're done.",
  ];
  return {
    to: m.to,
    subject: "We're checking your documents again",
    text: [`Hi ${name},`, '', ...lines, '', 'See your verification status:', m.link].join('\n'),
    html: [
      `<p>Hi ${escapeHtml(name)},</p>`,
      ...lines.map((l) => `<p>${escapeHtml(l)}</p>`),
      `<p><a href="${escapeHtml(m.link)}">See your verification status</a></p>`,
    ].join('\n'),
  };
}
```
3. In `notifications.service.ts`: add imports `import type { ReverificationReason } from '@fixit/contracts';` and `import { badgeRemovedMail } from '../../infra/mail/templates/provider';`, then add this method after `passwordReset`:
```ts
  /** A23 / BR-21: the Verified badge was removed for re-verification. */
  async badgeRemoved(user: MailRecipient, reason: ReverificationReason): Promise<void> {
    const link = new URL('/dashboard/verification', this.env.APP_ORIGIN).toString();
    await this.safeSend(
      'badge_removed',
      badgeRemovedMail({ to: user.email, fullName: user.fullName, reason, link }),
    );
  }
```
**Test:**
1. Create `api/src/infra/mail/templates/provider.test.ts`:
```ts
import { describe, expect, it } from 'vitest';
import { badgeRemovedMail } from './provider';

describe('badgeRemovedMail', () => {
  it('uses the SPEC subject and names the changed field', () => {
    const m = badgeRemovedMail({ to: 'm@x.test', fullName: 'Marcus Bell', reason: 'business_name', link: 'http://x/dashboard/verification' });
    expect(m.subject).toBe("We're checking your documents again");
    expect(m.text).toContain('Hi Marcus,');
    expect(m.text).toContain('You changed your business name');
    expect(m.html).toContain('href="http://x/dashboard/verification"');
    expect(badgeRemovedMail({ to: 'm@x.test', fullName: 'M', reason: 'category', link: 'l' }).text).toContain('your category');
  });
});
```
2. In `notifications.service.test.ts`, add inside the `describe`:
```ts
  it('sends the badge-removed email with the verification link', async () => {
    const mail = new MemoryMailService();
    await new NotificationsService(mail, testEnv()).badgeRemoved(user, 'category');
    expect(mail.last()?.subject).toBe("We're checking your documents again");
    expect(mail.last()?.text).toContain('http://localhost:5173/dashboard/verification');
  });
```
**Verify:** `VITEST_MAX_WORKERS=1 pnpm --filter @fixit/api test:unit -- src/infra/mail src/modules/notifications` green. `pnpm format && VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git add -A && git commit -m "feat(api): badge-removed email for re-verification (M17-T10)"`

---

### T11 — `BlobsService`: keys and blob lifecycle
- [x] done
**Files:** `api/src/modules/providers/blobs.service.ts`, `api/src/modules/providers/blobs.service.test.ts`
**Context:** D-6; ARCH §7.8 keys; `StorageService` (`api/src/infra/storage/storage.service.ts`, global module); D8 spirit (side effects after commit never fail the request).
**Do:** create `api/src/modules/providers/blobs.service.ts`:
```ts
import { randomUUID } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { StorageService } from '../../infra/storage/storage.service';

/** `ProviderProfile.photoKey` = `{uuid}.{ext}`: one URL segment (D-6). */
export const PHOTO_KEY = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp)$/;
export const newPhotoKey = (ext: string): string => `${randomUUID()}.${ext}`;
export const photoStorageKey = (providerId: string, photoKey: string): string =>
  `photos/${providerId}/${photoKey}`;
export const newDocumentStorageKey = (providerId: string, ext: string): string =>
  `documents/${providerId}/${randomUUID()}.${ext}`;

@Injectable()
export class BlobsService {
  private readonly logger = new Logger('Blobs');

  constructor(
    private readonly storage: StorageService,
    private readonly prisma: PrismaService,
  ) {}

  /** Writes the blob, then runs the DB write. If the write throws, the blob is removed and the error rethrown. */
  async withNewBlob<T>(key: string, body: Buffer, contentType: string, write: () => Promise<T>): Promise<T> {
    await this.storage.put(key, body, contentType);
    try {
      return await write();
    } catch (e) {
      await this.discard([key]);
      throw e;
    }
  }

  /** After commit. Never throws: a leftover blob is harmless, failing a committed request is not. */
  async discard(keys: readonly string[]): Promise<void> {
    for (const key of keys) {
      try {
        await this.storage.delete(key);
      } catch (e) {
        this.logger.warn(`blob delete failed: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
  }

  /** After commit: deletes document blobs that no VerificationDocument row references any more (copies share keys). */
  async discardUnreferencedDocuments(keys: readonly string[]): Promise<void> {
    for (const key of new Set(keys)) {
      const refs = await this.prisma.verificationDocument.count({ where: { storageKey: key } });
      if (refs === 0) await this.discard([key]);
    }
  }
}
```
**Test:** create `api/src/modules/providers/blobs.service.test.ts`:
```ts
import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { PrismaService } from '../../infra/prisma/prisma.service';
import { StorageService, type StoredFile } from '../../infra/storage/storage.service';
import { BlobsService, newDocumentStorageKey, newPhotoKey, PHOTO_KEY, photoStorageKey } from './blobs.service';

class MemoryStorage extends StorageService {
  readonly files = new Map<string, Buffer>();
  failDeletes = false;
  put(key: string, body: Buffer): Promise<void> {
    this.files.set(key, body);
    return Promise.resolve();
  }
  get(key: string): Promise<StoredFile | null> {
    const b = this.files.get(key);
    return Promise.resolve(b ? { body: Readable.from(b), contentType: 'image/png', size: b.length } : null);
  }
  delete(key: string): Promise<void> {
    if (this.failDeletes) return Promise.reject(new Error('disk gone'));
    this.files.delete(key);
    return Promise.resolve();
  }
}
const prismaWithRefs = (refs: Record<string, number>) =>
  ({
    verificationDocument: {
      count: ({ where }: { where: { storageKey: string } }) => Promise.resolve(refs[where.storageKey] ?? 0),
    },
  }) as unknown as PrismaService; // only verificationDocument.count is used by BlobsService

describe('BlobsService (D-6)', () => {
  it('keeps the blob when the write succeeds, removes it when the write throws', async () => {
    const s = new MemoryStorage();
    const b = new BlobsService(s, prismaWithRefs({}));
    await b.withNewBlob('photos/p1/a.png', Buffer.from('a'), 'image/png', () => Promise.resolve(1));
    expect(s.files.has('photos/p1/a.png')).toBe(true);
    await expect(
      b.withNewBlob('photos/p1/b.png', Buffer.from('b'), 'image/png', () => Promise.reject(new Error('tx failed'))),
    ).rejects.toThrow('tx failed');
    expect(s.files.has('photos/p1/b.png')).toBe(false);
  });
  it('discard never throws', async () => {
    const s = new MemoryStorage();
    s.failDeletes = true;
    await expect(new BlobsService(s, prismaWithRefs({})).discard(['x'])).resolves.toBeUndefined();
  });
  it('deletes only document blobs with no remaining rows', async () => {
    const s = new MemoryStorage();
    await s.put('documents/p1/shared.png', Buffer.from('1'));
    await s.put('documents/p1/orphan.png', Buffer.from('2'));
    await new BlobsService(s, prismaWithRefs({ 'documents/p1/shared.png': 1 })).discardUnreferencedDocuments([
      'documents/p1/shared.png',
      'documents/p1/orphan.png',
    ]);
    expect([...s.files.keys()]).toEqual(['documents/p1/shared.png']);
  });
  it('key helpers', () => {
    const k = newPhotoKey('png');
    expect(PHOTO_KEY.test(k)).toBe(true);
    expect(PHOTO_KEY.test('../x.png')).toBe(false);
    expect(PHOTO_KEY.test(`${k.slice(0, -3)}gif`)).toBe(false);
    expect(photoStorageKey('p1', k)).toBe(`photos/p1/${k}`);
    expect(newDocumentStorageKey('p1', 'pdf')).toMatch(/^documents\/p1\/[0-9a-f-]{36}\.pdf$/);
  });
});
```
**Verify:** `VITEST_MAX_WORKERS=1 pnpm --filter @fixit/api test:unit -- src/modules/providers/blobs.service.test.ts` green. `pnpm format && VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git add -A && git commit -m "feat(api): blob keys and lifecycle for photos and documents (M17-T11)"`

---

### T12 — Matrix harness: drafts, photo, minting helpers, multipart calls
- [x] done
**Files:** `api/test/world.ts`, `api/test/matrix-fixtures.ts`, `api/test/authz-matrix.int.test.ts`
**Context:** D-11; ARCH §9.3; `api/test/matrix.ts` (`OWNERS.self = 'any'`: every user-access persona must get 2xx or a rule 4xx, never 404 — so the customer personas need a draft); supertest 7 `.field()` / `.attach()`.
**Do:**
1. `api/test/world.ts`:
   - Add imports: `import { solidPng } from '../src/infra/storage/png';` and `import type { StorageService } from '../src/infra/storage/storage.service';`.
   - In `interface MatrixWorld`, after `v1: { id: string };` add:
```ts
  /** A new photo key on L2 per call, blob included (files_photo row; the photo rows replace/remove L2's photo). */
  mintPhoto: () => Promise<string>;
  /** A new service on L1 per call (PATCH/DELETE service rows). L1 keeps m-l1-s1, so services_min never fires. */
  mintService: () => Promise<string>;
  /** A new staged trade_certificate on L1 per call, blob included (document delete + files rows). */
  mintDocument: () => Promise<string>;
```
   - Change the signature to `export async function createMatrixWorld(prisma: PrismaClient, storage: StorageService): Promise<MatrixWorld> {`.
   - Right after the `prisma.serviceArea.createMany(...)` call, add:
```ts
  // D-11: the customer personas have drafts, so U routes with owner 'self' find one instead of 404.
  const draftBio = 'Matrix draft bio, long enough to pass validation.';
  await prisma.providerProfile.createMany({
    data: [
      { id: 'm-d1', userId: ID.customer, businessName: 'Matrix Draft One', bio: draftBio, yearsExperience: 2, onboardingStep: 2 },
      { id: 'm-d2', userId: ID.otherCustomer, businessName: 'Matrix Draft Two', bio: draftBio, yearsExperience: 2, onboardingStep: 2 },
    ],
  });
```
   - In the returned object, after `v1: { id: 'm-v1' },` add:
```ts
    mintPhoto: async () => {
      const key = `${randomUUID()}.png`;
      await storage.put(`photos/m-l2/${key}`, solidPng(400, 400), 'image/png');
      await prisma.providerProfile.update({ where: { id: 'm-l2' }, data: { photoKey: key } });
      return key;
    },
    mintService: async () => {
      const name = `Matrix svc ${randomUUID().slice(0, 8)}`;
      const s = await prisma.service.create({
        data: { providerId: 'm-l1', name, nameKey: name.toLowerCase(), price: 4000, unit: 'fixed' },
        select: { id: true },
      });
      return s.id;
    },
    mintDocument: async () => {
      const key = `documents/m-l1/${randomUUID()}.png`;
      await storage.put(key, solidPng(400, 400), 'image/png');
      const d = await prisma.verificationDocument.create({
        data: { providerId: 'm-l1', type: 'trade_certificate', storageKey: key, fileName: 'trade.png', mimeType: 'image/png', sizeBytes: 100 },
        select: { id: true },
      });
      return d.id;
    },
```
2. `api/test/matrix-fixtures.ts`: replace `interface MatrixCall { … }` with:
```ts
export interface MatrixUpload {
  field: string;
  buffer: Buffer;
  filename: string;
  contentType: string;
}
export interface MatrixCall {
  params?: Record<string, string>;
  query?: Record<string, string>;
  body?: unknown;
  headers?: Record<string, string>;
  /** Multipart text fields (sent with `upload`). */
  fields?: Record<string, string>;
  /** Multipart file part; when set the call is multipart and `body` is ignored. */
  upload?: MatrixUpload;
}
```
3. `api/test/authz-matrix.int.test.ts`:
   - Add `import { StorageService } from '../src/infra/storage/storage.service';`.
   - Replace `const world = await createMatrixWorld(h.prisma);` with `const world = await createMatrixWorld(h.prisma, h.app.get(StorageService));`.
   - In `send()`, replace the last line `return call.body === undefined ? req : req.send(call.body as object);` with:
```ts
  if (call.upload) {
    for (const [name, value] of Object.entries(call.fields ?? {})) req.field(name, value);
    return req.attach(call.upload.field, call.upload.buffer, {
      filename: call.upload.filename,
      contentType: call.upload.contentType,
    });
  }
  return call.body === undefined ? req : req.send(call.body as object);
```
**Verify:** `VITEST_MAX_WORKERS=1 pnpm --filter @fixit/api test:int -- test/authz-matrix.int.test.ts` green (same rows as before: M14–M16 rows pass, M17 rows are `todo`). `pnpm format && VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git add -A && git commit -m "test(api): matrix world drafts, photo, minting and multipart calls (M17-T12)"`

---

### T13 — `GET /me/provider` and the providers module
- [x] done
**Files:** `api/src/modules/providers/own-provider.service.ts`, `api/src/modules/providers/own-provider.controller.ts`, `api/src/modules/providers/providers.module.ts`, `api/src/app.module.ts`, `api/test/matrix-fixtures.ts`
**Context:** ARCH §3.3 row `GET /me/provider` (U, self, 404 if never started); ENDPOINTS `provider_me` (access `['user']`); `AuthUser.providerId` (set for drafts too); D-1.
**Do:**
1. Create `api/src/modules/providers/own-provider.service.ts`:
```ts
import { Injectable } from '@nestjs/common';
import type { OwnProvider } from '@fixit/contracts';
import type { AuthUser } from '../../common/auth/auth-user';
import { AppError } from '../../common/errors/app-error';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { OWN_SELECT, toOwnProvider } from './mappers';

/** The caller's own draft/listing id, from the token only (ARCH §6.3, D3). None → 404 ("never started"). */
export function requireProviderId(user: AuthUser): string {
  if (user.providerId === null) throw AppError.notFound('Provider');
  return user.providerId;
}

@Injectable()
export class OwnProviderService {
  constructor(private readonly prisma: PrismaService) {}

  /** GET /me/provider (S19, S23–S26, S28). */
  get(user: AuthUser): Promise<OwnProvider> {
    return this.load(requireProviderId(user));
  }

  /** Reads after a write's commit, so responses show the committed state. */
  async load(providerId: string): Promise<OwnProvider> {
    const row = await this.prisma.providerProfile.findUnique({ where: { id: providerId }, select: OWN_SELECT });
    if (row === null) throw AppError.notFound('Provider');
    return toOwnProvider(row);
  }
}
```
2. Create `api/src/modules/providers/own-provider.controller.ts`:
```ts
import { Controller, Get } from '@nestjs/common';
import { OwnProvider } from '@fixit/contracts';
import type { AuthUser } from '../../common/auth/auth-user';
import { CurrentUser } from '../../common/decorators/current-user';
import { Roles } from '../../common/decorators/roles';
import { respond } from '../../common/http/respond';
import { OwnProviderService } from './own-provider.service';

/** ARCH §3.3 routes under /me/provider (pause is M24). "My" ids come from the token only. */
@Controller('me/provider')
export class OwnProviderController {
  constructor(private readonly own: OwnProviderService) {}

  @Roles('user')
  @Get()
  async get(@CurrentUser() user: AuthUser): Promise<OwnProvider> {
    return respond(OwnProvider, await this.own.get(user));
  }
}
```
3. Create `api/src/modules/providers/providers.module.ts`:
```ts
import { Module } from '@nestjs/common';
import { NotificationsModule } from '../notifications/notifications.module';
import { BlobsService } from './blobs.service';
import { OwnProviderController } from './own-provider.controller';
import { OwnProviderService } from './own-provider.service';

/** ARCH §3.3 own listing + §3.3 file routes (D-1). Later tasks add services and controllers here. */
@Module({
  imports: [NotificationsModule],
  controllers: [OwnProviderController],
  providers: [OwnProviderService, BlobsService],
})
export class ProvidersModule {}
```
4. In `api/src/app.module.ts`: add `import { ProvidersModule } from './modules/providers/providers.module';` and add `ProvidersModule,` after `CatalogModule,` in `imports`.
5. In `api/test/matrix-fixtures.ts`, add to `matrixFixtures` (after `providers_reviews`):
```ts
  provider_me: () => ({}),
```
**Verify:** `VITEST_MAX_WORKERS=1 pnpm --filter @fixit/api test:int -- test/authz-matrix.int.test.ts` → `GET /me/provider`: anon 401, customer 200, otherCustomer 200, provider 200, otherProvider 200, admin 403, suspended 401. `pnpm format && VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git add -A && git commit -m "feat(api): GET /me/provider and providers module (M17-T13)"`

---

### T14 — `PUT /me/provider/onboarding/:step`
- [x] done
**Files:** `api/src/modules/providers/onboarding.service.ts`, `api/src/modules/providers/own-provider.controller.ts`, `api/src/modules/providers/providers.module.ts`, `api/test/matrix-fixtures.ts`
**Context:** F-15, A21, S19; ARCH §3.3 (U, email confirmed, draft only, published → 409 `already_in_state`); contracts `OnboardingStepParam`, `parseOnboardingBody`, `nextOnboardingStep`, `toFieldErrors`; mock `applyOnboardingStep`; D-3, D-4, D-8.
**Do:**
1. Create `api/src/modules/providers/onboarding.service.ts`:
```ts
import { Injectable } from '@nestjs/common';
import {
  nextOnboardingStep,
  OnboardingStepParam,
  parseOnboardingBody,
  toFieldErrors,
  type OnboardingBody,
  type OwnProvider,
} from '@fixit/contracts';
import { z } from 'zod';
import type { AuthUser } from '../../common/auth/auth-user';
import { AppError } from '../../common/errors/app-error';
import { Clock } from '../../infra/clock/clock';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { OwnProviderService } from './own-provider.service';
import { assertActiveCategory, lockProvider, refreshDerived, replaceAreas, replaceServices } from './provider.repo';

/** `:step` 1–4, else 404 (M11 D-3); the body schema depends on the step; a bad body → 400 with SPEC copy. */
function parseStep(stepRaw: string, raw: unknown): OnboardingBody {
  const step = OnboardingStepParam.safeParse(stepRaw);
  if (!step.success) throw AppError.notFound('Onboarding step');
  try {
    // safe: OnboardingStepParam only accepts the integers 1–4
    return parseOnboardingBody(step.data as OnboardingStepParam, raw);
  } catch (e) {
    if (e instanceof z.ZodError) throw AppError.validation(toFieldErrors(e));
    throw e;
  }
}

@Injectable()
export class OnboardingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: Clock,
    private readonly own: OwnProviderService,
  ) {}

  /** A21. Error order = the M11 mock (D-8). Step 1 creates the draft. */
  async saveStep(user: AuthUser, stepRaw: string, raw: unknown): Promise<OwnProvider> {
    const input = parseStep(stepRaw, raw);
    if (!user.emailConfirmed) throw AppError.rule('email_unconfirmed');
    const now = this.clock.now();
    const providerId = await this.prisma.$transaction(async (tx) => {
      let id = user.providerId;
      if (id === null) {
        if (input.step !== 1) throw AppError.rule('onboarding_incomplete');
        id = (await tx.providerProfile.create({ data: { userId: user.id, createdAt: now }, select: { id: true } })).id;
      }
      await lockProvider(tx, id);
      const p = await tx.providerProfile.findUniqueOrThrow({
        where: { id },
        select: { onboardingStep: true, onboardingComplete: true },
      });
      if (p.onboardingComplete) throw AppError.conflict('already_in_state');
      if (input.step > p.onboardingStep) throw AppError.rule('onboarding_incomplete');
      switch (input.step) {
        case 1:
          await tx.providerProfile.update({ where: { id }, data: input.body });
          break;
        case 2:
          await assertActiveCategory(tx, input.body.categoryId);
          await tx.providerProfile.update({ where: { id }, data: { categoryId: input.body.categoryId } });
          break;
        case 3:
          await replaceServices(tx, id, input.body.services, now);
          break;
        case 4:
          await replaceAreas(tx, id, input.body);
          break;
      }
      await tx.providerProfile.update({
        where: { id },
        data: { onboardingStep: nextOnboardingStep(p.onboardingStep, input.step) },
      });
      await refreshDerived(tx, id);
      return id;
    });
    return this.own.load(providerId);
  }
}
```
2. In `own-provider.controller.ts`: change the Nest import to `import { Body, Controller, Get, Param, Put } from '@nestjs/common';`, add `import { OnboardingService } from './onboarding.service';`, change the constructor to
```ts
  constructor(
    private readonly own: OwnProviderService,
    private readonly onboarding: OnboardingService,
  ) {}
```
   and add the route:
```ts
  /** A21. `:step` and the body are parsed in the service (the body schema depends on the step). */
  @Roles('user')
  @Put('onboarding/:step')
  async saveStep(
    @CurrentUser() user: AuthUser,
    @Param('step') step: string,
    @Body() body: unknown,
  ): Promise<OwnProvider> {
    return respond(OwnProvider, await this.onboarding.saveStep(user, step, body));
  }
```
3. In `providers.module.ts`: import `OnboardingService` and add it to `providers`.
4. In `api/test/matrix-fixtures.ts` add:
```ts
  provider_onboarding_save: () => ({
    params: { step: '1' },
    body: { businessName: 'Matrix Draft', bio: 'Matrix draft bio, long enough to pass validation.', yearsExperience: 3 },
  }),
```
**Verify:** matrix (`VITEST_MAX_WORKERS=1 pnpm --filter @fixit/api test:int -- test/authz-matrix.int.test.ts`) → `PUT /me/provider/onboarding/:step`: anon 401, customer 200, otherCustomer 200, provider 409 (accepted: rule 4xx), otherProvider 409, admin 403, suspended 401. `pnpm format && VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git add -A && git commit -m "feat(api): onboarding step save (M17-T14)"`

---

### T15 — `POST /me/provider/publish`
- [x] done
**Files:** `api/src/modules/providers/onboarding.service.ts`, `api/src/modules/providers/own-provider.controller.ts`, `api/test/matrix-fixtures.ts`
**Context:** F-15, A22, BR-01, BR-23; ARCH §3.3 (U, steps 1–4 valid, mobile set); mock `publishDraft`; contracts `OnboardingStep1Body`, `ONBOARDING_STEPS`; D-8; milestone AC7.
**Do:**
1. In `onboarding.service.ts`, add `OnboardingStep1Body` and `ONBOARDING_STEPS` to the contracts import, `import { requireProviderId } from './own-provider.service';` (merge with the existing import), and add the method:
```ts
  /** A22. Error order = the M11 mock (D-8). Listed from now on (BR-01), status not_submitted. */
  async publish(user: AuthUser): Promise<OwnProvider> {
    const id = requireProviderId(user);
    const now = this.clock.now();
    await this.prisma.$transaction(async (tx) => {
      await lockProvider(tx, id);
      const p = await tx.providerProfile.findUniqueOrThrow({
        where: { id },
        select: {
          onboardingStep: true,
          onboardingComplete: true,
          businessName: true,
          bio: true,
          yearsExperience: true,
          categoryId: true,
          user: { select: { mobile: true, emailConfirmedAt: true } },
          _count: { select: { services: true } },
          areas: { where: { isBase: true }, select: { townId: true } },
        },
      });
      if (p.onboardingComplete) throw AppError.conflict('already_in_state');
      if (p.user.emailConfirmedAt === null) throw AppError.rule('email_unconfirmed');
      const step1Ok = OnboardingStep1Body.safeParse({
        businessName: p.businessName,
        bio: p.bio,
        yearsExperience: p.yearsExperience,
      }).success;
      if (
        p.onboardingStep < ONBOARDING_STEPS ||
        !step1Ok ||
        p.categoryId === null ||
        p._count.services === 0 ||
        p.areas.length === 0
      )
        throw AppError.rule('onboarding_incomplete');
      if (p.user.mobile === null) throw AppError.rule('mobile_missing');
      await tx.providerProfile.update({
        where: { id },
        data: { onboardingComplete: true, onboardingStep: ONBOARDING_STEPS, publishedAt: now },
      });
      await refreshDerived(tx, id);
    });
    return this.own.load(id);
  }
```
2. In `own-provider.controller.ts`: add `HttpCode, Post` to the Nest import and the route:
```ts
  @Roles('user')
  @Post('publish')
  @HttpCode(200)
  async publish(@CurrentUser() user: AuthUser): Promise<OwnProvider> {
    return respond(OwnProvider, await this.onboarding.publish(user));
  }
```
3. Matrix row: `provider_publish: () => ({}),`
**Verify:** matrix → `POST /me/provider/publish`: customer/otherCustomer 422 (`onboarding_incomplete`, drafts at step 2), provider/otherProvider 409, admin 403, anon/suspended 401. `pnpm format && VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git add -A && git commit -m "feat(api): publish listing (M17-T15)"`

---

### T16 — `POST /me/provider/services`
- [x] done
**Files:** `api/src/modules/providers/services.service.ts`, `api/src/modules/providers/own-provider.controller.ts`, `api/src/modules/providers/providers.module.ts`, `api/test/matrix-fixtures.ts`
**Context:** F-20, A24, S23, BR-09/10/14; ARCH §3.3 (P, ≤ 20, unique name), §7.7; mock `createService`; contracts `ServiceBody`, `SERVICES_MAX`, `serviceNameKey`; D-3, D-4, D-7.
**Do:**
1. Create `api/src/modules/providers/services.service.ts`:
```ts
import { Injectable } from '@nestjs/common';
import { SERVICES_MAX, serviceNameKey, type Service, type ServiceBody } from '@fixit/contracts';
import type { AuthUser } from '../../common/auth/auth-user';
import { AppError } from '../../common/errors/app-error';
import { Clock } from '../../infra/clock/clock';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { SERVICE_SELECT, toService } from './mappers';
import { requireProviderId } from './own-provider.service';
import { lockProvider, refreshDerived } from './provider.repo';

@Injectable()
export class ServicesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: Clock,
  ) {}

  /** A24 add. ≤ 20 (422 services_max), unique case-insensitive name (409 service_name_taken), BR-10 recomputed. */
  async create(user: AuthUser, body: ServiceBody): Promise<Service> {
    const providerId = requireProviderId(user);
    const now = this.clock.now();
    const row = await this.prisma.$transaction(async (tx) => {
      await lockProvider(tx, providerId);
      if ((await tx.service.count({ where: { providerId } })) >= SERVICES_MAX) throw AppError.rule('services_max');
      const nameKey = serviceNameKey(body.name);
      if ((await tx.service.count({ where: { providerId, nameKey } })) > 0) throw AppError.conflict('service_name_taken');
      const s = await tx.service.create({
        data: { providerId, name: body.name, nameKey, price: body.price, unit: body.unit, createdAt: now },
        select: SERVICE_SELECT,
      });
      await refreshDerived(tx, providerId);
      return s;
    });
    return toService(row);
  }
}
```
2. In `own-provider.controller.ts`: add `import { Service, ServiceBody } from '@fixit/contracts';` (merge into the existing contracts import), `import { ZBody } from '../../common/decorators/zod';`, `import { ServicesService } from './services.service';`, add `private readonly services: ServicesService,` to the constructor, and the route:
```ts
  @Roles('provider')
  @Post('services')
  @HttpCode(200)
  async createService(@CurrentUser() user: AuthUser, @ZBody(ServiceBody) body: ServiceBody): Promise<Service> {
    return respond(Service, await this.services.create(user, body));
  }
```
3. `providers.module.ts`: add `ServicesService` to `providers`.
4. Matrix row (add `import { randomUUID } from 'node:crypto';` is already there):
```ts
  provider_service_create: () => ({
    body: { name: `Matrix service ${randomUUID().slice(0, 8)}`, price: 1500, unit: 'per_visit' },
  }),
```
**Verify:** matrix → `POST /me/provider/services`: provider 200 (or 422 if L1 reached 20), otherProvider 200, customer/otherCustomer/admin 403, anon/suspended 401. `pnpm format && VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git add -A && git commit -m "feat(api): add service with starting price recompute (M17-T16)"`

---

### T17 — `PATCH /me/provider/services/:id`
- [x] done
**Files:** `api/src/modules/providers/services.service.ts`, `api/src/modules/providers/own-provider.controller.ts`, `api/test/matrix-fixtures.ts`
**Context:** A24, S23; ARCH §3.3 (`service.providerId = mine`, other → 404); mock `updateService`; decision 009 §5 (malformed id → 404, same as unknown).
**Do:**
1. In `services.service.ts` add `Id` to the contracts import and the method:
```ts
  /** A24 edit. Another provider's, unknown or malformed id → 404 (owner in the where). */
  async update(user: AuthUser, serviceId: string, body: ServiceBody): Promise<Service> {
    const providerId = requireProviderId(user);
    if (!Id.safeParse(serviceId).success) throw AppError.notFound('Service');
    const row = await this.prisma.$transaction(async (tx) => {
      await lockProvider(tx, providerId);
      if ((await tx.service.count({ where: { id: serviceId, providerId } })) === 0) throw AppError.notFound('Service');
      const nameKey = serviceNameKey(body.name);
      if ((await tx.service.count({ where: { providerId, nameKey, NOT: { id: serviceId } } })) > 0)
        throw AppError.conflict('service_name_taken');
      const s = await tx.service.update({
        where: { id: serviceId },
        data: { name: body.name, nameKey, price: body.price, unit: body.unit },
        select: SERVICE_SELECT,
      });
      await refreshDerived(tx, providerId);
      return s;
    });
    return toService(row);
  }
```
2. Controller: add `Patch` to the Nest import and:
```ts
  @Roles('provider')
  @Patch('services/:id')
  async updateService(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @ZBody(ServiceBody) body: ServiceBody,
  ): Promise<Service> {
    return respond(Service, await this.services.update(user, id, body));
  }
```
3. Matrix row:
```ts
  provider_service_update: async (w) => ({
    params: { id: await w.mintService() },
    body: { name: `Matrix edit ${randomUUID().slice(0, 8)}`, price: 2000, unit: 'per_hour' },
  }),
```
**Verify:** matrix → `PATCH /me/provider/services/:id`: provider 200, otherProvider 404, customer/otherCustomer/admin 403, anon/suspended 401. `pnpm format && VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git add -A && git commit -m "feat(api): edit service (M17-T17)"`

---

### T18 — `DELETE /me/provider/services/:id`
- [x] done
**Files:** `api/src/modules/providers/services.service.ts`, `api/src/modules/providers/own-provider.controller.ts`, `api/test/matrix-fixtures.ts`
**Context:** A24, S23.E2 (`You need at least one service.` = rule `services_min`); mock `deleteService` (404 before 422); BR-14.
**Do:**
1. In `services.service.ts` add:
```ts
  /** A24 delete. 404 when not mine; the last service → 422 services_min (BR-14). */
  async remove(user: AuthUser, serviceId: string): Promise<void> {
    const providerId = requireProviderId(user);
    if (!Id.safeParse(serviceId).success) throw AppError.notFound('Service');
    await this.prisma.$transaction(async (tx) => {
      await lockProvider(tx, providerId);
      if ((await tx.service.count({ where: { id: serviceId, providerId } })) === 0) throw AppError.notFound('Service');
      if ((await tx.service.count({ where: { providerId } })) <= 1) throw AppError.rule('services_min');
      await tx.service.delete({ where: { id: serviceId } });
      await refreshDerived(tx, providerId);
    });
  }
```
2. Controller: add `Delete` to the Nest import and:
```ts
  @Roles('provider')
  @Delete('services/:id')
  @HttpCode(204)
  async deleteService(@CurrentUser() user: AuthUser, @Param('id') id: string): Promise<void> {
    await this.services.remove(user, id);
  }
```
3. Matrix row: `provider_service_delete: async (w) => ({ params: { id: await w.mintService() } }),`
**Verify:** matrix → `DELETE /me/provider/services/:id`: provider 204, otherProvider 404, customer/otherCustomer/admin 403, anon/suspended 401. `pnpm format && VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git add -A && git commit -m "feat(api): delete service (M17-T18)"`

---

### T19 — `PUT /me/provider/areas`
- [x] done
**Files:** `api/src/modules/providers/listing.service.ts`, `api/src/modules/providers/own-provider.controller.ts`, `api/src/modules/providers/providers.module.ts`, `api/test/matrix-fixtures.ts`
**Context:** F-20, A25, S25, BR-04, BR-14; ARCH §3.3 (P, base + ≤ 9); contracts `AreasBody` (transform drops duplicates and the base from others); `replaceAreas` (T6); D-7.
**Do:**
1. Create `api/src/modules/providers/listing.service.ts`:
```ts
import { Injectable } from '@nestjs/common';
import type { AreasBody, OwnProvider } from '@fixit/contracts';
import type { AuthUser } from '../../common/auth/auth-user';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { OwnProviderService, requireProviderId } from './own-provider.service';
import { lockProvider, replaceAreas } from './provider.repo';

/** S24 business details (A23) and S25 service areas (A25) of a published listing. */
@Injectable()
export class ListingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly own: OwnProviderService,
  ) {}

  /** A25. Search matching (BR-04) changes with the commit. */
  async updateAreas(user: AuthUser, body: AreasBody): Promise<OwnProvider> {
    const id = requireProviderId(user);
    await this.prisma.$transaction(async (tx) => {
      await lockProvider(tx, id);
      await replaceAreas(tx, id, body);
    });
    return this.own.load(id);
  }
}
```
2. Controller: add `AreasBody` to the contracts import, `import { ListingService } from './listing.service';`, `private readonly listing: ListingService,` to the constructor, and:
```ts
  @Roles('provider')
  @Put('areas')
  async updateAreas(@CurrentUser() user: AuthUser, @ZBody(AreasBody) body: AreasBody): Promise<OwnProvider> {
    return respond(OwnProvider, await this.listing.updateAreas(user, body));
  }
```
3. `providers.module.ts`: add `ListingService`.
4. Matrix row: `provider_areas_put: () => ({ body: { baseTownId: 'colombo', otherTownIds: ['dehiwala-mount-lavinia'] } }),`
**Verify:** matrix → `PUT /me/provider/areas`: provider/otherProvider 200, customer/otherCustomer/admin 403, anon/suspended 401. `pnpm format && VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git add -A && git commit -m "feat(api): save service areas (M17-T19)"`

---

### T20 — `PATCH /me/provider/business` with BR-21 re-verification
- [x] done
**Files:** `api/src/modules/providers/listing.service.ts`, `api/src/modules/providers/own-provider.controller.ts`, `api/test/matrix-fixtures.ts`
**Context:** F-20, A23, S24, BR-21, decision 006; ARCH §3.3; contracts `UpdateBusinessBody`, `UpdateBusinessResult`, `reverificationFor`; `requeueForReverification` (T7); `NotificationsService.badgeRemoved` (T10); mock `updateBusiness`; D-3, D-13; milestone AC5.
**Do:**
1. In `listing.service.ts`: add `import { Clock } from '../../infra/clock/clock';` and `import { NotificationsService } from '../notifications/notifications.service';`, change the constructor to
```ts
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: Clock,
    private readonly own: OwnProviderService,
    private readonly notifications: NotificationsService,
  ) {}
```
   change the contracts import to `import { reverificationFor, type AreasBody, type OwnProvider, type ReverificationReason, type UpdateBusinessBody, type UpdateBusinessResult } from '@fixit/contracts';`, change the repo import to `import { assertActiveCategory, lockProvider, refreshDerived, replaceAreas } from './provider.repo';`, add `import { requeueForReverification } from './verification.repo';`, and add:
```ts
  /** A23. BR-21 only from verified (decision 006); everything in one transaction; email after commit (D-13). */
  async updateBusiness(user: AuthUser, body: UpdateBusinessBody): Promise<UpdateBusinessResult> {
    const id = requireProviderId(user);
    const now = this.clock.now();
    const reason = await this.prisma.$transaction(async (tx): Promise<ReverificationReason | null> => {
      await lockProvider(tx, id);
      await assertActiveCategory(tx, body.categoryId);
      const p = await tx.providerProfile.findUniqueOrThrow({
        where: { id },
        select: { businessName: true, categoryId: true, verificationStatus: true },
      });
      const r = reverificationFor({
        status: p.verificationStatus,
        before: { businessName: p.businessName, categoryId: p.categoryId },
        after: body,
      });
      await tx.providerProfile.update({
        where: { id },
        data: {
          businessName: body.businessName,
          bio: body.bio,
          yearsExperience: body.yearsExperience,
          categoryId: body.categoryId,
        },
      });
      if (r !== null) await requeueForReverification(tx, id, r, now);
      await refreshDerived(tx, id);
      return r;
    });
    if (reason !== null) {
      const owner = await this.prisma.user.findUniqueOrThrow({
        where: { id: user.id },
        select: { email: true, fullName: true },
      });
      await this.notifications.badgeRemoved(owner, reason);
    }
    return { provider: await this.own.load(id), reverification: reason };
  }
```
2. Controller: add `UpdateBusinessBody, UpdateBusinessResult` to the contracts import and:
```ts
  @Roles('provider')
  @Patch('business')
  async updateBusiness(
    @CurrentUser() user: AuthUser,
    @ZBody(UpdateBusinessBody) body: UpdateBusinessBody,
  ): Promise<UpdateBusinessResult> {
    return respond(UpdateBusinessResult, await this.listing.updateBusiness(user, body));
  }
```
3. Matrix row (L1/L2 are not verified, so no requeue happens in the matrix):
```ts
  provider_business_update: () => ({
    body: {
      businessName: 'Matrix Plumbing Co',
      bio: 'Matrix test listing with a bio long enough to pass.',
      yearsExperience: 5,
      categoryId: 'plumbing',
    },
  }),
```
**Verify:** matrix → `PATCH /me/provider/business`: provider/otherProvider 200, customer/otherCustomer/admin 403, anon/suspended 401. `pnpm format && VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git add -A && git commit -m "feat(api): edit business details with BR-21 re-verification (M17-T20)"`

---

### T21 — `PUT /me/provider/photo`
- [x] done
**Files:** `api/src/modules/providers/photo.service.ts`, `api/src/modules/providers/own-provider.controller.ts`, `api/src/modules/providers/providers.module.ts`, `api/test/matrix-fixtures.ts`
**Context:** A26, S19 step 5, S24 photo card; ARCH §3.3 (U, has draft or listing, JPG/PNG/WebP ≤ 5 MB ≥ 400×400), §7.8; `UploadPipe`, `UPLOAD_MULTER_OPTIONS` (T4); `BlobsService` (T11); contracts `PhotoResult`; D-5, D-6.
**Do:**
1. Create `api/src/modules/providers/photo.service.ts`:
```ts
import { Injectable } from '@nestjs/common';
import type { PhotoResult } from '@fixit/contracts';
import type { AuthUser } from '../../common/auth/auth-user';
import type { CheckedUpload } from '../../common/pipes/upload.pipe';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { BlobsService, newPhotoKey, photoStorageKey } from './blobs.service';
import { photoUrlOf } from './mappers';
import { requireProviderId } from './own-provider.service';
import { lockProvider } from './provider.repo';

@Injectable()
export class PhotoService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly blobs: BlobsService,
  ) {}

  /** A26 upload/replace (draft or listing). The old blob goes after commit (D-6). */
  async put(user: AuthUser, file: CheckedUpload): Promise<PhotoResult> {
    const id = requireProviderId(user);
    const photoKey = newPhotoKey(file.ext);
    const old = await this.blobs.withNewBlob(photoStorageKey(id, photoKey), file.buffer, file.mimeType, () =>
      this.prisma.$transaction(async (tx) => {
        await lockProvider(tx, id);
        const p = await tx.providerProfile.findUniqueOrThrow({ where: { id }, select: { photoKey: true } });
        await tx.providerProfile.update({ where: { id }, data: { photoKey } });
        return p.photoKey;
      }),
    );
    if (old !== null) await this.blobs.discard([photoStorageKey(id, old)]);
    return { photoUrl: photoUrlOf(photoKey) };
  }
}
```
2. Controller: change the Nest import to include `UploadedFile, UseInterceptors`; add `import { FileInterceptor } from '@nestjs/platform-express';`, `import { UPLOAD_MULTER_OPTIONS, UploadPipe, type CheckedUpload } from '../../common/pipes/upload.pipe';`, `PhotoResult` to the contracts import, `import { PhotoService } from './photo.service';`, `private readonly photos: PhotoService,` to the constructor, and:
```ts
  /** A26. Multer (413) and UploadPipe (400/415) run before the handler (D-5). */
  @Roles('user')
  @Put('photo')
  @UseInterceptors(FileInterceptor('file', UPLOAD_MULTER_OPTIONS))
  async putPhoto(
    @CurrentUser() user: AuthUser,
    @UploadedFile(new UploadPipe('photo')) file: CheckedUpload,
  ): Promise<PhotoResult> {
    return respond(PhotoResult, await this.photos.put(user, file));
  }
```
3. `providers.module.ts`: add `PhotoService`.
4. Matrix fixtures: add `import { solidPng } from './files';` and the row:
```ts
  provider_photo_put: () => ({
    upload: { field: 'file', buffer: solidPng(400, 400), filename: 'photo.png', contentType: 'image/png' },
  }),
```
**Verify:** matrix → `PUT /me/provider/photo`: customer/otherCustomer (drafts) 200, provider/otherProvider 200, admin 403, anon/suspended 401. `pnpm format && VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git add -A && git commit -m "feat(api): upload profile photo (M17-T21)"`

---

### T22 — `DELETE /me/provider/photo`
- [x] done
**Files:** `api/src/modules/providers/photo.service.ts`, `api/src/modules/providers/own-provider.controller.ts`, `api/test/matrix-fixtures.ts`
**Context:** A26, S24 `Remove your photo?`; ARCH §3.3 (U, has draft or listing); D-6.
**Do:**
1. In `photo.service.ts` add:
```ts
  /** A26 remove. Idempotent: no photo → 204 as well. */
  async remove(user: AuthUser): Promise<void> {
    const id = requireProviderId(user);
    const old = await this.prisma.$transaction(async (tx) => {
      await lockProvider(tx, id);
      const p = await tx.providerProfile.findUniqueOrThrow({ where: { id }, select: { photoKey: true } });
      await tx.providerProfile.update({ where: { id }, data: { photoKey: null } });
      return p.photoKey;
    });
    if (old !== null) await this.blobs.discard([photoStorageKey(id, old)]);
  }
```
2. Controller:
```ts
  @Roles('user')
  @Delete('photo')
  @HttpCode(204)
  async deletePhoto(@CurrentUser() user: AuthUser): Promise<void> {
    await this.photos.remove(user);
  }
```
3. Matrix row: `provider_photo_delete: () => ({}),`
**Verify:** matrix → `DELETE /me/provider/photo`: customer/otherCustomer/provider/otherProvider 204, admin 403, anon/suspended 401. `pnpm format && VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git add -A && git commit -m "feat(api): remove profile photo (M17-T22)"`

---

### T23 — `GET /files/photos/:key`
- [x] done
**Files:** `api/src/modules/providers/photo.service.ts`, `api/src/modules/providers/files.controller.ts`, `api/src/modules/providers/providers.module.ts`, `api/test/matrix-fixtures.ts`
**Context:** ARCH §3.3 (Pub, image, long cache), §7.8 (private bucket, served via /api/files); milestone notes "Photos are public via `/api/files/photos/:key` (long cache)"; mock `files_photo` (only keys a provider holds); D-6, D-9; Nest `StreamableFile` options `{ type, length }`.
**Do:**
1. In `photo.service.ts` add imports `import { AppError } from '../../common/errors/app-error';`, `import { StorageService, type StoredFile } from '../../infra/storage/storage.service';`, add `PHOTO_KEY` to the `./blobs.service` import, add `private readonly storage: StorageService,` to the constructor, and add:
```ts
  /** GET /files/photos/:key — only a key some provider (draft or listing) currently holds; else 404. */
  async open(photoKey: string): Promise<StoredFile> {
    if (!PHOTO_KEY.test(photoKey)) throw AppError.notFound('Photo');
    const p = await this.prisma.providerProfile.findFirst({ where: { photoKey }, select: { id: true } });
    if (p === null) throw AppError.notFound('Photo');
    const file = await this.storage.get(photoStorageKey(p.id, photoKey));
    if (file === null) throw AppError.notFound('Photo');
    return file;
  }
```
2. Create `api/src/modules/providers/files.controller.ts`:
```ts
import { Controller, Get, Param, Res, StreamableFile } from '@nestjs/common';
import type { Response } from 'express';
import { Public } from '../../common/decorators/public';
import { PhotoService } from './photo.service';

/** ARCH §3.3 file routes: storage is private, everything is streamed through the API (D12). */
@Controller('files')
export class FilesController {
  constructor(private readonly photos: PhotoService) {}

  /** Public; the key changes on every upload, so the response can be cached forever. */
  @Public()
  @Get('photos/:key')
  async photo(@Param('key') key: string, @Res({ passthrough: true }) res: Response): Promise<StreamableFile> {
    const file = await this.photos.open(key);
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    return new StreamableFile(file.body, { type: file.contentType, length: file.size });
  }
}
```
3. `providers.module.ts`: add `FilesController` to `controllers` (import it).
4. Matrix row: `files_photo: async (w) => ({ params: { key: await w.mintPhoto() } }),`
**Verify:** matrix → `GET /files/photos/:key`: every persona 200 (public: never 401/403). Then `cd apps/api && pnpm build && cd ../..` succeeds. `pnpm format && VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git add -A && git commit -m "feat(api): serve profile photos (M17-T23)"`

---

### T24 — `GET /me/provider/dashboard`
- [x] done
**Files:** `api/src/modules/providers/dashboard.service.ts`, `api/src/modules/providers/own-provider.controller.ts`, `api/src/modules/providers/providers.module.ts`, `api/test/matrix-fixtures.ts`
**Context:** F-17, S20.E6, L3; ARCH §3.3 (P, self); contracts `dashboardStats` (D-2 accepted = every Accepted; completed this month in Colombo time), `ProviderDashboard` (`checklist: null` until M24); mock `provider_dashboard`; D-12; milestone AC6.
**Do:**
1. Create `api/src/modules/providers/dashboard.service.ts`:
```ts
import { Injectable } from '@nestjs/common';
import { dashboardStats, type ProviderDashboard } from '@fixit/contracts';
import type { AuthUser } from '../../common/auth/auth-user';
import { Clock } from '../../infra/clock/clock';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { SERVICE_SELECT, toService } from './mappers';
import { requireProviderId } from './own-provider.service';
import { SERVICES_ORDER } from './provider.repo';

@Injectable()
export class DashboardService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: Clock,
  ) {}

  /** S20 stat tiles from the provider's own request rows (D-12). F-21 checklist stays null until M24. */
  async get(user: AuthUser): Promise<ProviderDashboard> {
    const id = requireProviderId(user);
    const now = this.clock.now();
    const [p, rows] = await this.prisma.$transaction([
      this.prisma.providerProfile.findUniqueOrThrow({
        where: { id },
        select: { ratingAvg: true, reviewCount: true, services: { select: SERVICE_SELECT, orderBy: SERVICES_ORDER } },
      }),
      this.prisma.serviceRequest.findMany({
        where: { providerId: id },
        select: { status: true, completedAt: true, expiresAt: true },
      }),
    ]);
    const records = rows.map((r) => ({
      status: r.status === 'pending' && r.expiresAt <= now ? ('expired' as const) : r.status,
      completedAt: r.completedAt?.toISOString() ?? null,
    }));
    return {
      stats: dashboardStats(records, { rating: p.ratingAvg, count: p.reviewCount }, now),
      services: p.services.map(toService),
      checklist: null,
    };
  }
}
```
2. Controller: add `ProviderDashboard` to the contracts import, `import { DashboardService } from './dashboard.service';`, `private readonly dashboard: DashboardService,` to the constructor, and:
```ts
  @Roles('provider')
  @Get('dashboard')
  async getDashboard(@CurrentUser() user: AuthUser): Promise<ProviderDashboard> {
    return respond(ProviderDashboard, await this.dashboard.get(user));
  }
```
3. `providers.module.ts`: add `DashboardService`.
4. Matrix row: `provider_dashboard: () => ({}),`
**Verify:** matrix → `GET /me/provider/dashboard`: provider/otherProvider 200, customer/otherCustomer/admin 403, anon/suspended 401. `pnpm format && VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git add -A && git commit -m "feat(api): provider dashboard stats (M17-T24)"`

---

### T25 — `GET /me/provider/verification`
- [x] done
**Files:** `api/src/modules/providers/verification.service.ts`, `api/src/modules/providers/verification.controller.ts`, `api/src/modules/providers/providers.module.ts`, `api/test/matrix-fixtures.ts`
**Context:** F-16, S26; ARCH §3.3 (P, self); contracts `VerificationState` (documents: staged while editable, else the latest submission's; `rejectionReason` = latest rejected attempt while rejected); mock `verificationStateOf`; `toVerificationState`, `DOC_SELECT` (T9).
**Do:**
1. Create `api/src/modules/providers/verification.service.ts`:
```ts
import { Injectable } from '@nestjs/common';
import { isVerificationEditable, type VerificationState } from '@fixit/contracts';
import type { AuthUser } from '../../common/auth/auth-user';
import { AppError } from '../../common/errors/app-error';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { DOC_SELECT, toVerificationState } from './mappers';
import { requireProviderId } from './own-provider.service';

/** S26 (F-16, BR-17, BR-18) and the private document stream (BR-17, D-9). */
@Injectable()
export class VerificationService {
  constructor(private readonly prisma: PrismaService) {}

  get(user: AuthUser): Promise<VerificationState> {
    return this.state(requireProviderId(user));
  }

  async state(providerId: string): Promise<VerificationState> {
    const p = await this.prisma.providerProfile.findUnique({
      where: { id: providerId },
      select: {
        verificationStatus: true,
        verifiedAt: true,
        submissions: {
          orderBy: { attempt: 'desc' },
          select: { status: true, rejectionReason: true, documents: { select: DOC_SELECT } },
        },
      },
    });
    if (p === null) throw AppError.notFound('Provider');
    const docs = isVerificationEditable(p.verificationStatus)
      ? await this.prisma.verificationDocument.findMany({ where: { providerId, submissionId: null }, select: DOC_SELECT })
      : (p.submissions[0]?.documents ?? []);
    const rejected = p.submissions.find((s) => s.status === 'rejected');
    return toVerificationState(
      { verificationStatus: p.verificationStatus, verifiedAt: p.verifiedAt, rejectionReason: rejected?.rejectionReason ?? null },
      docs,
    );
  }
}
```
2. Create `api/src/modules/providers/verification.controller.ts`:
```ts
import { Controller, Get } from '@nestjs/common';
import { VerificationState } from '@fixit/contracts';
import type { AuthUser } from '../../common/auth/auth-user';
import { CurrentUser } from '../../common/decorators/current-user';
import { Roles } from '../../common/decorators/roles';
import { respond } from '../../common/http/respond';
import { VerificationService } from './verification.service';

/** ARCH §3.3 verification routes (S26). */
@Controller('me/provider/verification')
export class VerificationController {
  constructor(private readonly verification: VerificationService) {}

  @Roles('provider')
  @Get()
  async get(@CurrentUser() user: AuthUser): Promise<VerificationState> {
    return respond(VerificationState, await this.verification.get(user));
  }
}
```
3. `providers.module.ts`: add `VerificationController` to `controllers` and `VerificationService` to `providers`.
4. Matrix row: `verification_get: () => ({}),`
**Verify:** matrix → `GET /me/provider/verification`: provider/otherProvider 200, customer/otherCustomer/admin 403, anon/suspended 401. `pnpm format && VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git add -A && git commit -m "feat(api): verification state (M17-T25)"`

---

### T26 — `POST /me/provider/verification/documents`
- [x] done
**Files:** `api/src/modules/providers/verification.service.ts`, `api/src/modules/providers/verification.controller.ts`, `api/test/matrix-fixtures.ts`
**Context:** S26.E1, BR-17; ARCH §3.3 (P, status not_submitted|rejected, JPG/PNG/PDF ≤ 5 MB, multipart `file` + `type`); contracts `DocumentUploadFields`, `DocumentMeta`; mock `stageDocument` (replaces a staged doc of the same type); D-5, D-6, D-8.
**Do:**
1. In `verification.service.ts`: add `import { Clock } from '../../infra/clock/clock';`, `import { BlobsService, newDocumentStorageKey } from './blobs.service';`, change the constructor to
```ts
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: Clock,
    private readonly blobs: BlobsService,
  ) {}
```
   add `type DocumentMeta, type DocumentType` to the contracts import, `import type { CheckedUpload } from '../../common/pipes/upload.pipe';`, `toDocumentMeta` to the `./mappers` import, `import { lockProvider } from './provider.repo';`, and the method:
```ts
  /** S26.E1: stages a document; replaces a staged one of the same type. Not editable → 422 (D-8). */
  async upload(user: AuthUser, type: DocumentType, file: CheckedUpload): Promise<DocumentMeta> {
    const id = requireProviderId(user);
    const key = newDocumentStorageKey(id, file.ext);
    const now = this.clock.now();
    const { doc, replacedKeys } = await this.blobs.withNewBlob(key, file.buffer, file.mimeType, () =>
      this.prisma.$transaction(async (tx) => {
        await lockProvider(tx, id);
        const p = await tx.providerProfile.findUniqueOrThrow({ where: { id }, select: { verificationStatus: true } });
        if (!isVerificationEditable(p.verificationStatus)) throw AppError.rule('verification_not_editable');
        const old = await tx.verificationDocument.findMany({
          where: { providerId: id, submissionId: null, type },
          select: { id: true, storageKey: true },
        });
        await tx.verificationDocument.deleteMany({ where: { id: { in: old.map((o) => o.id) } } });
        const created = await tx.verificationDocument.create({
          data: {
            providerId: id,
            type,
            storageKey: key,
            fileName: file.fileName,
            mimeType: file.mimeType,
            sizeBytes: file.sizeBytes,
            createdAt: now,
          },
          select: DOC_SELECT,
        });
        return { doc: created, replacedKeys: old.map((o) => o.storageKey) };
      }),
    );
    await this.blobs.discardUnreferencedDocuments(replacedKeys);
    return toDocumentMeta(doc);
  }
```
2. Controller: change the Nest import to `import { Controller, Get, HttpCode, Post, UploadedFile, UseInterceptors } from '@nestjs/common';`, add `import { FileInterceptor } from '@nestjs/platform-express';`, `DocumentMeta, DocumentUploadFields, type DocumentType` to the contracts import, `import { ZBody } from '../../common/decorators/zod';`, `import { UPLOAD_MULTER_OPTIONS, UploadPipe, type CheckedUpload } from '../../common/pipes/upload.pipe';`, and:
```ts
  /** S26.E1: multipart `type` + `file`. Multer (413) and UploadPipe (400/415) run first (D-5). */
  @Roles('provider')
  @Post('documents')
  @HttpCode(200)
  @UseInterceptors(FileInterceptor('file', UPLOAD_MULTER_OPTIONS))
  async upload(
    @CurrentUser() user: AuthUser,
    @ZBody(DocumentUploadFields) fields: { type: DocumentType },
    @UploadedFile(new UploadPipe('document')) file: CheckedUpload,
  ): Promise<DocumentMeta> {
    return respond(DocumentMeta, await this.verification.upload(user, fields.type, file));
  }
```
3. Matrix row:
```ts
  verification_document_upload: () => ({
    fields: { type: 'nic_front' },
    upload: { field: 'file', buffer: solidPng(400, 400), filename: 'nic-front.png', contentType: 'image/png' },
  }),
```
**Verify:** matrix → `POST /me/provider/verification/documents`: provider/otherProvider 200, customer/otherCustomer/admin 403, anon/suspended 401. `pnpm format && VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git add -A && git commit -m "feat(api): upload verification documents (M17-T26)"`

---

### T27 — `DELETE /me/provider/verification/documents/:id`
- [x] done
**Files:** `api/src/modules/providers/verification.service.ts`, `api/src/modules/providers/verification.controller.ts`, `api/test/matrix-fixtures.ts`
**Context:** S26.E1 `Remove`; ARCH §3.3 (staged doc of mine); D-10 (owner `resource_provider`); mock `unstageDocument` (404 first, then 422); D-6.
**Do:**
1. In `verification.service.ts`: add `Id` to the contracts import and:
```ts
  /** S26.E1 remove: only my staged document (else 404), only while editable (else 422). */
  async unstage(user: AuthUser, docId: string): Promise<void> {
    const id = requireProviderId(user);
    if (!Id.safeParse(docId).success) throw AppError.notFound('Document');
    const key = await this.prisma.$transaction(async (tx) => {
      await lockProvider(tx, id);
      const doc = await tx.verificationDocument.findFirst({
        where: { id: docId, providerId: id, submissionId: null },
        select: { storageKey: true },
      });
      if (doc === null) throw AppError.notFound('Document');
      const p = await tx.providerProfile.findUniqueOrThrow({ where: { id }, select: { verificationStatus: true } });
      if (!isVerificationEditable(p.verificationStatus)) throw AppError.rule('verification_not_editable');
      await tx.verificationDocument.delete({ where: { id: docId } });
      return doc.storageKey;
    });
    await this.blobs.discardUnreferencedDocuments([key]);
  }
```
2. Controller: add `Delete, Param` to the Nest import and:
```ts
  @Roles('provider')
  @Delete('documents/:id')
  @HttpCode(204)
  async unstage(@CurrentUser() user: AuthUser, @Param('id') id: string): Promise<void> {
    await this.verification.unstage(user, id);
  }
```
3. Matrix row: `verification_document_delete: async (w) => ({ params: { id: await w.mintDocument() } }),`
**Verify:** matrix → `DELETE /me/provider/verification/documents/:id`: provider 204, otherProvider 404, customer/otherCustomer/admin 403, anon/suspended 401. `pnpm format && VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git add -A && git commit -m "feat(api): remove staged verification document (M17-T27)"`

---

### T28 — `POST /me/provider/verification/submit`
- [x] done
**Files:** `api/src/modules/providers/verification.service.ts`, `api/src/modules/providers/verification.controller.ts`, `api/test/matrix-fixtures.ts`
**Context:** F-16, A27, BR-17, BR-18, SPEC §8.5 steps 1 and 3; ARCH §3.3 (NIC front+back staged); contracts `missingRequiredDocuments`; mock `submitVerification`; `nextAttempt` (T7).
**Do:**
1. In `verification.service.ts`: add `missingRequiredDocuments` to the contracts import, `import { nextAttempt } from './verification.repo';`, and:
```ts
  /** A27: staged → new attempt (trigger provider), status pending_review (BR-18). */
  async submit(user: AuthUser): Promise<VerificationState> {
    const id = requireProviderId(user);
    const now = this.clock.now();
    await this.prisma.$transaction(async (tx) => {
      await lockProvider(tx, id);
      const p = await tx.providerProfile.findUniqueOrThrow({ where: { id }, select: { verificationStatus: true } });
      if (!isVerificationEditable(p.verificationStatus)) throw AppError.rule('verification_not_editable');
      const staged = await tx.verificationDocument.findMany({
        where: { providerId: id, submissionId: null },
        select: { id: true, type: true },
      });
      if (missingRequiredDocuments(staged.map((d) => d.type)).length > 0) throw AppError.rule('documents_missing');
      const submission = await tx.verificationSubmission.create({
        data: { providerId: id, attempt: await nextAttempt(tx, id), trigger: 'provider', status: 'pending_review', submittedAt: now },
        select: { id: true },
      });
      await tx.verificationDocument.updateMany({
        where: { id: { in: staged.map((d) => d.id) } },
        data: { submissionId: submission.id },
      });
      await tx.providerProfile.update({
        where: { id },
        data: { verificationStatus: 'pending_review', reverificationReason: null },
      });
    });
    return this.state(id);
  }
```
2. Controller:
```ts
  @Roles('provider')
  @Post('submit')
  @HttpCode(200)
  async submit(@CurrentUser() user: AuthUser): Promise<VerificationState> {
    return respond(VerificationState, await this.verification.submit(user));
  }
```
3. Matrix row: `verification_submit: () => ({}),`
**Verify:** matrix → `POST /me/provider/verification/submit`: provider/otherProvider 422 (`documents_missing`: no NIC back staged), customer/otherCustomer/admin 403, anon/suspended 401. `pnpm format && VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git add -A && git commit -m "feat(api): submit verification (M17-T28)"`

---

### T29 — `GET /files/documents/:id`
- [x] done
**Files:** `api/src/modules/providers/verification.service.ts`, `api/src/modules/providers/files.controller.ts`, `api/test/matrix-fixtures.ts`
**Context:** BR-17, §6.3, S26, S32; ARCH §3.3 (P, A; uploader provider or any admin; else 404; `Cache-Control: no-store`); D-9; milestone AC1.
**Do:**
1. In `verification.service.ts`: add `import { StorageService, type StoredFile } from '../../infra/storage/storage.service';`, add `private readonly storage: StorageService,` as the last constructor parameter, and:
```ts
  /** D-9: the owner provider or any admin. Another provider, unknown id or a missing blob → 404. */
  async openDocument(user: AuthUser, docId: string): Promise<StoredFile & { fileName: string }> {
    if (!Id.safeParse(docId).success) throw AppError.notFound('Document');
    const where = user.roles.includes('admin') ? { id: docId } : { id: docId, providerId: requireProviderId(user) };
    const doc = await this.prisma.verificationDocument.findFirst({ where, select: { storageKey: true, fileName: true } });
    if (doc === null) throw AppError.notFound('Document');
    const file = await this.storage.get(doc.storageKey);
    if (file === null) throw AppError.notFound('Document');
    return { ...file, fileName: doc.fileName };
  }
```
2. `files.controller.ts`: add imports `import type { AuthUser } from '../../common/auth/auth-user';`, `import { CurrentUser } from '../../common/decorators/current-user';`, `import { Roles } from '../../common/decorators/roles';`, `import { VerificationService } from './verification.service';`; change the constructor to
```ts
  constructor(
    private readonly photos: PhotoService,
    private readonly verification: VerificationService,
  ) {}
```
   and add:
```ts
  /** BR-17: never public, never cached. */
  @Roles('provider', 'admin')
  @Get('documents/:id')
  async document(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const file = await this.verification.openDocument(user, id);
    res.setHeader('Cache-Control', 'no-store');
    return new StreamableFile(file.body, {
      type: file.contentType,
      length: file.size,
      disposition: `inline; filename*=UTF-8''${encodeURIComponent(file.fileName)}`,
    });
  }
```
3. Matrix row: `files_document: async (w) => ({ params: { id: await w.mintDocument() } }),`
**Verify:** matrix → `GET /files/documents/:id`: provider 200, otherProvider 404, admin 200, customer/otherCustomer 403, anon/suspended 401. The matrix now has no `todo` rows for the `providers` domain except `PUT /me/provider/pause` (M24). `pnpm format && VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git add -A && git commit -m "feat(api): stream verification documents to owner and admins (M17-T29)"`

---

### T30 — Integration: onboarding steps and resume after restart
- [x] done
**Files:** `api/test/providers-onboarding.int.test.ts`
**Context:** A21, S19; milestone AC2 ("saves and resumes after an API restart"), AC7; D-7, D-8; M11 AC1–AC3 copy.
**Do / Test:** create `api/test/providers-onboarding.int.test.ts`:
```ts
import { OwnProvider } from '@fixit/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestApp, type TestHarness } from './app';
import { createUser, errorOf } from './auth-helpers';
import { resetDb } from './db';
import { authAs, createDraft, createListing, LISTING_BIO, seedProviderCatalog } from './providers';

let h: TestHarness;
beforeAll(async () => {
  h = await createTestApp();
  await resetDb(h.prisma);
  await seedProviderCatalog(h.prisma);
});
afterAll(async () => {
  await h.close();
});

const STEP1 = { businessName: 'Zephyr Electricals', bio: LISTING_BIO, yearsExperience: 6 };
const put = (auth: { Authorization: string }, step: number | string, body: unknown) =>
  request(h.server).put(`/api/me/provider/onboarding/${String(step)}`).set(auth).send(body as object);

describe('PUT /me/provider/onboarding/:step (A21)', () => {
  it('step 1 creates the draft, steps 2–4 advance, and it resumes after an API restart (AC2)', async () => {
    const u = await createUser(h.prisma, { mobile: '+94771234567' });
    const auth = authAs(u.id);
    const s1 = OwnProvider.parse((await put(auth, 1, STEP1).expect(200)).body);
    expect(s1).toMatchObject({ businessName: 'Zephyr Electricals', onboarding: { complete: false, step: 2 } });
    await put(auth, 2, { categoryId: 'electrical' }).expect(200);
    await put(auth, 3, {
      services: [
        { name: 'Fan install', price: 3000, unit: 'per_visit' },
        { name: 'Rewiring', price: 2000, unit: 'per_hour' },
      ],
    }).expect(200);

    await h.close();
    h = await createTestApp(); // same database, new process state

    const me = OwnProvider.parse((await request(h.server).get('/api/me/provider').set(auth).expect(200)).body);
    expect(me.onboarding.step).toBe(4);
    expect(me.category?.id).toBe('electrical');
    expect(me.services.map((s) => s.name)).toEqual(['Fan install', 'Rewiring']);
    const s4 = OwnProvider.parse(
      (await put(auth, 4, { baseTownId: 'colombo', otherTownIds: ['colombo', 'maharagama'] }).expect(200)).body,
    );
    expect(s4.baseTown?.id).toBe('colombo');
    expect(s4.otherTowns.map((t) => t.id)).toEqual(['maharagama']);
    expect(s4.onboarding).toEqual({ complete: false, step: 5 });
    const row = await h.prisma.providerProfile.findFirstOrThrow({ where: { userId: u.id } });
    expect(row.searchText).toBe('zephyr electricals electrical fan install rewiring'); // D-3
  });
  it('re-saving an earlier step keeps the furthest step', async () => {
    const d = await createDraft(h.prisma, { step: 4 });
    expect(OwnProvider.parse((await put(d.auth, 1, STEP1).expect(200)).body).onboarding.step).toBe(4);
  });
  it('GET before starting → 404', async () => {
    const u = await createUser(h.prisma);
    await request(h.server).get('/api/me/provider').set(authAs(u.id)).expect(404);
  });
  it('unconfirmed email → 422 email_unconfirmed', async () => {
    const u = await createUser(h.prisma, { confirmed: false });
    expect(errorOf(await put(authAs(u.id), 1, STEP1).expect(422)).details?.rule).toBe('email_unconfirmed');
  });
  it('a later step without a draft, or ahead of the draft → 422 onboarding_incomplete', async () => {
    const u = await createUser(h.prisma);
    expect(errorOf(await put(authAs(u.id), 2, { categoryId: 'electrical' }).expect(422)).details?.rule).toBe('onboarding_incomplete');
    const d = await createDraft(h.prisma, { step: 2 });
    expect(
      errorOf(await put(d.auth, 3, { services: [{ name: 'Fan install', price: 3000, unit: 'per_visit' }] }).expect(422)).details?.rule,
    ).toBe('onboarding_incomplete');
  });
  it('after publish → 409 already_in_state (AC7)', async () => {
    const l = await createListing(h.prisma);
    const e = errorOf(await put(l.auth, 1, STEP1).expect(409));
    expect([e.code, e.details?.rule]).toEqual(['CONFLICT', 'already_in_state']);
  });
  it('unknown step → 404; bad bodies → 400 with SPEC copy (D-7)', async () => {
    const d = await createDraft(h.prisma, { step: 4 });
    await put(d.auth, 5, {}).expect(404);
    await put(d.auth, 'x', {}).expect(404);
    expect(errorOf(await put(d.auth, 1, { ...STEP1, businessName: '' }).expect(400)).fieldErrors?.businessName).toEqual([
      'Enter your business name.',
    ]);
    expect(errorOf(await put(d.auth, 3, { services: [] }).expect(400)).fieldErrors?.services).toEqual(['Add at least one service.']);
    const tooMany = Array.from({ length: 10 }, (_, i) => `town-${String(i)}`);
    expect(
      errorOf(await put(d.auth, 4, { baseTownId: 'colombo', otherTownIds: tooMany }).expect(400)).fieldErrors?.otherTownIds,
    ).toEqual(['You can add up to 9 other towns.']);
  });
  it('a hidden category → 400 Choose a category.', async () => {
    const d = await createDraft(h.prisma, { step: 2 });
    await h.prisma.category.update({ where: { id: 'handyman' }, data: { active: false } });
    expect(errorOf(await put(d.auth, 2, { categoryId: 'handyman' }).expect(400)).fieldErrors?.categoryId).toEqual([
      'Choose a category.',
    ]);
    await h.prisma.category.update({ where: { id: 'handyman' }, data: { active: true } });
  });
  it('admin → 403', async () => {
    const a = await createUser(h.prisma, { isAdmin: true });
    await put(authAs(a.id, ['admin']), 1, STEP1).expect(403);
  });
});
```
   The `tooMany` ids don't exist: the schema refuses > 9 before any town is looked up.
**Verify:** `VITEST_MAX_WORKERS=1 pnpm --filter @fixit/api test:int -- test/providers-onboarding.int.test.ts` green. `pnpm format && VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git add -A && git commit -m "test(api): onboarding steps, rules and restart resume (M17-T30)"`

---

### T31 — Integration: publish
- [x] done
**Files:** `api/test/providers-publish.int.test.ts`
**Context:** A22, BR-01, BR-23; milestone AC2 ("publishing lists the provider in real Discover as Not yet verified"), AC7; D-8.
**Do / Test:** create `api/test/providers-publish.int.test.ts`:
```ts
import { DiscoverResult, Me, OwnProvider, ProviderPublicProfile } from '@fixit/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestApp, TEST_NOW, type TestHarness } from './app';
import { createUser, errorOf } from './auth-helpers';
import { resetDb } from './db';
import { authAs, createDraft, createListing, seedProviderCatalog } from './providers';

let h: TestHarness;
beforeAll(async () => {
  h = await createTestApp();
  await resetDb(h.prisma);
  await seedProviderCatalog(h.prisma);
});
afterAll(async () => {
  await h.close();
});

const publish = (auth: { Authorization: string }) => request(h.server).post('/api/me/provider/publish').set(auth);

describe('POST /me/provider/publish (A22)', () => {
  it('publishes: listed in Discover as not verified, starting price set, role provider (AC2)', async () => {
    const d = await createDraft(h.prisma, { step: 5 });
    await h.prisma.providerProfile.update({ where: { id: d.providerId }, data: { businessName: 'Quokka Electricals' } });
    const o = OwnProvider.parse((await publish(d.auth).expect(200)).body);
    expect(o).toMatchObject({
      onboarding: { complete: true, step: 5 },
      publishedAt: TEST_NOW.toISOString(),
      verificationStatus: 'not_submitted',
      startingPrice: { amount: 3000, unit: 'per_visit' },
    });
    const found = DiscoverResult.parse((await request(h.server).get('/api/providers').query({ q: 'quokka' }).expect(200)).body);
    expect(found.items.map((c) => [c.id, c.verified])).toEqual([[d.providerId, false]]);
    const profile = ProviderPublicProfile.parse((await request(h.server).get(`/api/providers/${d.providerId}`).expect(200)).body);
    expect(profile.verified).toBe(false);
    const me = Me.parse((await request(h.server).get('/api/auth/me').set(d.auth).expect(200)).body);
    expect(me.roles).toEqual(['customer', 'provider']);
  });
  it('incomplete draft → 422 onboarding_incomplete', async () => {
    const d = await createDraft(h.prisma, { step: 4 });
    expect(errorOf(await publish(d.auth).expect(422)).details?.rule).toBe('onboarding_incomplete');
  });
  it('no mobile → 422 mobile_missing (BR-23, AC7)', async () => {
    const d = await createDraft(h.prisma, { step: 5, mobile: null });
    expect(errorOf(await publish(d.auth).expect(422)).details?.rule).toBe('mobile_missing');
  });
  it('unconfirmed → 422 email_unconfirmed (AC7)', async () => {
    const d = await createDraft(h.prisma, { step: 5, confirmed: false });
    expect(errorOf(await publish(d.auth).expect(422)).details?.rule).toBe('email_unconfirmed');
  });
  it('already published → 409 already_in_state; never started → 404', async () => {
    const l = await createListing(h.prisma);
    expect(errorOf(await publish(l.auth).expect(409)).details?.rule).toBe('already_in_state');
    const u = await createUser(h.prisma);
    await publish(authAs(u.id)).expect(404);
  });
});
```
**Verify:** `VITEST_MAX_WORKERS=1 pnpm --filter @fixit/api test:int -- test/providers-publish.int.test.ts` green. `pnpm format && VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git add -A && git commit -m "test(api): publish listing rules and Discover visibility (M17-T31)"`

---

### T32 — Integration: services, starting price and search text
- [x] done
**Files:** `api/test/providers-services.int.test.ts`
**Context:** A24, BR-09/10/14; milestone AC4; D-3, D-7; M12 AC1–AC2, AC7.
**Do / Test:** create `api/test/providers-services.int.test.ts`:
```ts
import { DiscoverResult, OwnProvider, ProviderPublicProfile, Service } from '@fixit/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestApp, type TestHarness } from './app';
import { errorOf } from './auth-helpers';
import { resetDb } from './db';
import { createDraft, createListing, seedProviderCatalog, type Persona } from './providers';

let h: TestHarness;
beforeAll(async () => {
  h = await createTestApp();
  await resetDb(h.prisma);
  await seedProviderCatalog(h.prisma);
});
afterAll(async () => {
  await h.close();
});

const api = () => request(h.server);
const starting = async (p: Persona) =>
  ProviderPublicProfile.parse((await api().get(`/api/providers/${p.providerId}`).expect(200)).body).startingPrice;
const found = async (q: string) =>
  DiscoverResult.parse((await api().get('/api/providers').query({ q }).expect(200)).body).items.map((c) => c.id);

describe('services (A24, AC4)', () => {
  it('add / edit / delete recompute the starting price and search text in the same write', async () => {
    const l = await createListing(h.prisma); // Leak repair 2,500 / hour
    const added = Service.parse(
      (await api().post('/api/me/provider/services').set(l.auth).send({ name: 'Gutter cleaning', price: 1500, unit: 'per_visit' }).expect(200)).body,
    );
    expect(await starting(l)).toEqual({ amount: 1500, unit: 'per_visit' });
    expect(OwnProvider.parse((await api().get('/api/me/provider').set(l.auth).expect(200)).body).startingPrice).toEqual({ amount: 1500, unit: 'per_visit' });
    expect(await found('gutter')).toEqual([l.providerId]);

    await api().patch(`/api/me/provider/services/${added.id}`).set(l.auth).send({ name: 'Roof check', price: 3000, unit: 'fixed' }).expect(200);
    expect(await starting(l)).toEqual({ amount: 2500, unit: 'per_hour' });
    expect(await found('gutter')).toEqual([]);
    expect(await found('roof check')).toEqual([l.providerId]);

    await api().delete(`/api/me/provider/services/${added.id}`).set(l.auth).expect(204);
    expect(await found('roof check')).toEqual([]);
    expect(await starting(l)).toEqual({ amount: 2500, unit: 'per_hour' });
  });
  it('duplicate names (any case) → 409 service_name_taken', async () => {
    const l = await createListing(h.prisma, {
      services: [
        { name: 'Leak repair', price: 2500, unit: 'per_hour' },
        { name: 'Drain unblock', price: 3000, unit: 'per_visit' },
      ],
    });
    const e = errorOf(await api().post('/api/me/provider/services').set(l.auth).send({ name: ' leak REPAIR ', price: 900, unit: 'fixed' }).expect(409));
    expect([e.code, e.details?.rule]).toEqual(['CONFLICT', 'service_name_taken']);
    const drain = await h.prisma.service.findFirstOrThrow({ where: { providerId: l.providerId, nameKey: 'drain unblock' } });
    await api().patch(`/api/me/provider/services/${drain.id}`).set(l.auth).send({ name: 'Leak Repair', price: 900, unit: 'fixed' }).expect(409);
    await api().patch(`/api/me/provider/services/${drain.id}`).set(l.auth).send({ name: 'Drain Unblock', price: 900, unit: 'fixed' }).expect(200); // own name, new case
  });
  it('20 services → 422 services_max; the last one → 422 services_min (BR-14)', async () => {
    const full = await createListing(h.prisma, {
      services: Array.from({ length: 20 }, (_, i) => ({ name: `Job ${String(i)}`, price: 1000 + i, unit: 'per_hour' as const })),
    });
    expect(errorOf(await api().post('/api/me/provider/services').set(full.auth).send({ name: 'One more', price: 900, unit: 'fixed' }).expect(422)).details?.rule).toBe('services_max');
    const one = await createListing(h.prisma);
    const only = await h.prisma.service.findFirstOrThrow({ where: { providerId: one.providerId } });
    expect(errorOf(await api().delete(`/api/me/provider/services/${only.id}`).set(one.auth).expect(422)).details?.rule).toBe('services_min');
  });
  it("another provider's, unknown or malformed id → 404", async () => {
    const a = await createListing(h.prisma);
    const b = await createListing(h.prisma);
    const bs = await h.prisma.service.findFirstOrThrow({ where: { providerId: b.providerId } });
    const body = { name: 'Taken over', price: 900, unit: 'fixed' };
    await api().patch(`/api/me/provider/services/${bs.id}`).set(a.auth).send(body).expect(404);
    await api().delete(`/api/me/provider/services/${bs.id}`).set(a.auth).expect(404);
    await api().patch('/api/me/provider/services/nope').set(a.auth).send(body).expect(404);
    await api().patch('/api/me/provider/services/bad%20id').set(a.auth).send(body).expect(404);
  });
  it('SPEC validation copy; a draft owner is not a provider (403)', async () => {
    const l = await createListing(h.prisma);
    const e = errorOf(await api().post('/api/me/provider/services').set(l.auth).send({ name: 'Cheap', price: 50, unit: 'fixed' }).expect(400));
    expect(e.fieldErrors?.price).toEqual(['Enter a price in whole rupees, from LKR 100 to LKR 1,000,000.']);
    const d = await createDraft(h.prisma, { step: 4 });
    await api().post('/api/me/provider/services').set(d.auth).send({ name: 'X job', price: 900, unit: 'fixed' }).expect(403);
  });
});
```
**Verify:** `VITEST_MAX_WORKERS=1 pnpm --filter @fixit/api test:int -- test/providers-services.int.test.ts` green. `pnpm format && VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git add -A && git commit -m "test(api): services, starting price and search text (M17-T32)"`

---

### T33 — Integration: business details and BR-21
- [x] done
**Files:** `api/test/providers-business.int.test.ts`
**Context:** A23, BR-21, decision 006, SPEC §8.5 step 4, §8.6; milestone AC5; D-13; M12 AC3.
**Do / Test:** create `api/test/providers-business.int.test.ts`:
```ts
import { DiscoverResult, ProviderPublicProfile, UpdateBusinessResult } from '@fixit/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestApp, type TestHarness } from './app';
import { errorOf } from './auth-helpers';
import { resetDb } from './db';
import { createListing, LISTING_BIO, seedProviderCatalog, type Persona } from './providers';

let h: TestHarness;
beforeAll(async () => {
  h = await createTestApp();
  await resetDb(h.prisma);
  await seedProviderCatalog(h.prisma);
});
afterAll(async () => {
  await h.close();
});

const patch = (p: Persona, body: object) => request(h.server).patch('/api/me/provider/business').set(p.auth).send(body);
const card = { bio: LISTING_BIO, yearsExperience: 8, categoryId: 'plumbing' };
const subsOf = (providerId: string) =>
  h.prisma.verificationSubmission.findMany({
    where: { providerId },
    orderBy: { attempt: 'asc' },
    include: { documents: { orderBy: { type: 'asc' } } },
  });

describe('PATCH /me/provider/business (A23, BR-21)', () => {
  it('verified rename → badge removed, attempt 2 re-uses the approved documents, email sent (AC5)', async () => {
    const l = await createListing(h.prisma, { businessName: 'Bell & Sons Plumbing', verified: true });
    h.mail.clear();
    const r = UpdateBusinessResult.parse((await patch(l, { ...card, businessName: 'Bell Plumbing Co' }).expect(200)).body);
    expect(r.reverification).toBe('business_name');
    expect(r.provider).toMatchObject({ verificationStatus: 'pending_review', verifiedAt: null, reverificationReason: 'business_name', businessName: 'Bell Plumbing Co' });
    const profile = ProviderPublicProfile.parse((await request(h.server).get(`/api/providers/${l.providerId}`).expect(200)).body);
    expect(profile.verified).toBe(false);
    const [first, second] = await subsOf(l.providerId);
    expect([second?.attempt, second?.trigger, second?.status]).toEqual([2, 'business_name', 'pending_review']);
    expect(second?.documents.map((d) => d.storageKey)).toEqual(first?.documents.map((d) => d.storageKey));
    expect(h.mail.outbox.map((m) => [m.to, m.subject])).toEqual([[l.email, "We're checking your documents again"]]);
    const hits = DiscoverResult.parse((await request(h.server).get('/api/providers').query({ q: 'bell plumbing co' }).expect(200)).body);
    expect(hits.items.map((c) => c.id)).toEqual([l.providerId]); // searchText follows the name (D-3)
  });
  it('verified category change → category', async () => {
    const k = await createListing(h.prisma, { businessName: 'Keep Name Ltd', verified: true });
    const r2 = UpdateBusinessResult.parse((await patch(k, { ...card, businessName: 'Keep Name Ltd', categoryId: 'handyman' }).expect(200)).body);
    expect(r2.reverification).toBe('category');
    expect(r2.provider.category?.id).toBe('handyman');
  });
  it('bio-only change while verified keeps the badge and sends nothing', async () => {
    const l = await createListing(h.prisma, { businessName: 'Calm Plumbing', verified: true });
    h.mail.clear();
    const r = UpdateBusinessResult.parse(
      (await patch(l, { ...card, businessName: 'Calm Plumbing', bio: 'A brand new bio that is long enough to save.' }).expect(200)).body,
    );
    expect([r.reverification, r.provider.verificationStatus]).toEqual([null, 'verified']);
    expect(h.mail.outbox).toEqual([]);
  });
  it('rename while not_submitted or pending_review changes nothing else (AC5, decision 006)', async () => {
    for (const status of ['not_submitted', 'pending_review'] as const) {
      const l = await createListing(h.prisma);
      await h.prisma.providerProfile.update({ where: { id: l.providerId }, data: { verificationStatus: status } });
      h.mail.clear();
      const r = UpdateBusinessResult.parse((await patch(l, { ...card, businessName: `Renamed ${status}` }).expect(200)).body);
      expect([r.reverification, r.provider.verificationStatus]).toEqual([null, status]);
      expect(await subsOf(l.providerId)).toEqual([]);
      expect(h.mail.outbox).toEqual([]);
    }
  });
  it('hidden category → 400; SPEC copy for bad fields', async () => {
    const l = await createListing(h.prisma);
    await h.prisma.category.update({ where: { id: 'gardening' }, data: { active: false } });
    expect(errorOf(await patch(l, { ...card, businessName: 'X Co', categoryId: 'gardening' }).expect(400)).fieldErrors?.categoryId).toEqual(['Choose a category.']);
    await h.prisma.category.update({ where: { id: 'gardening' }, data: { active: true } });
    expect(errorOf(await patch(l, { ...card, businessName: 'X Co', bio: 'short' }).expect(400)).fieldErrors?.bio).toEqual([
      'Tell customers about your business in at least 30 characters.',
    ]);
  });
});
```
**Verify:** `VITEST_MAX_WORKERS=1 pnpm --filter @fixit/api test:int -- test/providers-business.int.test.ts` green. `pnpm format && VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git add -A && git commit -m "test(api): business details and BR-21 re-verification (M17-T33)"`

---

### T34 — Integration: service areas
- [x] done
**Files:** `api/test/providers-areas.int.test.ts`
**Context:** A25, BR-04, BR-14; M12 AC4 ("Discover with that town's `loc` now includes/excludes Marcus"); D-7.
**Do / Test:** create `api/test/providers-areas.int.test.ts`:
```ts
import { DiscoverResult, OwnProvider } from '@fixit/contracts';
import { TOWNS } from '@fixit/fixtures';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestApp, type TestHarness } from './app';
import { errorOf } from './auth-helpers';
import { resetDb } from './db';
import { createListing, seedProviderCatalog } from './providers';

let h: TestHarness;
beforeAll(async () => {
  h = await createTestApp();
  await resetDb(h.prisma);
  await seedProviderCatalog(h.prisma);
});
afterAll(async () => {
  await h.close();
});

const inTown = async (loc: string, q: string) =>
  DiscoverResult.parse((await request(h.server).get('/api/providers').query({ loc, q }).expect(200)).body).items.map((c) => c.id);

describe('PUT /me/provider/areas (A25)', () => {
  it('replaces the towns; the new base is dropped from the others; Discover follows (BR-04)', async () => {
    const l = await createListing(h.prisma, { businessName: 'Areas Plumbing', otherTownIds: ['moratuwa'] });
    expect(await inTown('maharagama', 'areas plumbing')).toEqual([]);
    const o = OwnProvider.parse(
      (await request(h.server).put('/api/me/provider/areas').set(l.auth).send({ baseTownId: 'maharagama', otherTownIds: ['maharagama', 'colombo'] }).expect(200)).body,
    );
    expect(o.baseTown?.id).toBe('maharagama');
    expect(o.otherTowns.map((t) => t.id)).toEqual(['colombo']);
    expect(await inTown('maharagama', 'areas plumbing')).toEqual([l.providerId]);
    expect(await inTown('moratuwa', 'areas plumbing')).toEqual([]);
  });
  it('more than 9 other towns → 400 with the SPEC copy (D-7); unknown town → 400', async () => {
    const l = await createListing(h.prisma);
    const ten = TOWNS.filter((t) => t.active && t.id !== 'colombo').slice(0, 10).map((t) => t.id);
    expect(ten).toHaveLength(10);
    const e = errorOf(await request(h.server).put('/api/me/provider/areas').set(l.auth).send({ baseTownId: 'colombo', otherTownIds: ten }).expect(400));
    expect(e.fieldErrors?.otherTownIds).toEqual(['You can add up to 9 other towns.']);
    await request(h.server).put('/api/me/provider/areas').set(l.auth).send({ baseTownId: 'atlantis', otherTownIds: [] }).expect(400);
  });
});
```
**Verify:** `VITEST_MAX_WORKERS=1 pnpm --filter @fixit/api test:int -- test/providers-areas.int.test.ts` green. `pnpm format && VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git add -A && git commit -m "test(api): service areas and Discover town matching (M17-T34)"`

---

### T35 — Integration: photo upload, replace, remove, serve
- [x] done
**Files:** `api/test/providers-photo.int.test.ts`
**Context:** A26; milestone AC3 (6 MB → 413, 300×300 → dimension copy, spoofed type); D-5, D-6, D-9.
**Do / Test:** create `api/test/providers-photo.int.test.ts`:
```ts
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { OwnProvider, PhotoResult } from '@fixit/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestApp, type TestHarness } from './app';
import { createUser, errorOf } from './auth-helpers';
import { resetDb } from './db';
import { minimalPdf, oversized, plainText, solidPng } from './files';
import { authAs, createDraft, createListing, seedProviderCatalog, type Persona } from './providers';

let h: TestHarness;
beforeAll(async () => {
  h = await createTestApp();
  await resetDb(h.prisma);
  await seedProviderCatalog(h.prisma);
});
afterAll(async () => {
  await h.close();
});

const upload = (auth: { Authorization: string }, buffer: Buffer, filename: string, contentType: string) =>
  request(h.server).put('/api/me/provider/photo').set(auth).attach('file', buffer, { filename, contentType });
const blobPath = (p: Persona, photoUrl: string) =>
  join(h.storageDir, 'photos', p.providerId, photoUrl.split('/').pop() ?? '');

describe('PUT/DELETE /me/provider/photo, GET /files/photos/:key (A26)', () => {
  it('stores by content type, serves with a long cache, replaces and removes the old blob', async () => {
    const l = await createListing(h.prisma);
    const bytes = solidPng(400, 400);
    const first = PhotoResult.parse((await upload(l.auth, bytes, 'me.jpg', 'image/jpeg').expect(200)).body);
    expect(first.photoUrl).toMatch(/^\/api\/files\/photos\/[0-9a-f-]{36}\.png$/); // PNG by content
    const served = await request(h.server).get(first.photoUrl).buffer(true).expect(200);
    expect(served.headers['content-type']).toBe('image/png');
    expect(served.headers['cache-control']).toBe('public, max-age=31536000, immutable');
    expect(Buffer.compare(served.body as Buffer, bytes)).toBe(0);

    const second = PhotoResult.parse((await upload(l.auth, solidPng(500, 500), 'new.png', 'image/png').expect(200)).body);
    await request(h.server).get(first.photoUrl).expect(404);
    expect(existsSync(blobPath(l, first.photoUrl))).toBe(false);

    await request(h.server).delete('/api/me/provider/photo').set(l.auth).expect(204);
    expect(OwnProvider.parse((await request(h.server).get('/api/me/provider').set(l.auth).expect(200)).body).photoUrl).toBeNull();
    await request(h.server).get(second.photoUrl).expect(404);
    expect(existsSync(blobPath(l, second.photoUrl))).toBe(false);
  });
  it('refuses by content, size and dimensions (AC3)', async () => {
    const l = await createListing(h.prisma);
    const text = errorOf(await upload(l.auth, plainText(), 'me.jpg', 'image/jpeg').expect(415));
    expect([text.code, text.message]).toEqual(['UNSUPPORTED_MEDIA', 'Use a JPG, PNG or WebP image.']);
    await upload(l.auth, minimalPdf(), 'me.png', 'image/png').expect(415);
    expect(errorOf(await upload(l.auth, oversized(), 'big.png', 'image/png').expect(413)).code).toBe('PAYLOAD_TOO_LARGE');
    expect(errorOf(await upload(l.auth, solidPng(300, 300), 'small.png', 'image/png').expect(400)).fieldErrors?.file).toEqual([
      'Image must be at least 400 × 400 pixels.',
    ]);
    expect(errorOf(await request(h.server).put('/api/me/provider/photo').set(l.auth).expect(400)).fieldErrors?.file).toEqual(['Choose a file.']);
    expect((await h.prisma.providerProfile.findUniqueOrThrow({ where: { id: l.providerId } })).photoKey).toBeNull();
  });
  it('a draft owner can upload (S19 step 5); no draft → 404; unknown keys → 404', async () => {
    const d = await createDraft(h.prisma, { step: 5 });
    const r = PhotoResult.parse((await upload(d.auth, solidPng(400, 400), 'me.png', 'image/png').expect(200)).body);
    await request(h.server).get(r.photoUrl).expect(200);
    const u = await createUser(h.prisma);
    await upload(authAs(u.id), solidPng(400, 400), 'me.png', 'image/png').expect(404);
    await request(h.server).get('/api/files/photos/00000000-0000-4000-8000-00000000dead.png').expect(404);
    await request(h.server).get('/api/files/photos/not-a-key.png').expect(404);
  });
});
```
   If supertest fails the 6 MB case with `EPIPE`/`ECONNRESET` instead of returning the 413, **STOP** and write a blocker (options: assert the 413 with a raw `http.request` that waits for the response; or lower the case to `UPLOAD_LIMITS.maxBytes + 1` bytes).
**Verify:** `VITEST_MAX_WORKERS=1 pnpm --filter @fixit/api test:int -- test/providers-photo.int.test.ts` green. `pnpm format && VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git add -A && git commit -m "test(api): photo upload checks, replace, remove and serving (M17-T35)"`

---

### T36 — Integration: verification documents and private files
- [x] done
**Files:** `api/test/providers-verification.int.test.ts`
**Context:** F-16, A27, BR-17, BR-18; milestone AC1, AC3; D-5, D-6, D-8, D-9; M11 AC5–AC6, AC9.
**Do / Test:** create `api/test/providers-verification.int.test.ts`:
```ts
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { DocumentMeta, VerificationState } from '@fixit/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestApp, TEST_NOW, type TestHarness } from './app';
import { createUser, errorOf } from './auth-helpers';
import { resetDb } from './db';
import { minimalPdf, oversized, plainText, solidPng } from './files';
import { authAs, createDraft, createListing, seedProviderCatalog, type Persona } from './providers';

let h: TestHarness;
beforeAll(async () => {
  h = await createTestApp();
  await resetDb(h.prisma);
  await seedProviderCatalog(h.prisma);
});
afterAll(async () => {
  await h.close();
});

const api = () => request(h.server);
const upload = (p: Persona, type: string, buffer: Buffer, filename: string, contentType: string) =>
  api().post('/api/me/provider/verification/documents').set(p.auth).field('type', type).attach('file', buffer, { filename, contentType });
const state = async (p: Persona) =>
  VerificationState.parse((await api().get('/api/me/provider/verification').set(p.auth).expect(200)).body);
const keyOf = async (docId: string) =>
  (await h.prisma.verificationDocument.findUniqueOrThrow({ where: { id: docId } })).storageKey;

describe('verification documents (S26, AC1, AC3)', () => {
  it('stages by content type, replaces per slot, submits to pending review', async () => {
    const l = await createListing(h.prisma);
    const front = DocumentMeta.parse((await upload(l, 'nic_front', solidPng(400, 400), 'nic-front.pdf', 'application/pdf').expect(200)).body);
    expect(front).toMatchObject({ type: 'nic_front', mimeType: 'image/png', fileName: 'nic-front.pdf', url: `/api/files/documents/${front.id}` });
    const oldKey = await keyOf(front.id);
    const front2 = DocumentMeta.parse((await upload(l, 'nic_front', solidPng(450, 450), 'front-2.png', 'image/png').expect(200)).body);
    expect(existsSync(join(h.storageDir, oldKey))).toBe(false);
    const back = DocumentMeta.parse((await upload(l, 'nic_back', minimalPdf(), 'back.pdf', 'application/pdf').expect(200)).body);
    expect(back.mimeType).toBe('application/pdf');
    expect((await state(l)).documents.map((d) => d.id)).toEqual([front2.id, back.id]);

    await api().delete(`/api/me/provider/verification/documents/${back.id}`).set(l.auth).expect(204);
    expect(errorOf(await api().post('/api/me/provider/verification/submit').set(l.auth).expect(422)).details?.rule).toBe('documents_missing');
    await upload(l, 'nic_back', minimalPdf(), 'back.pdf', 'application/pdf').expect(200);

    const s = VerificationState.parse((await api().post('/api/me/provider/verification/submit').set(l.auth).expect(200)).body);
    expect(s).toMatchObject({ status: 'pending_review', editable: false });
    expect(s.documents.map((d) => d.type)).toEqual(['nic_front', 'nic_back']);
    const sub = await h.prisma.verificationSubmission.findFirstOrThrow({ where: { providerId: l.providerId } });
    expect([sub.attempt, sub.trigger, sub.status]).toEqual([1, 'provider', 'pending_review']);

    expect(errorOf(await upload(l, 'trade_certificate', solidPng(400, 400), 't.png', 'image/png').expect(422)).details?.rule).toBe('verification_not_editable');
    await api().delete(`/api/me/provider/verification/documents/${front2.id}`).set(l.auth).expect(404); // no longer staged
  });
  it('refuses by content and size (AC3)', async () => {
    const l = await createListing(h.prisma);
    const e = errorOf(await upload(l, 'nic_front', plainText(), 'nic.jpg', 'image/jpeg').expect(415));
    expect(e.message).toBe('Use a JPG, PNG or PDF file.');
    expect(errorOf(await upload(l, 'nic_front', oversized(), 'big.png', 'image/png').expect(413)).code).toBe('PAYLOAD_TOO_LARGE');
    await upload(l, 'passport', solidPng(400, 400), 'p.png', 'image/png').expect(400);
  });
  it('documents are private: owner and admins only, never cached (AC1)', async () => {
    const owner = await createListing(h.prisma);
    const other = await createListing(h.prisma);
    const doc = DocumentMeta.parse((await upload(owner, 'nic_front', solidPng(400, 400), 'nic.png', 'image/png').expect(200)).body);
    const mine = await api().get(doc.url).set(owner.auth).expect(200);
    expect(mine.headers['cache-control']).toBe('no-store');
    expect(mine.headers['content-type']).toBe('image/png');
    const admin = await createUser(h.prisma, { isAdmin: true });
    await api().get(doc.url).set(authAs(admin.id, ['admin'])).expect(200);
    await api().get(doc.url).set(other.auth).expect(404);
    const customer = await createUser(h.prisma);
    await api().get(doc.url).set(authAs(customer.id)).expect(403); // decision 010 §9
    await api().get(doc.url).expect(401);
    await api().get('/api/files/documents/unknown').set(authAs(admin.id, ['admin'])).expect(404);
    await api().delete(`/api/me/provider/verification/documents/${doc.id}`).set(other.auth).expect(404);
  });
  it('rejected: shows the reason, stays editable, resubmits as attempt 2', async () => {
    const l = await createListing(h.prisma);
    await h.prisma.verificationSubmission.create({
      data: { providerId: l.providerId, attempt: 1, status: 'rejected', submittedAt: TEST_NOW, decidedAt: TEST_NOW, rejectionReason: 'The NIC back is blurry.' },
    });
    await h.prisma.providerProfile.update({ where: { id: l.providerId }, data: { verificationStatus: 'rejected' } });
    expect(await state(l)).toMatchObject({ status: 'rejected', editable: true, rejectionReason: 'The NIC back is blurry.' });
    await upload(l, 'nic_front', solidPng(400, 400), 'f.png', 'image/png').expect(200);
    await upload(l, 'nic_back', solidPng(400, 400), 'b.png', 'image/png').expect(200);
    await api().post('/api/me/provider/verification/submit').set(l.auth).expect(200);
    const subs = await h.prisma.verificationSubmission.findMany({ where: { providerId: l.providerId }, orderBy: { attempt: 'asc' } });
    expect(subs.map((s) => [s.attempt, s.status])).toEqual([
      [1, 'rejected'],
      [2, 'pending_review'],
    ]);
  });
  it('a draft owner has no verification routes (403)', async () => {
    const d = await createDraft(h.prisma, { step: 5 });
    await api().get('/api/me/provider/verification').set(d.auth).expect(403);
  });
});
```
**Verify:** `VITEST_MAX_WORKERS=1 pnpm --filter @fixit/api test:int -- test/providers-verification.int.test.ts` green. `pnpm format && VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git add -A && git commit -m "test(api): verification documents, submit and private files (M17-T36)"`

---

### T37 — Integration: dashboard counts
- [x] done
**Files:** `api/test/providers-dashboard.int.test.ts`
**Context:** F-17, S20.E6; milestone AC6 (pending, accepted, completed this month in Colombo time, rating); D-12; `TEST_NOW` = 2026-11-22 10:00 Colombo.
**Do / Test:** create `api/test/providers-dashboard.int.test.ts`:
```ts
import { ProviderDashboard } from '@fixit/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestApp, type TestHarness } from './app';
import { createUser } from './auth-helpers';
import { resetDb } from './db';
import { addRequest, createDraft, createListing, seedProviderCatalog } from './providers';

let h: TestHarness;
beforeAll(async () => {
  h = await createTestApp();
  await resetDb(h.prisma);
  await seedProviderCatalog(h.prisma);
});
afterAll(async () => {
  await h.close();
});

describe('GET /me/provider/dashboard (S20, AC6)', () => {
  it('counts from request rows; month boundary in Colombo time; lapsed pending excluded', async () => {
    const l = await createListing(h.prisma);
    const other = await createListing(h.prisma);
    const c = await createUser(h.prisma, { mobile: '+94771234567' });
    await addRequest(h.prisma, l.providerId, c.id, 'pending'); // expires 2026-11-24 → counted
    await addRequest(h.prisma, l.providerId, c.id, 'pending', { expiresAt: new Date('2026-11-21T00:00:00.000Z') }); // lapsed (D-12)
    await addRequest(h.prisma, l.providerId, c.id, 'accepted');
    await addRequest(h.prisma, l.providerId, c.id, 'accepted');
    await addRequest(h.prisma, l.providerId, c.id, 'completed', { completedAt: new Date('2026-10-31T19:00:00.000Z') }); // 1 Nov 00:30 Colombo → this month
    await addRequest(h.prisma, l.providerId, c.id, 'completed', { completedAt: new Date('2026-10-31T18:00:00.000Z') }); // 31 Oct 23:30 Colombo → last month
    await addRequest(h.prisma, l.providerId, c.id, 'declined');
    await addRequest(h.prisma, other.providerId, c.id, 'pending'); // someone else's
    await h.prisma.providerProfile.update({ where: { id: l.providerId }, data: { ratingAvg: 4.5, reviewCount: 2 } });
    const d = ProviderDashboard.parse((await request(h.server).get('/api/me/provider/dashboard').set(l.auth).expect(200)).body);
    expect(d.stats).toEqual({ pending: 1, accepted: 2, completedThisMonth: 1, rating: 4.5, reviewCount: 2 });
    expect(d.services.map((s) => s.name)).toEqual(['Leak repair']);
    expect(d.checklist).toBeNull();
  });
  it('no reviews → rating null ("New")', async () => {
    const l = await createListing(h.prisma);
    const d = ProviderDashboard.parse((await request(h.server).get('/api/me/provider/dashboard').set(l.auth).expect(200)).body);
    expect(d.stats).toEqual({ pending: 0, accepted: 0, completedThisMonth: 0, rating: null, reviewCount: 0 });
  });
  it('a draft owner is not a provider → 403', async () => {
    const d = await createDraft(h.prisma, { step: 5 });
    await request(h.server).get('/api/me/provider/dashboard').set(d.auth).expect(403);
  });
});
```
**Verify:** `VITEST_MAX_WORKERS=1 pnpm --filter @fixit/api test:int -- test/providers-dashboard.int.test.ts` green. `pnpm format && VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git add -A && git commit -m "test(api): dashboard counts in Colombo time (M17-T37)"`

---

### T38 — Dev seed: placeholder blobs for seeded documents
- [x] done
**Files:** `api/prisma/seed-files.ts`, `api/prisma/seed.ts`, `api/test/seed-files.int.test.ts`
**Context:** D-14; ARCH §8.3 (seed refuses production — `assertSeedAllowed` already runs first); `LocalStorageService`; dev `STORAGE_LOCAL_DIR` default `./var/storage` (relative to `apps/api`, where both `pnpm db:seed` and the API run).
**Do:**
1. Create `api/prisma/seed-files.ts`:
```ts
import type { PrismaClient } from '@prisma/client';
import { solidPng } from '../src/infra/storage/png';
import type { StorageService } from '../src/infra/storage/storage.service';

/** D-14 (dev only): every seeded document key gets a placeholder image, so S26/S32 previews and /api/files work. */
export async function seedDocumentFiles(prisma: PrismaClient, storage: StorageService): Promise<number> {
  const docs = await prisma.verificationDocument.findMany({ select: { storageKey: true }, distinct: ['storageKey'] });
  const png = solidPng(600, 400);
  for (const d of docs) await storage.put(d.storageKey, png, 'image/png');
  return docs.length;
}
```
2. Replace `api/prisma/seed.ts` with:
```ts
import { resolve } from 'node:path';
import { PrismaClient } from '@prisma/client';
import { LocalStorageService } from '../src/infra/storage/local.storage';
import { seedDocumentFiles } from './seed-files';
import { assertSeedAllowed } from './seed-guard';
import { seedWorld } from './seed-world';

async function main(): Promise<void> {
  assertSeedAllowed(process.env.NODE_ENV);
  const prisma = new PrismaClient();
  try {
    const summary = await seedWorld(prisma, new Date());
    console.log(`Seeded ${JSON.stringify(summary)}`);
    if ((process.env.STORAGE_DRIVER ?? 'local') === 'local') {
      const dir = resolve(process.env.STORAGE_LOCAL_DIR ?? './var/storage');
      const files = await seedDocumentFiles(prisma, new LocalStorageService(dir));
      console.log(`Wrote ${String(files)} placeholder document files to ${dir}`);
    }
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
```
**Test:** create `api/test/seed-files.int.test.ts`:
```ts
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { seedDocumentFiles } from '../prisma/seed-files';
import { seedWorld } from '../prisma/seed-world';
import { StorageService } from '../src/infra/storage/storage.service';
import { createTestApp, TEST_NOW, type TestHarness } from './app';
import { authAs } from './providers';

let h: TestHarness;
beforeAll(async () => {
  h = await createTestApp();
  await seedWorld(h.prisma, TEST_NOW);
}, 120_000);
afterAll(async () => {
  await h.close();
});

describe('seedDocumentFiles (D-14)', () => {
  it("writes one blob per seeded key, so Marcus can open p01's documents", async () => {
    const keys = await h.prisma.verificationDocument.findMany({ select: { storageKey: true }, distinct: ['storageKey'] });
    expect(await seedDocumentFiles(h.prisma, h.app.get(StorageService))).toBe(keys.length);
    const p01 = await h.prisma.providerProfile.findUniqueOrThrow({ where: { id: 'p01' }, select: { userId: true } });
    const res = await request(h.server).get('/api/files/documents/d-p01-nic_front').set(authAs(p01.userId, ['customer', 'provider'])).expect(200);
    expect(res.headers['content-type']).toBe('image/png');
  });
});
```
**Verify:** `VITEST_MAX_WORKERS=1 pnpm --filter @fixit/api test:int -- test/seed-files.int.test.ts` green. `pnpm db:up && pnpm db:reset` prints `Wrote N placeholder document files to …/apps/api/var/storage`. `git status --short` shows no files under `apps/api/var/` (`.gitignore` already lists `apps/api/var/`). `pnpm format && VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git add -A && git commit -m "chore(api): dev seed writes placeholder document blobs (M17-T38)"`

---

### T39 — Web: show the server's file message on a 400 upload
- [x] done
**Files:** `web/src/lib/upload-errors.ts`, `web/src/lib/upload-errors.test.ts`
**Context:** D-5 (photo < 400×400 → 400 `fieldErrors.file`); milestone AC3 (`Image must be at least 400 × 400 pixels.` must show even when the server is the one refusing, e.g. a browser that couldn't read the size); `ApiError.fieldErrors` (`web/src/lib/http.ts`); used by `useUpload` → `PhotoUploader`, `DocumentSlot` (no component changes).
**Do:** replace `web/src/lib/upload-errors.ts` with:
```ts
import { UPLOAD_COPY, type UploadKind } from '@fixit/contracts';
import { ApiError } from './http';

/** Server/network failure of an upload → slot copy. null = the user cancelled (no message). */
export function uploadErrorCopy(err: unknown, kind: UploadKind): string | null {
  if (err instanceof DOMException && err.name === 'AbortError') return null;
  if (err instanceof ApiError && err.status === 413) return UPLOAD_COPY[kind].size;
  if (err instanceof ApiError && err.status === 415) return UPLOAD_COPY[kind].type;
  const fileMessage = err instanceof ApiError && err.status === 400 ? err.fieldErrors?.file?.[0] : undefined;
  return fileMessage ?? UPLOAD_COPY.failed;
}
```
**Test:** in `web/src/lib/upload-errors.test.ts` add a second `it` inside the `describe`:
```ts
  it('400 with fieldErrors.file shows the server copy (decision 010 §5)', () => {
    const envelope = (fieldErrors?: Record<string, string[]>) => ({
      code: 'VALIDATION_FAILED' as const,
      message: 'Validation failed',
      requestId: 'r1',
      ...(fieldErrors ? { fieldErrors } : {}),
    });
    expect(
      uploadErrorCopy(
        new ApiError(400, 'VALIDATION_FAILED', 'x', envelope({ file: ['Image must be at least 400 × 400 pixels.'] })),
        'photo',
      ),
    ).toBe('Image must be at least 400 × 400 pixels.');
    expect(uploadErrorCopy(new ApiError(400, 'VALIDATION_FAILED', 'x', envelope()), 'photo')).toBe(
      'Upload failed. Check your connection and try again.',
    );
  });
```
**Verify:** `VITEST_MAX_WORKERS=1 pnpm --filter @fixit/web test -- src/lib/upload-errors.test.ts` green (the new case fails before step "Do"). `pnpm format && VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git add -A && git commit -m "feat(web): show the server's upload field message (M17-T39)"`

---

### T40 — Web: `providers` leaves the default mock domains
- [x] done
**Files:** `.env.example` (and your untracked `apps/web/.env.local`)
**Context:** milestone header (`requests,reviews,admin`); `docs/milestones/M00-index.md` "Mock domains over time"; ARCH §4.4, D23. MSW `providers` handlers stay registered for web tests.
**Do:**
1. In `.env.example`, replace these two lines:
```
# Phase C: each backend milestone removes its domain (docs/milestones/M00-index.md). After M16: auth and catalog are real.
VITE_MOCK_DOMAINS=providers,requests,reviews,admin
```
   with:
```
# Phase C: each backend milestone removes its domain (docs/milestones/M00-index.md). After M17: auth, catalog and providers are real.
VITE_MOCK_DOMAINS=requests,reviews,admin
```
2. In `apps/web/.env.local` (untracked, do not commit), set `VITE_MOCK_DOMAINS=requests,reviews,admin`.
**Verify:** `grep -n VITE_MOCK_DOMAINS .env.example apps/web/.env.local` → both `requests,reviews,admin`. `git status --short` shows only `.env.example`. `VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git commit -am "chore(web): providers domain is real by default (M17-T40)"`

---

### T41 — M17 acceptance checks
- [x] done
**Files:** none (results go in your final report; a human records the manual ones in the M17 review)
**Context:** `docs/milestones/M17-provider-listing-api.md` acceptance criteria; M11 and M12 acceptance criteria; decision 010.
**Do:** run every check; mark each ✅/❌ with the evidence in your report.
1. **AC1 matrix + private files:** `VITEST_MAX_WORKERS=1 pnpm --filter @fixit/api test:int -- test/authz-matrix.int.test.ts` → all 18 M17 endpoints pass for all 7 personas (only `PUT /me/provider/pause` stays `todo`); `providers-verification.int.test.ts` "documents are private" passes (other provider 404, customer 403 per decision 010 §9, owner/admin 200 with `Cache-Control: no-store`).
2. **AC3:** `upload.pipe.test.ts`, `providers-photo.int.test.ts` "refuses by content, size and dimensions", `providers-verification.int.test.ts` "stages by content type" and "refuses by content and size" pass; `upload-errors.test.ts` passes (400 dimension copy).
3. **AC4:** `providers-services.int.test.ts` "add / edit / delete recompute …" passes (starting price on S3 data and `GET /providers?q=gutter` immediately).
4. **AC5:** `providers-business.int.test.ts` passes (badge off, attempt 2 `business_name` with the same document keys, one email `We're checking your documents again`; not_submitted rename changes nothing else).
5. **AC6:** `providers-dashboard.int.test.ts` passes.
6. **AC7:** `providers-onboarding.int.test.ts` "after publish → 409" and `providers-publish.int.test.ts` `mobile_missing` / `email_unconfirmed` cases pass.
7. Other new tests: `png.test.ts`, `mappers.test.ts`, `blobs.service.test.ts`, `provider.test.ts` (mail), `providers-repo.int.test.ts`, `verification-repo.int.test.ts`, `providers-areas.int.test.ts`, `seed-files.int.test.ts` pass.
8. `pnpm format && VITEST_MAX_WORKERS=1 pnpm verify` green; `git log --oneline m17-start..` shows one commit per task T1–T40.
9. **AC2 manual checks for the human** (write them in the report as "needs human", with these exact steps):
   - `pnpm db:reset && pnpm dev` with `apps/web/.env.local` from T40. In DevTools → Network, `/api/me/provider…` and `/api/files/…` must **not** be served by the service worker (real API); `/api/me/provider/requests…` must be (mocked `requests`).
   - At 1440px and 390px, as Olivia (confirmed, never started): walk **M11 AC1–AC4** — `/become-a-provider/1` → steps 1–4 with the SPEC errors; stop after step 3, then stop and restart the API process (`Ctrl-C` the `pnpm dev`, run it again), reopen `/become-a-provider/1` → resumes at step 4 with saved values; step 5 upload a ≥ 400×400 photo, then `Publish listing` → `Your listing is live`; nav shows `Dashboard`; Discover lists her with `Not yet verified`. Kasun resumes at step 3; Nimal sees `Confirm your email first`; Marcus is redirected to `/dashboard`.
   - **M11 AC5–AC6** on `/dashboard/verification` as Olivia: submit without NIC back → `Upload the back of your NIC.`; a 6 MB file → `File must be 5 MB or smaller.`; a `.txt` renamed `.jpg` → `Use a JPG, PNG or PDF file.`; a `.png` renamed `.pdf` → accepted (thumbnail or file icon); `Submit for review` → toast + `We're checking your documents`. As the p10 owner (rejected fixture, see `packages/fixtures/src/users.ts`) the reason banner and prefilled slots show (previews are seed placeholders); as Marcus `You're verified`.
   - **M12 AC1–AC4** as Marcus: add `Gutter cleaning` LKR 1,500 per visit → preview `LKR 1,500 / visit`, S3 `/providers/p01` and the Discover card show it, Discover `q=gutter` finds Bell & Sons; duplicate name / price 50 / no unit copy; edit/delete toasts; 1-service and 20-service limits. `/dashboard/profile`: photo upload/replace/remove; a 300×300 image → `Image must be at least 400 × 400 pixels.`; bio-only change → `Changes saved.`; rename Bell & Sons → warning → `Save and re-verify?` → `Saved. Your listing is back in review.`, the Verified badge disappears from `/providers/p01`, S26 shows Pending review, Mailpit (http://localhost:8025) has `We're checking your documents again`. `/dashboard/areas`: new base town, Save → `Service areas saved.`, Discover `loc=` for that town includes Marcus.
   - **AC6:** `/dashboard` as Marcus — stat tiles show the seeded counts (compare with `docker compose exec postgres psql -U fixit fixit -c "select status, count(*) from \"ServiceRequest\" where \"providerId\"='p01' group by status"`).
   - **M12 AC5 / M11 AC7** at 390px: cards, bottom sheets, full-width buttons, 44px targets, no horizontal scroll on `/become-a-provider/1`, `/dashboard/services`, `/dashboard/profile`, `/dashboard/areas`, `/dashboard/verification`.
   - Forced-error states (M11 AC8, M12 AC6) use the DevPanel, which only affects mocked endpoints: check them with `pnpm dev:mock` (unchanged UI). With the real API, stop the API and reload `/dashboard/services` → the section error with `Try again`.
   - Access (M11 AC9, M12 AC7): as Olivia-before-publishing open `/dashboard/services` → redirected to `/become-a-provider/1`; as Admin → S40; `curl -s -o /dev/null -w '%{http_code}\n' -H "Authorization: Bearer <Kasun's token from DevTools>" localhost:5173/api/files/documents/d-p01-nic_front` → 403 (Kasun is a draft owner, decision 010 §9); with another published provider's token → 404.
**Verify:** all automated items ✅; manual items listed for the human.
**Commit:** none (no file changes). If any automated item fails, fix it in a new commit `fix(api): … (M17-T41)` with a test that failed before the fix, or **STOP** with a blocker.

## Checkpoints
- After T11: "Human (optional): read `provider.repo.ts`, `verification.repo.ts` and `blobs.service.ts` against ARCH §7.4/§7.7/§7.8 and decision 010 before routes are wired."
- After T20: "Human: `pnpm db:reset && pnpm --filter @fixit/api dev`; log in as Marcus with `curl -s -c /tmp/c -H 'content-type: application/json' -d '{\"email\":\"marcus@fixit.test\",\"password\":\"demo1234\"}' localhost:3000/api/auth/login | jq -r .accessToken` and call `PATCH /api/me/provider/business` with a new name → `reverification: \"business_name\"`; Mailpit shows the email; `GET /api/providers/p01` → `verified: false`."
- After T29: "Human: `VITEST_MAX_WORKERS=1 pnpm --filter @fixit/api test:int -- test/authz-matrix.int.test.ts` — read the M17 rows (18 endpoints × 7 personas)."
- After T40: "Human: `pnpm db:reset && pnpm dev`, run the T41 manual list at 1440 and 390; compare S19/S20/S23–S26 with the M11/M12 screenshots in `reference/screens/`."

## Blockers
(executor writes here; leave empty)

## Nice-to-haves (not tasks)
- Teach the MSW photo handler the 400×400 check (parse the PNG/JPEG header) so the mock answers exactly like the API for a too-small image.
- Raise or skip the 300/min default throttle in the integration test env: the matrix is now ~266 requests in one file and M18 will push it past 300 (carried over from M16).
- A unique index on `ProviderProfile.photoKey` (photo lookups scan; fine at v1 scale).
- Delete a provider's blobs when the account is deleted (BR-22) once account deletion exists.
- S3/R2 `StorageService` (M22).
