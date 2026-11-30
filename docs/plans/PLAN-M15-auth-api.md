# PLAN-M15 — Auth API
Milestone: `docs/milestones/M15-auth-api.md` · Start tag: `m15-start` · Verify-all: `pnpm verify`
Mock domains at start → end: `all` → `catalog,providers,requests,reviews,admin` (the `auth` domain becomes real). The MSW `auth` handlers stay (web tests use them).

Conventions for the executor:
- T1 creates tag `m15-start` and branch `m15-auth-api` from the current HEAD (`main`). One commit per task, using the message given, ending with the attribution lines from your session instructions.
- Run `pnpm format` before `pnpm verify` in every task. Code below may not be Prettier-exact.
- Run tests with `VITEST_MAX_WORKERS=1` (e.g. `VITEST_MAX_WORKERS=1 pnpm verify`); the laptop freezes otherwise.
- Code blocks are complete files unless the step says "add", "replace" or "edit". Tests import `describe/expect/it/vi/beforeAll/beforeEach/afterAll` from `vitest` explicitly.
- Paths are relative to the repo root. `api/` means `apps/api/`, `web/` means `apps/web/`, `contracts/` means `packages/contracts/`.
- `pnpm verify` needs Docker running (Postgres via `pnpm db:test:up`). If Docker is not running or a port is taken, **STOP** and write a blocker.
- TypeScript rules for `apps/api` (same as M14):
  - Interfaces/type aliases (`Env`, `AuthUser`, `AppRequest`, `Me`, `Role`, express `Request`/`Response`/`CookieOptions`, …) are imported with `import type`.
  - Classes used for Nest DI (`PrismaService`, `Clock`, `MailService`, `Reflector`, `TokensService`, `MeService`, `NotificationsService`, `RateLimiter`, `GoogleIdentity`, `AuthService`, `AccountService`, `GoogleService`) are imported as **values**, never `import type`.
  - zod schemas used in `@ZBody/@ZQuery` and as types (`LoginBody`, `RegisterBody`, …) are imported as values (`import { LoginBody } from '@fixit/contracts'`); the same name is then usable as the type.
  - Numbers inside template literals are wrapped in `String(…)`.
  - `@prisma/client` may only be imported in `infra/`, `modules/**/mappers*.ts`, `*.repo.ts`, `prisma/`, `test/` and `*.test.ts` (lint). Services use `PrismaService` only.
- Every `@Post` that returns a body gets `@HttpCode(200)`; every 204 route gets `@HttpCode(204)` (Nest's POST default is 201).
- If `pnpm lint` flags plan code with `no-unsafe-*`, `no-unnecessary-type-assertion`, `no-unnecessary-condition` or `restrict-template-expressions`, apply the smallest fix the message names. Never add `eslint-disable`. If the fix needs more than 2 changed lines, **STOP** and write a blocker.
- If a library API differs from what the code assumes (NestJS 11, Express 5, Prisma 6, `@nestjs/jwt` 11, `cookie-parser` 1, `google-auth-library` 10, supertest 7, zod 4), **STOP** and write a blocker.
- Never set `PRISMA_USER_CONSENT_FOR_DANGEROUS_AI_ACTION`. No schema change or migration is needed in this milestone (`User`, `RefreshToken`, `AuthToken` exist since M14). If you think one is needed, **STOP**.

Planner's decisions the executor must follow (T1 records D-1…D-3 as decision 008):
- **D-1 Per-route rate limits use our own `RateLimitGuard`.** `@nestjs/throttler` v6 applies every named throttler to every route and has no per-route tracker for "IP + email" or "user". So the global `ThrottlerGuard` keeps only the M14 default (300/min per IP), and the ARCH §6.3 table is enforced by `common/rate-limit/` (`@RateLimit('login')` + `RateLimitGuard` + in-memory fixed-window `RateLimiter` driven by the injected `Clock`). Same in-memory, single-instance semantics as ARCH §6.3/§10.2; testable with `FakeClock`. Global guard order: Throttler → JwtAuth → Roles → RateLimit (so `resend-confirmation` can key on the user id). `login` and `admin/login` share the same buckets. Exceeding → `429 RATE_LIMITED`.
- **D-2 `sid` claim.** The access token carries `sid` = the refresh-token family id (`{ sub, roles, sid, iat, exp }`). `AccessTokenClaims.sid` is optional (tokens without it stay valid). `POST /me/password` revokes every family except `sid` ("other sessions", ARCH §3.1/§6.1): the `fx_rt` cookie (Path `/api/auth`) is not sent to `/api/me/password`, so the server can't learn the current family any other way.
- **D-3 Google details.** The Google state + PKCE verifier + `next` + `intent` live in cookie `fx_gs`: a JWT (HS256, `JWT_ACCESS_SECRET`, `typ: 'google_state'`, 10 min), `HttpOnly; SameSite=Lax; Path=/api/auth/google; Max-Age=600` (ARCH §6.1 "signed, httpOnly, 10-minute cookie"; no new secret). Callback failures (state mismatch, missing cookie, Google error, exchange failure, unverified email, **admin account**) redirect to `${APP_ORIGIN}/login?error=google_cancelled` (existing S5 copy); a suspended account redirects to `${APP_ORIGIN}/login?error=suspended`. Success: refresh cookie + `302 ${APP_ORIGIN}/auth/google/done?next=…&intent=…` (only the params that are set; `next` must be a same-site relative path, else dropped). A suspended account is never linked. Google's `name` becomes `fullName` (trimmed, ≤ 80 chars; < 2 chars → `Fixit user`). The OAuth client is behind an abstract `GoogleIdentity` so tests fake it.
- **D-4 Error shapes (same as the M04 mocks).** Bad credentials (both login routes) → `401 UNAUTHENTICATED` with `details.rule = 'invalid_credentials'`. Suspended (password correct) on `/auth/login` → `401 ACCOUNT_SUSPENDED`; on `/auth/admin/login` any failure is the same `invalid_credentials`. Token problems (`confirm-email`, `reset-password`) → `422 RULE_VIOLATION token_invalid`. Email taken → `409 CONFLICT email_taken`. Rule failures in `/me/password` → `422 current_password_wrong` / `password_reused`; clearing the mobile as a published provider → `422 mobile_missing` (BR-23).
- **D-5 Refresh/logout rules.** "Same origin" = if `Sec-Fetch-Site` is present it must be `same-origin` (and `Origin`, if present, must equal `APP_ORIGIN`'s origin); if absent, `Origin` must equal it. Anything else → `401 UNAUTHENTICATED`, cookie untouched. Refresh: no cookie / unknown token / expired → 401 and the cookie is cleared; a revoked or already-rotated token → **revoke the whole family** → 401, cookie cleared; suspended user → family revoked → `401 ACCOUNT_SUSPENDED`. Rotation is claimed with a conditional `updateMany` inside a transaction, so two concurrent refreshes with one token count as reuse. New refresh rows expire `REFRESH_TOKEN_TTL_DAYS` after the rotation (sliding). Logout: origin check, revoke the presented token's family if the cookie maps to a row, always clear the cookie, `204` (also with no cookie).
- **D-6 Email tokens.** 32 random bytes, base64url in the link, SHA-256 hex in `AuthToken.tokenHash`. TTLs in contracts `AUTH_TOKEN_TTL_MS` (24 h confirm, 1 h reset). Confirm: unknown hash → `token_invalid`; user already confirmed → `{status:'already_confirmed'}` (even if the token is used or expired — reopening the link, M04 AC2); used/expired → `token_invalid`. Reset: unknown/used/expired → `token_invalid`; success sets the new hash, marks **every** unused reset token of the user used, and revokes **all** refresh tokens. Forgot: always 204; emails a reset link to any existing account (Google-only too — that adds a password, ARCH §6.1). Resend: already confirmed → 204 and no email.
- **D-7 Times.** Every DB timestamp the services write or compare (`expiresAt`, `usedAt`, `revokedAt`, `emailConfirmedAt`) comes from the injected `Clock`. JWT `iat/exp` come from the JWT library's wall clock (it also verifies them); that is the only exception.
- **D-8 Notifications.** `NotificationsService.confirmEmail()` and `.passwordReset()` render `infra/mail/templates/auth.ts` (subjects from SPEC §8.6, body copy below) and are **awaited** after the DB write but catch and log every failure, so the request never fails and tests can read `MemoryMailService.outbox` right after the response. Logs never contain the address or the token.
- **D-9 Matrix plumbing.** `MatrixCall` gains `headers`, fixtures may be async, and `MatrixWorld` gains passwords (`demo1234` for every persona), a dedicated login user `m-login@matrix.test` (not a persona, so other rows can't change its password) and helpers that mint a fresh refresh token / email token per call (a refresh token is single-use, and each persona calls the fixture once).
- **D-10 Module layout.** `TokensModule` (`modules/auth/tokens.*`) ← `AccountModule` (`modules/account/`: `MeService`, `AccountService`, `AccountController` for `/me`, `/me/password`) ← `AuthModule` (`modules/auth/`: `AuthController`, `GoogleController`, `AuthService`, `GoogleService`, `GoogleIdentity`) + `NotificationsModule` (`modules/notifications/`). No module cycle.
- **D-11 Web.** No screen or component changes: the M04 screens already call the §3.1 endpoints through `http()`, keep the access token in memory, map `RATE_LIMITED`/`ACCOUNT_SUSPENDED`/`invalid_credentials`, and the mock `resolveActor` already reads real JWT payloads (D2). M15 adds one web test (AC5) and switches the `.env.example` default to `catalog,providers,requests,reviews,admin`.

## File map
| File | Create/Modify | Responsibility |
|---|---|---|
| `docs/decisions/008-auth-api-details.md` | Create | records D-1…D-3 |
| `contracts/src/auth/schemas.ts` (+ `schemas.test.ts`) | Modify | `AccessTokenClaims.sid`, `GoogleStartQuery`, `GoogleCallbackQuery` |
| `contracts/src/auth/tokens.ts` (+ `tokens.test.ts`) | Create | `AUTH_TOKEN_TTL_MS` |
| `contracts/src/endpoints.ts`, `contracts/src/index.ts` | Modify | Google query schemas; export tokens |
| `api/package.json`, `api/src/app.setup.ts` | Modify | `cookie-parser`, `google-auth-library`; `cookieParser()` |
| `api/src/infra/crypto/tokens.ts` (+ test) | Create | `randomToken`, `sha256`, `pkceChallenge` |
| `api/src/common/errors/app-error.ts` (+ test) | Modify | `invalidCredentials()`, `rateLimited()` |
| `api/src/infra/mail/templates/auth.ts` (+ test) | Create | confirmation + reset emails |
| `api/src/modules/notifications/notifications.{service,module}.ts` (+ test) | Create | after-commit auth emails |
| `api/src/common/rate-limit/{rate-limiter,rules,rate-limit.decorator,rate-limit.guard}.ts` (+ tests) | Create | D-1 |
| `api/src/app.module.ts` | Modify | RateLimit guard/limiter, Auth/Account modules |
| `api/src/common/auth/auth-user.ts`, `common/guards/jwt-auth.guard.ts`, `guards.test.ts`, `api/test/tokens.ts` | Modify | `sessionId` from `sid` |
| `api/src/modules/account/mappers.ts` (+ test) | Create | `ME_SELECT`, `toMe()` |
| `api/src/modules/account/me.service.ts`, `account.module.ts` | Create | `MeService.load()` |
| `api/src/modules/auth/cookies.ts` (+ test) | Create | cookie options, `readCookie`, `userAgentOf` |
| `api/src/modules/auth/origin.ts` (+ test) | Create | `isSameOriginRequest()` |
| `api/src/modules/auth/tokens.service.ts`, `tokens.module.ts` | Create | access JWT + refresh families |
| `api/src/modules/auth/email-tokens.repo.ts` | Create | confirm/reset tokens |
| `api/src/modules/auth/auth.service.ts`, `auth.controller.ts`, `auth.module.ts` | Create | §3.1 routes except Google and `/me*` |
| `api/src/modules/account/account.service.ts`, `account.controller.ts` | Create | `PATCH /me`, `POST /me/password` |
| `api/src/modules/auth/google-identity.ts`, `safe-next.ts` (+ test), `google.service.ts`, `google.controller.ts` | Create | Google sign-in |
| `api/test/app.ts`, `api/test/auth-helpers.ts` | Modify / Create | harness options, users, cookies, mail helpers |
| `api/test/world.ts`, `matrix-fixtures.ts`, `authz-matrix.int.test.ts` | Modify | D-9 + 14 auth rows |
| `api/test/auth-login.int.test.ts`, `auth-register.int.test.ts`, `auth-session.int.test.ts`, `auth-password.int.test.ts`, `account.int.test.ts`, `auth-google.int.test.ts`, `rate-limit.int.test.ts` | Create | integration tests |
| `web/src/mocks/lib/identity.test.ts` | Create | AC5: real JWT payload → mock actor |
| `.env.example` | Modify | web default mock domains |

## Tasks

### T1 — Start tag, branch, decision record 008
- [x] done
**Files:** `docs/decisions/008-auth-api-details.md`
**Context:** CLAUDE.md "Changing an approved decision needs a record"; ARCH §6.2 (claims), §6.3 (rate limits via `@nestjs/throttler`), §6.1 (Google).
**Do:**
1. `git tag m15-start && git switch -c m15-auth-api`
2. Create `docs/decisions/008-auth-api-details.md`:
```md
# 008 — Auth API: per-route rate-limit guard, `sid` claim, Google state cookie
Date: 2026-11-30 · Status: accepted · Milestone: M15

## Context
ARCHITECTURE §6.3 names `@nestjs/throttler` for the rate-limit table, §6.2 lists the access-token claims as `{ sub, roles, iat, exp }`, and §6.1 asks for a "signed, httpOnly, 10-minute" Google state cookie without naming a secret.
- `@nestjs/throttler` v6 applies every named throttler to every route and cannot key one route by IP + email and another by user id.
- `POST /me/password` must revoke the user's *other* sessions, but the refresh cookie (`Path=/api/auth`) is not sent to `/api/me/password`, so the server cannot tell which session is current.

## Decision
1. The global `ThrottlerGuard` keeps one default limit (300/min per IP). The §6.3 per-route table is enforced by our own `RateLimitGuard` + `@RateLimit(key)` + in-memory fixed-window `RateLimiter` (driven by the injected `Clock`). Same single-instance, in-memory semantics. Guard order: Throttler → JwtAuth → Roles → RateLimit. `login` and `admin/login` share buckets.
2. The access token adds an optional `sid` claim = the refresh-token family id. `POST /me/password` revokes every family except `sid`.
3. The Google state cookie `fx_gs` is a JWT signed with `JWT_ACCESS_SECRET` (`typ: 'google_state'`, 10 min) holding state, PKCE verifier, `next` and `intent`; `HttpOnly; SameSite=Lax; Path=/api/auth/google`. Callback failures (incl. an admin email) redirect to `/login?error=google_cancelled`; a suspended account to `/login?error=suspended`.

## Consequences
- `AccessTokenClaims.sid` is optional; mocks and old tokens still parse.
- No new environment variables.
- If the API ever runs on more than one instance, both the throttler and `RateLimiter` need a shared store (same caveat as ARCHITECTURE §10.2).
```
**Verify:** `git status` shows the new file on branch `m15-auth-api`; `git tag --list m15-start` prints `m15-start`.
**Commit:** `git commit -m "docs: decision 008 auth API details (M15-T1)"`

### T2 — Contracts: `sid` claim, Google query schemas, email-token TTLs
- [x] done
**Files:** `contracts/src/auth/schemas.ts`, `contracts/src/auth/schemas.test.ts`, `contracts/src/auth/tokens.ts`, `contracts/src/auth/tokens.test.ts`, `contracts/src/endpoints.ts`, `contracts/src/index.ts`
**Context:** D-2, D-3, D-6; ARCH §2.5 `AccessTokenClaims`, §3.1 Google rows.
**Do:**
1. In `contracts/src/auth/schemas.ts` replace `AccessTokenClaims` with:
```ts
export const AccessTokenClaims = z.object({
  sub: Id,
  roles: z.array(Role),
  sid: z.string().min(1).max(64).optional(), // refresh-token family (decision 008)
  iat: z.number(),
  exp: z.number(),
});
export type AccessTokenClaims = z.infer<typeof AccessTokenClaims>;
```
2. Append to the same file:
```ts
/** GET /auth/google — browser navigation, so bad values are ignored instead of failing (decision 008). */
export const GoogleStartQuery = z.object({
  next: z.string().max(2048).optional().catch(undefined),
  intent: SignupIntent.optional().catch(undefined),
});
export type GoogleStartQuery = z.infer<typeof GoogleStartQuery>;

/** GET /auth/google/callback — Google's redirect. Never fails to parse; the service decides. */
export const GoogleCallbackQuery = z.object({
  code: z.string().max(2048).optional().catch(undefined),
  state: z.string().max(512).optional().catch(undefined),
  error: z.string().max(200).optional().catch(undefined),
});
export type GoogleCallbackQuery = z.infer<typeof GoogleCallbackQuery>;
```
3. Create `contracts/src/auth/tokens.ts`:
```ts
/** ARCH §6.1: confirmation links live 24 h, reset links 1 h. */
export const AUTH_TOKEN_TTL_MS = {
  confirm_email: 24 * 3_600_000,
  reset_password: 3_600_000,
} as const;
export type EmailTokenType = keyof typeof AUTH_TOKEN_TTL_MS;
```
4. In `contracts/src/index.ts` add `export * from './auth/tokens';` after `export * from './auth/names';`.
5. In `contracts/src/endpoints.ts`: add `GoogleCallbackQuery, GoogleStartQuery` to the `./auth/schemas` import; in `auth_google` replace the inline `query: z.object({...})` with `query: GoogleStartQuery,`; in `auth_google_callback` add `query: GoogleCallbackQuery,` after `owner: 'none',`. If `z` is no longer used in `endpoints.ts`, remove its import (typecheck tells you).
**Test:** append to `contracts/src/auth/schemas.test.ts` (add the imports `AccessTokenClaims, GoogleCallbackQuery, GoogleStartQuery` from `./schemas` if missing):
```ts
describe('AccessTokenClaims (decision 008)', () => {
  it('accepts tokens with and without sid', () => {
    expect(AccessTokenClaims.parse({ sub: 'u-1', roles: ['customer'], iat: 1, exp: 2 }).sid).toBeUndefined();
    expect(AccessTokenClaims.parse({ sub: 'u-1', roles: ['customer'], sid: 'fam-1', iat: 1, exp: 2 }).sid).toBe(
      'fam-1',
    );
  });
});

describe('Google query schemas', () => {
  it('ignores bad start values', () => {
    expect(GoogleStartQuery.parse({ next: '/requests', intent: 'admin' })).toEqual({ next: '/requests' });
    expect(GoogleStartQuery.parse({ next: ['a', 'b'] })).toEqual({});
  });
  it('never fails on the callback', () => {
    expect(GoogleCallbackQuery.parse({ code: 'c', state: 's' })).toEqual({ code: 'c', state: 's' });
    expect(GoogleCallbackQuery.parse({ code: ['x'], state: 'x'.repeat(600), error: 'access_denied' })).toEqual({
      error: 'access_denied',
    });
  });
});
```
Create `contracts/src/auth/tokens.test.ts`:
```ts
import { describe, expect, it } from 'vitest';
import { AUTH_TOKEN_TTL_MS } from './tokens';

describe('AUTH_TOKEN_TTL_MS', () => {
  it('is 24 h for confirmation and 1 h for reset (ARCH §6.1)', () => {
    expect(AUTH_TOKEN_TTL_MS.confirm_email).toBe(86_400_000);
    expect(AUTH_TOKEN_TTL_MS.reset_password).toBe(3_600_000);
  });
});
```
**Verify:** `VITEST_MAX_WORKERS=1 pnpm --filter @fixit/contracts test` passes; then `pnpm format && VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git commit -m "feat(contracts): sid claim, Google query schemas, auth token TTLs (M15-T2)"`

### T3 — API dependencies and `cookie-parser`
- [x] done
**Files:** `api/package.json`, `api/src/app.setup.ts`
**Context:** ARCH D15 (`cookie-parser`, `google-auth-library`).
**Do:**
1. `pnpm --filter @fixit/api add cookie-parser google-auth-library && pnpm --filter @fixit/api add -D @types/cookie-parser`
2. In `api/src/app.setup.ts` add `import cookieParser from 'cookie-parser';` and, right after `app.use(helmet());`, add:
```ts
  app.use(cookieParser()); // fx_rt / fx_gs (ARCH §6.2, decision 008); unsigned — values are opaque tokens or JWTs
```
**Verify:** `pnpm --filter @fixit/api typecheck` passes; `pnpm format && VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git commit -m "chore(api): add cookie-parser and google-auth-library (M15-T3)"`

### T4 — Crypto helpers: random tokens, SHA-256, PKCE challenge
- [x] done
**Files:** `api/src/infra/crypto/tokens.ts`, `api/src/infra/crypto/tokens.test.ts`
**Context:** ARCH §6.1 (random 32 bytes, stored as SHA-256), §6.2, D-3 (PKCE S256).
**Do:** create `api/src/infra/crypto/tokens.ts`:
```ts
import { createHash, randomBytes } from 'node:crypto';

/** 32 random bytes, base64url (43 chars): refresh tokens, email-link tokens, OAuth state, PKCE verifier. */
export const randomToken = (): string => randomBytes(32).toString('base64url');

/** What the DB stores instead of a raw token (ARCH §6.1/§6.2). */
export const sha256 = (value: string): string => createHash('sha256').update(value).digest('hex');

/** RFC 7636 S256: base64url(SHA-256(verifier)). */
export const pkceChallenge = (verifier: string): string =>
  createHash('sha256').update(verifier).digest('base64url');
```
**Test:** `api/src/infra/crypto/tokens.test.ts`:
```ts
import { describe, expect, it } from 'vitest';
import { pkceChallenge, randomToken, sha256 } from './tokens';

describe('crypto tokens', () => {
  it('randomToken is 43 base64url chars and unique', () => {
    const a = randomToken();
    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(randomToken()).not.toBe(a);
  });
  it('sha256 is hex and stable', () => {
    expect(sha256('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });
  it('pkceChallenge matches the RFC 7636 example', () => {
    expect(pkceChallenge('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk')).toBe(
      'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
    );
  });
});
```
**Verify:** `VITEST_MAX_WORKERS=1 pnpm --filter @fixit/api test:unit` passes; `pnpm format && VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git commit -m "feat(api): token crypto helpers (M15-T4)"`

### T5 — `AppError.invalidCredentials()` and `AppError.rateLimited()`
- [x] done
**Files:** `api/src/common/errors/app-error.ts`, `api/src/common/errors/app-error.test.ts`
**Context:** D-4; ARCH §2.4 (`RATE_LIMITED` 429), SPEC S5.E8.
**Do:** in `AppError` add two static factories after `suspended()`:
```ts
  /** D-4: same answer for unknown email, wrong password, Google-only account, non-admin on admin login. */
  static invalidCredentials(): AppError {
    return new AppError(401, 'UNAUTHENTICATED', 'Invalid credentials', {
      details: { rule: 'invalid_credentials' },
    });
  }
  static rateLimited(): AppError {
    return new AppError(429, 'RATE_LIMITED', 'Too many requests');
  }
```
**Test:** append to `app-error.test.ts`:
```ts
describe('auth factories (M15)', () => {
  it('invalidCredentials → 401 UNAUTHENTICATED with rule', () => {
    const e = AppError.invalidCredentials();
    expect([e.status, e.code, e.extra.details?.rule]).toEqual([401, 'UNAUTHENTICATED', 'invalid_credentials']);
  });
  it('rateLimited → 429 RATE_LIMITED', () => {
    const e = AppError.rateLimited();
    expect([e.status, e.code]).toEqual([429, 'RATE_LIMITED']);
  });
});
```
(Add `describe/expect/it` and `AppError` imports only if the file doesn't have them.)
**Verify:** `VITEST_MAX_WORKERS=1 pnpm --filter @fixit/api test:unit` passes; `pnpm format && VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git commit -m "feat(api): invalidCredentials and rateLimited errors (M15-T5)"`

### T6 — Auth email templates
- [x] done
**Files:** `api/src/infra/mail/templates/auth.ts`, `api/src/infra/mail/templates/auth.test.ts`
**Context:** SPEC §8.6 subjects `Confirm your email for Fixit`, `Reset your Fixit password`; ARCH §7.8 (plain text + minimal HTML); D-8.
**Do:** create `api/src/infra/mail/templates/auth.ts`:
```ts
import type { MailMessage } from '../mail.service';

const escapeHtml = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const firstName = (fullName: string): string => fullName.trim().split(/\s+/)[0] ?? '';

interface AuthMailInput {
  to: string;
  fullName: string;
  link: string;
}

/** SPEC §8.6 "Email confirmation". */
export function confirmEmailMail({ to, fullName, link }: AuthMailInput): MailMessage {
  const name = firstName(fullName);
  return {
    to,
    subject: 'Confirm your email for Fixit',
    text: [
      `Hi ${name},`,
      '',
      'Confirm your email to finish setting up your Fixit account:',
      link,
      '',
      "This link works for 24 hours. If you didn't create a Fixit account, you can ignore this email.",
    ].join('\n'),
    html: [
      `<p>Hi ${escapeHtml(name)},</p>`,
      '<p>Confirm your email to finish setting up your Fixit account:</p>',
      `<p><a href="${escapeHtml(link)}">Confirm your email</a></p>`,
      "<p>This link works for 24 hours. If you didn't create a Fixit account, you can ignore this email.</p>",
    ].join('\n'),
  };
}

/** SPEC §8.6 "Password reset". */
export function passwordResetMail({ to, fullName, link }: AuthMailInput): MailMessage {
  const name = firstName(fullName);
  return {
    to,
    subject: 'Reset your Fixit password',
    text: [
      `Hi ${name},`,
      '',
      'We got a request to reset your Fixit password. Choose a new one here:',
      link,
      '',
      "This link works for 1 hour. If you didn't ask for this, you can ignore this email. Your password won't change.",
    ].join('\n'),
    html: [
      `<p>Hi ${escapeHtml(name)},</p>`,
      '<p>We got a request to reset your Fixit password. Choose a new one here:</p>',
      `<p><a href="${escapeHtml(link)}">Reset your password</a></p>`,
      "<p>This link works for 1 hour. If you didn't ask for this, you can ignore this email. Your password won't change.</p>",
    ].join('\n'),
  };
}
```
**Test:** `api/src/infra/mail/templates/auth.test.ts`:
```ts
import { describe, expect, it } from 'vitest';
import { confirmEmailMail, passwordResetMail } from './auth';

const input = { to: 'ama@x.test', fullName: 'Ama <b>Perera</b>', link: 'http://localhost:5173/auth/confirm?token=abc' };

describe('auth mail templates', () => {
  it('confirmation: SPEC §8.6 subject, link in text and html', () => {
    const m = confirmEmailMail(input);
    expect(m.subject).toBe('Confirm your email for Fixit');
    expect(m.to).toBe('ama@x.test');
    expect(m.text).toContain(input.link);
    expect(m.html).toContain('href="http://localhost:5173/auth/confirm?token=abc"');
    expect(m.text.startsWith('Hi Ama,')).toBe(true);
  });
  it('reset: SPEC §8.6 subject', () => {
    const m = passwordResetMail({ ...input, link: 'http://localhost:5173/reset-password?token=xyz' });
    expect(m.subject).toBe('Reset your Fixit password');
    expect(m.text).toContain('/reset-password?token=xyz');
  });
  it('escapes HTML in names', () => {
    expect(confirmEmailMail({ ...input, fullName: '<script> x' }).html).toContain('Hi &lt;script&gt;,');
  });
});
```
**Verify:** `VITEST_MAX_WORKERS=1 pnpm --filter @fixit/api test:unit` passes; `pnpm format && VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git commit -m "feat(api): confirmation and reset email templates (M15-T6)"`

### T7 — `NotificationsService` (auth events)
- [x] done
**Files:** `api/src/modules/notifications/notifications.service.ts`, `api/src/modules/notifications/notifications.module.ts`, `api/src/modules/notifications/notifications.service.test.ts`
**Context:** ARCH §7.8, D8; D-8. Links: `${APP_ORIGIN}/auth/confirm?token=…` (S8 route), `${APP_ORIGIN}/reset-password?token=…` (S10 route, reads `token`).
**Do:**
1. `api/src/modules/notifications/notifications.service.ts`:
```ts
import { Inject, Injectable, Logger } from '@nestjs/common';
import { ENV } from '../../config/config.module';
import type { Env } from '../../config/env.schema';
import { MailService, type MailMessage } from '../../infra/mail/mail.service';
import { confirmEmailMail, passwordResetMail } from '../../infra/mail/templates/auth';

export interface MailRecipient {
  email: string;
  fullName: string;
}

/** ARCH §7.8: one method per SPEC §8.6 event. Called after commit; never throws (D8). */
@Injectable()
export class NotificationsService {
  private readonly logger = new Logger('Notifications');

  constructor(
    private readonly mail: MailService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  async confirmEmail(user: MailRecipient, rawToken: string): Promise<void> {
    const link = this.link('/auth/confirm', rawToken);
    await this.safeSend('confirm_email', confirmEmailMail({ to: user.email, fullName: user.fullName, link }));
  }

  async passwordReset(user: MailRecipient, rawToken: string): Promise<void> {
    const link = this.link('/reset-password', rawToken);
    await this.safeSend('password_reset', passwordResetMail({ to: user.email, fullName: user.fullName, link }));
  }

  private link(path: string, rawToken: string): string {
    const url = new URL(path, this.env.APP_ORIGIN);
    url.searchParams.set('token', rawToken);
    return url.toString();
  }

  private async safeSend(event: string, message: MailMessage): Promise<void> {
    try {
      await this.mail.send(message);
    } catch (e) {
      // No address or token in logs (D-8).
      this.logger.error(`${event} email failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
}
```
2. `api/src/modules/notifications/notifications.module.ts`:
```ts
import { Module } from '@nestjs/common';
import { NotificationsService } from './notifications.service';

@Module({ providers: [NotificationsService], exports: [NotificationsService] })
export class NotificationsModule {}
```
**Test:** `notifications.service.test.ts`:
```ts
import { describe, expect, it } from 'vitest';
import { testEnv } from '../../../test/env';
import { MailService } from '../../infra/mail/mail.service';
import { MemoryMailService } from '../../infra/mail/memory.mail';
import { NotificationsService } from './notifications.service';

class FailingMail extends MailService {
  send(): Promise<void> {
    return Promise.reject(new Error('smtp down'));
  }
}
const user = { email: 'ama@x.test', fullName: 'Ama Perera' };

describe('NotificationsService', () => {
  it('sends the confirmation link built from APP_ORIGIN', async () => {
    const mail = new MemoryMailService();
    await new NotificationsService(mail, testEnv()).confirmEmail(user, 'tok_123');
    expect(mail.last()?.subject).toBe('Confirm your email for Fixit');
    expect(mail.last()?.text).toContain('http://localhost:5173/auth/confirm?token=tok_123');
  });
  it('sends the reset link', async () => {
    const mail = new MemoryMailService();
    await new NotificationsService(mail, testEnv()).passwordReset(user, 'tok_456');
    expect(mail.last()?.text).toContain('http://localhost:5173/reset-password?token=tok_456');
  });
  it('never throws when the mail transport fails (D8)', async () => {
    await expect(new NotificationsService(new FailingMail(), testEnv()).confirmEmail(user, 't')).resolves.toBeUndefined();
  });
});
```
**Verify:** `VITEST_MAX_WORKERS=1 pnpm --filter @fixit/api test:unit` passes; `pnpm format && VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git commit -m "feat(api): NotificationsService for auth emails (M15-T7)"`

### T8 — `RateLimiter` (in-memory fixed window on the Clock)
- [x] done
**Files:** `api/src/common/rate-limit/rate-limiter.ts`, `api/src/common/rate-limit/rate-limiter.test.ts`
**Context:** D-1; ARCH §6.3.
**Do:** create `rate-limiter.ts`:
```ts
import { Injectable } from '@nestjs/common';
import { Clock } from '../../infra/clock/clock';

interface Window {
  count: number;
  resetAt: number;
}
const SWEEP_AT = 10_000; // entries; expired windows are dropped once the map grows past this

/** D-1: fixed windows per key, in memory (single API instance, ARCH §10.2). */
@Injectable()
export class RateLimiter {
  private readonly windows = new Map<string, Window>();

  constructor(private readonly clock: Clock) {}

  /** Counts one hit; true while the count is within `limit` for the current window. */
  hit(key: string, limit: number, windowMs: number): boolean {
    const now = this.clock.now().getTime();
    if (this.windows.size > SWEEP_AT) this.sweep(now);
    const w = this.windows.get(key);
    if (w === undefined || now >= w.resetAt) {
      this.windows.set(key, { count: 1, resetAt: now + windowMs });
      return limit >= 1;
    }
    w.count += 1;
    return w.count <= limit;
  }

  /** Tests only: forget every window. */
  reset(): void {
    this.windows.clear();
  }

  private sweep(now: number): void {
    for (const [key, w] of this.windows) if (now >= w.resetAt) this.windows.delete(key);
  }
}
```
**Test:** `rate-limiter.test.ts`:
```ts
import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../infra/clock/clock';
import { RateLimiter } from './rate-limiter';

const start = new Date('2026-11-22T04:30:00.000Z');

describe('RateLimiter', () => {
  it('allows `limit` hits per window, then refuses', () => {
    const l = new RateLimiter(new FakeClock(start));
    const results = Array.from({ length: 6 }, () => l.hit('login:ip|a@x.test', 5, 60_000));
    expect(results).toEqual([true, true, true, true, true, false]);
  });
  it('opens a new window after windowMs', () => {
    const clock = new FakeClock(start);
    const l = new RateLimiter(clock);
    expect(l.hit('resend:u1', 1, 60_000)).toBe(true);
    expect(l.hit('resend:u1', 1, 60_000)).toBe(false);
    clock.advance(59_999);
    expect(l.hit('resend:u1', 1, 60_000)).toBe(false);
    clock.advance(1);
    expect(l.hit('resend:u1', 1, 60_000)).toBe(true);
  });
  it('keys are independent; reset() clears all', () => {
    const l = new RateLimiter(new FakeClock(start));
    expect(l.hit('a', 1, 1000)).toBe(true);
    expect(l.hit('b', 1, 1000)).toBe(true);
    expect(l.hit('a', 1, 1000)).toBe(false);
    l.reset();
    expect(l.hit('a', 1, 1000)).toBe(true);
  });
});
```
**Verify:** `VITEST_MAX_WORKERS=1 pnpm --filter @fixit/api test:unit` passes; `pnpm format && VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git commit -m "feat(api): in-memory RateLimiter on the injected clock (M15-T8)"`

### T9 — Rate-limit rules table and keys
- [x] done
**Files:** `api/src/common/rate-limit/rules.ts`, `api/src/common/rate-limit/rules.test.ts`
**Context:** ARCH §6.3 rate-limit table (exact numbers below); D-1.
**Do:** create `rules.ts`:
```ts
export type Tracker = 'ip' | 'email' | 'ip+email' | 'user';
export interface RateRule {
  name: string; // bucket name; routes that share a name share the count
  limit: number;
  windowMs: number;
  by: Tracker;
}

const MIN = 60_000;
const HOUR = 3_600_000;

/** ARCH §6.3. `login` is used by both /auth/login and /auth/admin/login (shared buckets). */
export const RATE_LIMITS = {
  login: [
    { name: 'login-min', limit: 5, windowMs: MIN, by: 'ip+email' },
    { name: 'login-hour', limit: 20, windowMs: HOUR, by: 'ip+email' },
  ],
  register: [{ name: 'register', limit: 5, windowMs: HOUR, by: 'ip' }],
  forgotPassword: [
    { name: 'forgot-email', limit: 3, windowMs: HOUR, by: 'email' },
    { name: 'forgot-ip', limit: 10, windowMs: HOUR, by: 'ip' },
  ],
  resetPassword: [{ name: 'reset', limit: 10, windowMs: HOUR, by: 'ip' }],
  confirmEmail: [{ name: 'confirm', limit: 10, windowMs: HOUR, by: 'ip' }],
  resendConfirmation: [{ name: 'resend', limit: 1, windowMs: MIN, by: 'user' }],
  refresh: [{ name: 'refresh', limit: 30, windowMs: MIN, by: 'ip' }],
} as const satisfies Record<string, readonly RateRule[]>;
export type RateLimitKey = keyof typeof RATE_LIMITS;

export interface RateSubject {
  ip: string;
  email: string; // '' when the body has none
  userId: string | null;
}

function tracker(by: Tracker, s: RateSubject): string {
  switch (by) {
    case 'ip':
      return s.ip;
    case 'email':
      return s.email;
    case 'ip+email':
      return `${s.ip}|${s.email}`;
    case 'user':
      return s.userId ?? `ip:${s.ip}`;
  }
}

export function rateKeys(rules: readonly RateRule[], s: RateSubject): { key: string; rule: RateRule }[] {
  return rules.map((rule) => ({ rule, key: `${rule.name}:${tracker(rule.by, s)}` }));
}

/** The raw body's email, normalised like contracts `Email` (trim + lowercase). Guards run before validation. */
export function emailOf(body: unknown): string {
  if (typeof body !== 'object' || body === null) return '';
  const value: unknown = (body as Record<string, unknown>)['email'];
  return typeof value === 'string' ? value.trim().toLowerCase() : '';
}
```
**Test:** `rules.test.ts`:
```ts
import { describe, expect, it } from 'vitest';
import { emailOf, RATE_LIMITS, rateKeys } from './rules';

const s = { ip: '10.0.0.1', email: 'ama@x.test', userId: 'u-1' };

describe('rate-limit rules (ARCH §6.3)', () => {
  it('matches the table', () => {
    expect(RATE_LIMITS.login.map((r) => [r.limit, r.windowMs, r.by])).toEqual([
      [5, 60_000, 'ip+email'],
      [20, 3_600_000, 'ip+email'],
    ]);
    expect(RATE_LIMITS.resendConfirmation[0]).toMatchObject({ limit: 1, windowMs: 60_000, by: 'user' });
    expect(RATE_LIMITS.refresh[0]).toMatchObject({ limit: 30, windowMs: 60_000, by: 'ip' });
  });
  it('builds one key per rule from the tracker', () => {
    expect(rateKeys(RATE_LIMITS.login, s).map((k) => k.key)).toEqual([
      'login-min:10.0.0.1|ama@x.test',
      'login-hour:10.0.0.1|ama@x.test',
    ]);
    expect(rateKeys(RATE_LIMITS.forgotPassword, s).map((k) => k.key)).toEqual([
      'forgot-email:ama@x.test',
      'forgot-ip:10.0.0.1',
    ]);
    expect(rateKeys(RATE_LIMITS.resendConfirmation, s)[0]?.key).toBe('resend:u-1');
    expect(rateKeys(RATE_LIMITS.resendConfirmation, { ...s, userId: null })[0]?.key).toBe('resend:ip:10.0.0.1');
  });
  it('emailOf normalises and tolerates junk', () => {
    expect(emailOf({ email: '  Ama@X.Test ' })).toBe('ama@x.test');
    expect(emailOf({ email: 5 })).toBe('');
    expect(emailOf(undefined)).toBe('');
  });
});
```
**Verify:** `VITEST_MAX_WORKERS=1 pnpm --filter @fixit/api test:unit` passes; `pnpm format && VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git commit -m "feat(api): rate-limit rules table (M15-T9)"`

### T10 — `@RateLimit()` decorator and `RateLimitGuard` (global)
- [x] done
**Files:** `api/src/common/rate-limit/rate-limit.decorator.ts`, `api/src/common/rate-limit/rate-limit.guard.ts`, `api/src/common/rate-limit/rate-limit.guard.test.ts`, `api/src/app.module.ts`
**Context:** D-1 (guard order Throttler → JwtAuth → Roles → RateLimit).
**Do:**
1. `rate-limit.decorator.ts`:
```ts
import { SetMetadata, type CustomDecorator } from '@nestjs/common';
import type { RateLimitKey } from './rules';

export const RATE_LIMIT_KEY = 'fixit:rateLimit';
/** ARCH §6.3 per-route limit (decision 008). */
export const RateLimit = (key: RateLimitKey): CustomDecorator => SetMetadata(RATE_LIMIT_KEY, key);
```
2. `rate-limit.guard.ts`:
```ts
import { Injectable, type CanActivate, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AppError } from '../errors/app-error';
import type { AppRequest } from '../http/app-request';
import { RATE_LIMIT_KEY } from './rate-limit.decorator';
import { RateLimiter } from './rate-limiter';
import { emailOf, RATE_LIMITS, rateKeys, type RateLimitKey } from './rules';

/** Runs after JwtAuthGuard/RolesGuard so `user` trackers see req.user. Every rule counts; any over → 429. */
@Injectable()
export class RateLimitGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly limiter: RateLimiter,
  ) {}

  canActivate(ctx: ExecutionContext): boolean {
    const key = this.reflector.get<RateLimitKey | undefined>(RATE_LIMIT_KEY, ctx.getHandler());
    if (key === undefined) return true;
    const req = ctx.switchToHttp().getRequest<AppRequest>();
    const subject = { ip: req.ip ?? 'unknown', email: emailOf(req.body), userId: req.user?.id ?? null };
    const allowed = rateKeys(RATE_LIMITS[key], subject).map(({ key: k, rule }) =>
      this.limiter.hit(k, rule.limit, rule.windowMs),
    );
    if (allowed.includes(false)) throw AppError.rateLimited();
    return true;
  }
}
```
3. In `api/src/app.module.ts`: import `RateLimiter` and `RateLimitGuard`; change the throttler comment to `// default only; per-route limits: RateLimitGuard (decision 008)`; in `providers` add, after the `RolesGuard` entry:
```ts
        { provide: APP_GUARD, useClass: RateLimitGuard }, // 4th: after Roles (decision 008)
        RateLimiter,
```
and update the guard-order comment to `Throttler → JwtAuth → Roles → RateLimit`.
**Test:** `rate-limit.guard.test.ts` (probe app, like `guards.test.ts`):
```ts
import type { Server } from 'node:http';
import { Controller, HttpCode, Post, type INestApplication, type NestApplicationOptions } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';
import { FakeClock, Clock } from '../../infra/clock/clock';
import { Public } from '../decorators/public';
import { AllExceptionsFilter } from '../filters/all-exceptions.filter';
import { RateLimit } from './rate-limit.decorator';
import { RateLimitGuard } from './rate-limit.guard';
import { RateLimiter } from './rate-limiter';

@Controller('probe')
class ProbeController {
  @Public()
  @RateLimit('login')
  @Post('login')
  @HttpCode(204)
  login(): void {
    // probe
  }

  @Public()
  @Post('open')
  @HttpCode(204)
  open(): void {
    // probe
  }
}

let app: INestApplication | undefined;
afterEach(async () => {
  await app?.close();
  app = undefined;
});

async function boot(): Promise<Server> {
  const moduleRef = await Test.createTestingModule({
    controllers: [ProbeController],
    providers: [
      { provide: Clock, useValue: new FakeClock(new Date('2026-11-22T04:30:00.000Z')) },
      RateLimiter,
      { provide: APP_GUARD, useClass: RateLimitGuard },
      { provide: APP_FILTER, useClass: AllExceptionsFilter },
    ],
  }).compile();
  app = moduleRef.createNestApplication({ logger: false } as unknown as NestApplicationOptions);
  await app.init();
  return app.getHttpServer() as Server;
}

describe('RateLimitGuard', () => {
  it('6th login for the same email within a minute → 429 RATE_LIMITED', async () => {
    const s = await boot();
    const statuses: number[] = [];
    for (let i = 0; i < 6; i++)
      statuses.push((await request(s).post('/probe/login').send({ email: 'A@x.test' })).status);
    expect(statuses).toEqual([204, 204, 204, 204, 204, 429]);
    const res = await request(s).post('/probe/login').send({ email: 'a@x.test' });
    expect((res.body as { error: { code: string } }).error.code).toBe('RATE_LIMITED');
  });
  it('another email has its own bucket; undecorated routes are never limited', async () => {
    const s = await boot();
    for (let i = 0; i < 5; i++) await request(s).post('/probe/login').send({ email: 'a@x.test' });
    expect((await request(s).post('/probe/login').send({ email: 'b@x.test' })).status).toBe(204);
    for (let i = 0; i < 10; i++) expect((await request(s).post('/probe/open')).status).toBe(204);
  });
});
```
If the AllExceptionsFilter needs other providers to compile, **STOP** and write a blocker.
**Verify:** `VITEST_MAX_WORKERS=1 pnpm --filter @fixit/api test:unit` passes; the existing `health.int.test.ts` still passes (`VITEST_MAX_WORKERS=1 pnpm --filter @fixit/api test:int`); `pnpm format && VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git commit -m "feat(api): RateLimit decorator and global guard (M15-T10)"`

### T11 — `AuthUser.sessionId` from the `sid` claim
- [x] done
**Files:** `api/src/common/auth/auth-user.ts`, `api/src/common/guards/jwt-auth.guard.ts`, `api/src/common/guards/guards.test.ts`, `api/test/tokens.ts`
**Context:** D-2.
**Do:**
1. In `AuthUser` add after `emailConfirmed: boolean;`:
```ts
  /** Refresh-token family of this access token (`sid`, decision 008); null for tokens without one. */
  sessionId: string | null;
```
2. In `JwtAuthGuard.canActivate` replace `let sub: string;` … the `try/catch` block with:
```ts
    let claims: { sub: string; sid?: string | undefined };
    try {
      const payload: unknown = await this.jwt.verifyAsync(header.slice('Bearer '.length));
      claims = AccessTokenClaims.parse(payload);
    } catch {
      throw AppError.unauthenticated();
    }
    const sub = claims.sub;
```
and in the `req.user = { … }` object add `sessionId: claims.sid ?? null,` after `emailConfirmed`.
3. In `api/test/tokens.ts` replace `signAccessToken` with:
```ts
/** Test-only access token, signed like TokensService (ARCH §6.2, decision 008). */
export const signAccessToken = (sub: string, roles: Role[], sid?: string): string =>
  jwt.sign(sid === undefined ? { sub, roles } : { sub, roles, sid }, { expiresIn: 900 });
```
4. In `guards.test.ts`, in the test `derives roles from the DB, not the token claim`, add `sessionId: null,` to both `toEqual({...})` objects, then add this test inside `describe('JwtAuthGuard', …)`:
```ts
  it('exposes the sid claim as sessionId', async () => {
    const s = await boot([JwtAuthGuard]);
    const res = await request(s)
      .get('/probe/me')
      .set(bearer(signAccessToken('u-cust', ['customer'], 'fam-1')));
    expect((res.body as AuthUser).sessionId).toBe('fam-1');
  });
```
**Verify:** `VITEST_MAX_WORKERS=1 pnpm --filter @fixit/api test:unit` passes; `pnpm format && VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git commit -m "feat(api): AuthUser.sessionId from the sid claim (M15-T11)"`

### T12 — `Me` mapper (`ME_SELECT`, `toMe`)
- [x] done
**Files:** `api/src/modules/account/mappers.ts`, `api/src/modules/account/mappers.test.ts`
**Context:** ARCH §2.5 `Me`, D11 (`deriveRoles`), milestone note "`Me` is built by a mapper with `deriveRoles()`"; mock `web/src/mocks/lib/me.ts` (same rules: authMethods, rejectionReason only when rejected).
**Do:** create `mappers.ts`:
```ts
import type { Prisma } from '@prisma/client';
import { deriveRoles, displayNameOf, type AuthMethod, type Me } from '@fixit/contracts';

/** Everything Me needs from User + ProviderProfile. passwordHash/googleSub only derive authMethods. */
export const ME_SELECT = {
  id: true,
  fullName: true,
  email: true,
  emailConfirmedAt: true,
  mobile: true,
  passwordHash: true,
  googleSub: true,
  isAdmin: true,
  provider: {
    select: {
      id: true,
      businessName: true,
      onboardingStep: true,
      onboardingComplete: true,
      verificationStatus: true,
      reverificationReason: true,
      paused: true,
    },
  },
} satisfies Prisma.UserSelect;
export type MeRow = Prisma.UserGetPayload<{ select: typeof ME_SELECT }>;

export interface MeCounts {
  openRequestCount: number; // BR-33 hint: pending + accepted as customer
  pendingRequestCount: number; // as provider
  rejectionReason: string | null; // latest rejected submission
}

export function toMe(row: MeRow, c: MeCounts): Me {
  const authMethods: AuthMethod[] = [];
  if (row.passwordHash !== null) authMethods.push('password');
  if (row.googleSub !== null) authMethods.push('google');
  const p = row.provider;
  return {
    id: row.id,
    fullName: row.fullName,
    displayName: displayNameOf(row.fullName),
    email: row.email,
    emailConfirmed: row.emailConfirmedAt !== null,
    mobile: row.mobile,
    authMethods,
    roles: deriveRoles({ isAdmin: row.isAdmin, providerPublished: p?.onboardingComplete ?? false }),
    openRequestCount: c.openRequestCount,
    provider:
      p === null
        ? null
        : {
            id: p.id,
            businessName: p.businessName,
            onboarding: { complete: p.onboardingComplete, step: p.onboardingStep },
            verificationStatus: p.verificationStatus,
            reverificationReason: p.reverificationReason,
            rejectionReason: p.verificationStatus === 'rejected' ? c.rejectionReason : null,
            paused: p.paused,
            pendingRequestCount: c.pendingRequestCount,
          },
  };
}
```
**Test:** `mappers.test.ts`:
```ts
import { Me } from '@fixit/contracts';
import { describe, expect, it } from 'vitest';
import { toMe, type MeRow } from './mappers';

const base: MeRow = {
  id: 'u-olivia',
  fullName: 'Olivia Martinez',
  email: 'olivia@fixit.test',
  emailConfirmedAt: new Date('2026-01-01T00:00:00Z'),
  mobile: '+94771234567',
  passwordHash: 'hash',
  googleSub: null,
  isAdmin: false,
  provider: null,
};
const counts = { openRequestCount: 2, pendingRequestCount: 3, rejectionReason: 'Blurry NIC photo.' };

describe('toMe', () => {
  it('customer: roles, displayName, authMethods; valid Me', () => {
    const me = toMe(base, counts);
    expect(Me.parse(me)).toEqual(me);
    expect(me).toMatchObject({
      roles: ['customer'],
      displayName: 'Olivia M.',
      authMethods: ['password'],
      emailConfirmed: true,
      openRequestCount: 2,
      provider: null,
    });
  });
  it('Google-only and linked accounts', () => {
    expect(toMe({ ...base, passwordHash: null, googleSub: 'g' }, counts).authMethods).toEqual(['google']);
    expect(toMe({ ...base, googleSub: 'g' }, counts).authMethods).toEqual(['password', 'google']);
  });
  it('published provider; rejectionReason only when rejected', () => {
    const provider = {
      id: 'p01',
      businessName: 'Bell & Sons',
      onboardingStep: 5,
      onboardingComplete: true,
      verificationStatus: 'verified' as const,
      reverificationReason: null,
      paused: false,
    };
    const me = toMe({ ...base, provider }, counts);
    expect(me.roles).toEqual(['customer', 'provider']);
    expect(me.provider).toMatchObject({ pendingRequestCount: 3, rejectionReason: null });
    const rejected = toMe({ ...base, provider: { ...provider, verificationStatus: 'rejected' } }, counts);
    expect(rejected.provider?.rejectionReason).toBe('Blurry NIC photo.');
  });
  it('draft provider stays customer-only; admin is admin-only', () => {
    const draft = { id: 'p11', businessName: null, onboardingStep: 3, onboardingComplete: false, verificationStatus: 'not_submitted' as const, reverificationReason: null, paused: false };
    expect(toMe({ ...base, provider: draft }, counts).roles).toEqual(['customer']);
    expect(toMe({ ...base, isAdmin: true }, counts).roles).toEqual(['admin']);
  });
});
```
**Verify:** `VITEST_MAX_WORKERS=1 pnpm --filter @fixit/api test:unit` passes; `pnpm format && VITEST_MAX_WORKERS=1 pnpm verify` green. If `MeRow` types `true` fields as optional (typecheck errors in the test), replace `} satisfies Prisma.UserSelect;` with `} as const satisfies Prisma.UserSelect;`; if that still fails, **STOP**.
**Commit:** `git commit -m "feat(api): Me mapper with derived roles (M15-T12)"`

### T13 — `MeService` and `AccountModule`
- [x] done
**Files:** `api/src/modules/account/me.service.ts`, `api/src/modules/account/account.module.ts`
**Context:** ARCH §3.1 `GET /auth/me`; milestone note (`openRequestCount`, `pendingRequestCount` from queries); D-10.
**Do:**
1. `me.service.ts`:
```ts
import { Injectable } from '@nestjs/common';
import { OPEN_STATUSES, type Me } from '@fixit/contracts';
import { AppError } from '../../common/errors/app-error';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { ME_SELECT, toMe } from './mappers';

@Injectable()
export class MeService {
  constructor(private readonly prisma: PrismaService) {}

  /** Roles derived fresh (D5, D11); counts from queries. */
  async load(userId: string): Promise<Me> {
    const row = await this.prisma.user.findUnique({ where: { id: userId }, select: ME_SELECT });
    if (!row) throw AppError.notFound('User');
    const provider = row.provider;
    const [openRequestCount, pendingRequestCount, rejection] = await Promise.all([
      this.prisma.serviceRequest.count({ where: { customerId: userId, status: { in: [...OPEN_STATUSES] } } }),
      provider === null
        ? Promise.resolve(0)
        : this.prisma.serviceRequest.count({ where: { providerId: provider.id, status: 'pending' } }),
      provider?.verificationStatus === 'rejected'
        ? this.prisma.verificationSubmission.findFirst({
            where: { providerId: provider.id, status: 'rejected' },
            orderBy: { attempt: 'desc' },
            select: { rejectionReason: true },
          })
        : Promise.resolve(null),
    ]);
    return toMe(row, { openRequestCount, pendingRequestCount, rejectionReason: rejection?.rejectionReason ?? null });
  }
}
```
2. `account.module.ts` (controller and `AccountService` come in T30/T31):
```ts
import { Module } from '@nestjs/common';
import { MeService } from './me.service';

@Module({ providers: [MeService], exports: [MeService] })
export class AccountModule {}
```
(Not imported into `AppModule` yet; `AuthModule` imports it in T20.)
**Verify:** `pnpm --filter @fixit/api typecheck` and `pnpm lint` pass; `pnpm format && VITEST_MAX_WORKERS=1 pnpm verify` green. (Behaviour is tested in T22.)
**Commit:** `git commit -m "feat(api): MeService (M15-T13)"`

### T14 — Cookie helpers
- [x] done
**Files:** `api/src/modules/auth/cookies.ts`, `api/src/modules/auth/cookies.test.ts`
**Context:** ARCH §6.2 (`fx_rt`: `HttpOnly; Secure(COOKIE_SECURE); SameSite=Lax; Path=/api/auth; Max-Age=30d`), D-3 (`fx_gs`).
**Do:** `cookies.ts`:
```ts
import type { CookieOptions, Request, Response } from 'express';
import type { Env } from '../../config/env.schema';

export const REFRESH_COOKIE = 'fx_rt';
export const GOOGLE_STATE_COOKIE = 'fx_gs';
const REFRESH_PATH = '/api/auth';
const GOOGLE_PATH = '/api/auth/google';
const DAY_MS = 86_400_000;
export const GOOGLE_STATE_TTL_SEC = 600;

type CookieEnv = Pick<Env, 'COOKIE_SECURE' | 'REFRESH_TOKEN_TTL_DAYS'>;

const base = (env: CookieEnv, path: string): CookieOptions => ({
  httpOnly: true,
  secure: env.COOKIE_SECURE,
  sameSite: 'lax',
  path,
});

export const refreshCookieOptions = (env: CookieEnv): CookieOptions => ({
  ...base(env, REFRESH_PATH),
  maxAge: env.REFRESH_TOKEN_TTL_DAYS * DAY_MS,
});
export const googleStateCookieOptions = (env: CookieEnv): CookieOptions => ({
  ...base(env, GOOGLE_PATH),
  maxAge: GOOGLE_STATE_TTL_SEC * 1000,
});

export function setRefreshCookie(res: Response, env: CookieEnv, token: string): void {
  res.cookie(REFRESH_COOKIE, token, refreshCookieOptions(env));
}
export function clearRefreshCookie(res: Response, env: CookieEnv): void {
  res.clearCookie(REFRESH_COOKIE, base(env, REFRESH_PATH));
}
export function setGoogleStateCookie(res: Response, env: CookieEnv, value: string): void {
  res.cookie(GOOGLE_STATE_COOKIE, value, googleStateCookieOptions(env));
}
export function clearGoogleStateCookie(res: Response, env: CookieEnv): void {
  res.clearCookie(GOOGLE_STATE_COOKIE, base(env, GOOGLE_PATH));
}

/** cookie-parser output, typed. Empty → null. */
export function readCookie(req: Pick<Request, 'cookies'>, name: string): string | null {
  const jar = req.cookies as Record<string, unknown> | undefined;
  const value = jar?.[name];
  return typeof value === 'string' && value !== '' ? value : null;
}

export function userAgentOf(req: Pick<Request, 'headers'>): string | null {
  const ua = req.headers['user-agent'];
  return typeof ua === 'string' && ua !== '' ? ua.slice(0, 255) : null;
}
```
**Test:** `cookies.test.ts`:
```ts
import { describe, expect, it } from 'vitest';
import { googleStateCookieOptions, readCookie, refreshCookieOptions, userAgentOf } from './cookies';

const env = { COOKIE_SECURE: false, REFRESH_TOKEN_TTL_DAYS: 30 };

describe('auth cookies', () => {
  it('fx_rt options = ARCH §6.2', () => {
    expect(refreshCookieOptions(env)).toEqual({
      httpOnly: true,
      secure: false,
      sameSite: 'lax',
      path: '/api/auth',
      maxAge: 30 * 86_400_000,
    });
    expect(refreshCookieOptions({ ...env, COOKIE_SECURE: true }).secure).toBe(true);
  });
  it('fx_gs is scoped to the Google routes for 10 minutes', () => {
    expect(googleStateCookieOptions(env)).toMatchObject({ path: '/api/auth/google', maxAge: 600_000, httpOnly: true });
  });
  it('readCookie and userAgentOf', () => {
    expect(readCookie({ cookies: { fx_rt: 'abc' } }, 'fx_rt')).toBe('abc');
    expect(readCookie({ cookies: { fx_rt: '' } }, 'fx_rt')).toBeNull();
    expect(readCookie({ cookies: undefined }, 'fx_rt')).toBeNull();
    expect(userAgentOf({ headers: { 'user-agent': 'x'.repeat(300) } })?.length).toBe(255);
    expect(userAgentOf({ headers: {} })).toBeNull();
  });
});
```
If `readCookie({ cookies: undefined }, …)` does not type-check, change the test argument to `{} as Pick<Request, 'cookies'>` (import `type Request` from `express`).
**Verify:** `VITEST_MAX_WORKERS=1 pnpm --filter @fixit/api test:unit` passes; `pnpm format && VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git commit -m "feat(api): auth cookie helpers (M15-T14)"`

### T15 — Same-origin check for refresh/logout
- [x] done
**Files:** `api/src/modules/auth/origin.ts`, `api/src/modules/auth/origin.test.ts`
**Context:** ARCH §6.1 Refresh ("Requires `Origin`/`Sec-Fetch-Site` same-origin"), D13; D-5; milestone AC8.
**Do:** `origin.ts`:
```ts
import type { IncomingHttpHeaders } from 'node:http';

/** D-5: browsers send Sec-Fetch-Site; when it's missing, Origin must match APP_ORIGIN. */
export function isSameOriginRequest(headers: IncomingHttpHeaders, appOrigin: string): boolean {
  const expected = new URL(appOrigin).origin;
  const site = headers['sec-fetch-site'];
  const origin = headers.origin;
  if (typeof site === 'string') return site === 'same-origin' && (origin === undefined || origin === expected);
  return origin === expected;
}
```
**Test:** `origin.test.ts`:
```ts
import { describe, expect, it } from 'vitest';
import { isSameOriginRequest } from './origin';

const APP = 'http://localhost:5173';

describe('isSameOriginRequest (AC8)', () => {
  it('accepts the app origin', () => {
    expect(isSameOriginRequest({ origin: APP }, APP)).toBe(true);
    expect(isSameOriginRequest({ 'sec-fetch-site': 'same-origin', origin: APP }, APP)).toBe(true);
    expect(isSameOriginRequest({ 'sec-fetch-site': 'same-origin' }, APP)).toBe(true);
  });
  it('refuses cross-origin and header-less calls', () => {
    expect(isSameOriginRequest({}, APP)).toBe(false);
    expect(isSameOriginRequest({ origin: 'https://evil.test' }, APP)).toBe(false);
    expect(isSameOriginRequest({ 'sec-fetch-site': 'cross-site', origin: 'https://evil.test' }, APP)).toBe(false);
    expect(isSameOriginRequest({ 'sec-fetch-site': 'same-site', origin: APP }, APP)).toBe(false);
    expect(isSameOriginRequest({ 'sec-fetch-site': 'same-origin', origin: 'https://evil.test' }, APP)).toBe(false);
  });
});
```
**Verify:** `VITEST_MAX_WORKERS=1 pnpm --filter @fixit/api test:unit` passes; `pnpm format && VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git commit -m "feat(api): same-origin check for refresh cookie routes (M15-T15)"`

### T16 — `TokensService` (access JWT, refresh families)
- [x] done
**Files:** `api/src/modules/auth/tokens.service.ts`, `api/src/modules/auth/tokens.module.ts`
**Context:** ARCH §6.2 (HS256, TTL, family rotation, reuse → revoke family), D-2, D-5, D-7.
**Do:**
1. `tokens.service.ts`:
```ts
import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import type { Role } from '@fixit/contracts';
import { ENV } from '../../config/config.module';
import type { Env } from '../../config/env.schema';
import { Clock } from '../../infra/clock/clock';
import { randomToken, sha256 } from '../../infra/crypto/tokens';
import { PrismaService } from '../../infra/prisma/prisma.service';

export interface IssuedRefresh {
  familyId: string;
  refreshToken: string; // raw cookie value; only its SHA-256 is stored
}
export type RotateResult =
  | ({ ok: true; userId: string } & IssuedRefresh)
  | { ok: false; reason: 'unknown' | 'reused' | 'expired' };

@Injectable()
export class TokensService {
  private readonly jwt: JwtService;

  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: Clock,
    @Inject(ENV) private readonly env: Env,
  ) {
    this.jwt = new JwtService({ secret: env.JWT_ACCESS_SECRET, signOptions: { algorithm: 'HS256' } });
  }

  /** ARCH §6.2 claims + sid (decision 008). iat/exp use the JWT library clock (D-7). */
  accessToken(userId: string, roles: Role[], familyId: string): string {
    return this.jwt.sign({ sub: userId, roles, sid: familyId }, { expiresIn: this.env.ACCESS_TOKEN_TTL_SEC });
  }

  /** Login / Google: a new family. */
  async startFamily(userId: string, userAgent: string | null): Promise<IssuedRefresh> {
    const familyId = randomUUID();
    const refreshToken = randomToken();
    await this.prisma.refreshToken.create({
      data: { userId, familyId, tokenHash: sha256(refreshToken), expiresAt: this.expiry(), userAgent },
    });
    return { familyId, refreshToken };
  }

  /** ARCH §6.2 rotation. A revoked or already-rotated token is a theft signal → whole family revoked. */
  async rotate(raw: string, userAgent: string | null): Promise<RotateResult> {
    const now = this.clock.now();
    const row = await this.prisma.refreshToken.findUnique({ where: { tokenHash: sha256(raw) } });
    if (!row) return { ok: false, reason: 'unknown' };
    if (row.revokedAt !== null || row.replacedById !== null) {
      await this.revokeFamily(row.familyId);
      return { ok: false, reason: 'reused' };
    }
    if (row.expiresAt.getTime() <= now.getTime()) return { ok: false, reason: 'expired' };

    const refreshToken = randomToken();
    const newId = randomUUID();
    const claimed = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.refreshToken.updateMany({
        where: { id: row.id, revokedAt: null, replacedById: null },
        data: { replacedById: newId },
      });
      if (updated.count === 0) return false; // a concurrent refresh used it first
      await tx.refreshToken.create({
        data: {
          id: newId,
          userId: row.userId,
          familyId: row.familyId,
          tokenHash: sha256(refreshToken),
          expiresAt: this.expiry(),
          userAgent,
        },
      });
      return true;
    });
    if (!claimed) {
      await this.revokeFamily(row.familyId);
      return { ok: false, reason: 'reused' };
    }
    return { ok: true, userId: row.userId, familyId: row.familyId, refreshToken };
  }

  async revokeFamily(familyId: string): Promise<void> {
    await this.prisma.refreshToken.updateMany({
      where: { familyId, revokedAt: null },
      data: { revokedAt: this.clock.now() },
    });
  }

  /** Logout: the family of the presented token, if it exists. */
  async revokeByRaw(raw: string): Promise<void> {
    const row = await this.prisma.refreshToken.findUnique({
      where: { tokenHash: sha256(raw) },
      select: { familyId: true },
    });
    if (row) await this.revokeFamily(row.familyId);
  }

  /** Password reset (all) and change (all except the current family). */
  async revokeAllForUser(userId: string, exceptFamilyId: string | null = null): Promise<void> {
    await this.prisma.refreshToken.updateMany({
      where: {
        userId,
        revokedAt: null,
        ...(exceptFamilyId === null ? {} : { familyId: { not: exceptFamilyId } }),
      },
      data: { revokedAt: this.clock.now() },
    });
  }

  private expiry(): Date {
    return new Date(this.clock.now().getTime() + this.env.REFRESH_TOKEN_TTL_DAYS * 86_400_000);
  }
}
```
2. `tokens.module.ts`:
```ts
import { Module } from '@nestjs/common';
import { TokensService } from './tokens.service';

@Module({ providers: [TokensService], exports: [TokensService] })
export class TokensModule {}
```
**Verify:** `pnpm --filter @fixit/api typecheck` and `pnpm lint` pass; `pnpm format && VITEST_MAX_WORKERS=1 pnpm verify` green. (Behaviour is tested over HTTP in T20, T26, T27, T29, T31.)
**Commit:** `git commit -m "feat(api): TokensService with refresh families and reuse detection (M15-T16)"`

### T17 — Email-token repo (confirm / reset)
- [x] done
**Files:** `api/src/modules/auth/email-tokens.repo.ts`
**Context:** ARCH §6.1 (hashed single-use tokens), D-6.
**Do:** create `email-tokens.repo.ts`:
```ts
import type { Prisma } from '@prisma/client';
import { AUTH_TOKEN_TTL_MS, type EmailTokenType } from '@fixit/contracts';
import { randomToken, sha256 } from '../../infra/crypto/tokens';

type Db = Prisma.TransactionClient;

/** Stores the SHA-256 of a fresh token; returns the raw token for the email link. */
export async function issueEmailToken(db: Db, userId: string, type: EmailTokenType, now: Date): Promise<string> {
  const raw = randomToken();
  await db.authToken.create({
    data: { userId, type, tokenHash: sha256(raw), expiresAt: new Date(now.getTime() + AUTH_TOKEN_TTL_MS[type]) },
  });
  return raw;
}

export function findEmailToken(db: Db, raw: string, type: EmailTokenType) {
  return db.authToken.findFirst({
    where: { tokenHash: sha256(raw), type },
    select: {
      id: true,
      userId: true,
      expiresAt: true,
      usedAt: true,
      user: { select: { emailConfirmedAt: true } },
    },
  });
}

export const isUsable = (t: { usedAt: Date | null; expiresAt: Date }, now: Date): boolean =>
  t.usedAt === null && t.expiresAt.getTime() > now.getTime();
```
If lint requires an explicit return type on `findEmailToken`, add `: ReturnType<Db['authToken']['findFirst']>`-free form: wrap as `async function findEmailToken(...)` and keep the inferred type; if that still fails, **STOP**. If `PrismaService` is not assignable to `Prisma.TransactionClient` when callers pass `this.prisma` (T23), change `type Db` to `Prisma.TransactionClient | PrismaClient` (import `PrismaClient` as a type from `@prisma/client`).
**Verify:** `pnpm --filter @fixit/api typecheck` and `pnpm lint` pass; `pnpm format && VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git commit -m "feat(api): hashed email token repo (M15-T17)"`

### T18 — Test harness options and auth test helpers
- [x] done
**Files:** `api/test/app.ts`, `api/test/auth-helpers.ts`
**Context:** ARCH §9.2; D-3 (Google faked in tests); D-1 (limiter reset between tests).
**Do:**
1. In `api/test/app.ts`:
   - add the interface:
```ts
export interface TestAppOptions {
  env?: Record<string, string>; // merged over TEST_ENV_VARS (e.g. GOOGLE_CLIENT_ID)
  overrides?: readonly { provide: unknown; useValue: unknown }[]; // e.g. a fake GoogleIdentity
}
```
   - change the signature to `export async function createTestApp(opts: TestAppOptions = {}): Promise<TestHarness>`;
   - change `const env = testEnv({ STORAGE_LOCAL_DIR: storageDir });` to `const env = testEnv({ ...opts.env, STORAGE_LOCAL_DIR: storageDir });`;
   - replace the `const moduleRef = await Test.createTestingModule(…)…compile();` statement with:
```ts
  let builder = Test.createTestingModule({ imports: [AppModule.register(env)] })
    .overrideProvider(Clock)
    .useValue(clock)
    .overrideProvider(MailService)
    .useValue(mail);
  for (const o of opts.overrides ?? []) builder = builder.overrideProvider(o.provide).useValue(o.useValue);
  const moduleRef = await builder.compile();
```
2. Create `api/test/auth-helpers.ts`:
```ts
import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import type { PrismaClient } from '@prisma/client';
import { AuthSession, ErrorEnvelope } from '@fixit/contracts';
import request from 'supertest';
import { hashPassword } from '../src/infra/crypto/password';
import { TEST_NOW } from './app';
import { TEST_ENV_VARS } from './env';

export const DEMO_PASSWORD = 'demo1234';
export const SAME_ORIGIN = { Origin: TEST_ENV_VARS.APP_ORIGIN } as const;

let demoHashP: Promise<string> | null = null;
/** One argon2 hash of demo1234 per test file (hashing is slow by design). */
export const demoHash = (): Promise<string> => (demoHashP ??= hashPassword(DEMO_PASSWORD));

export interface NewUser {
  email?: string;
  fullName?: string;
  password?: string | null; // null = Google-only
  googleSub?: string | null;
  isAdmin?: boolean;
  status?: 'active' | 'suspended';
  confirmed?: boolean;
  mobile?: string | null;
}

export async function createUser(prisma: PrismaClient, o: NewUser = {}) {
  const passwordHash =
    o.password === null
      ? null
      : o.password === undefined || o.password === DEMO_PASSWORD
        ? await demoHash()
        : await hashPassword(o.password);
  return prisma.user.create({
    data: {
      email: o.email ?? `u-${randomUUID().slice(0, 8)}@auth.test`,
      fullName: o.fullName ?? 'Ama Perera',
      passwordHash,
      googleSub: o.googleSub ?? null,
      isAdmin: o.isAdmin ?? false,
      status: o.status ?? 'active',
      emailConfirmedAt: o.confirmed === false ? null : TEST_NOW,
      mobile: o.mobile ?? null,
    },
  });
}

type WithHeaders = { headers: Record<string, unknown> };

export function setCookies(res: WithHeaders): string[] {
  const v = res.headers['set-cookie'];
  if (Array.isArray(v)) return v.filter((x): x is string => typeof x === 'string');
  return typeof v === 'string' ? [v] : [];
}
/** The full Set-Cookie line for `name` (for attribute assertions). */
export const cookieLine = (res: WithHeaders, name: string): string | undefined =>
  setCookies(res).find((c) => c.startsWith(`${name}=`));
/** The cookie value; null when absent or cleared. */
export function cookieValue(res: WithHeaders, name: string): string | null {
  const line = cookieLine(res, name);
  if (line === undefined) return null;
  const value = line.slice(name.length + 1).split(';')[0] ?? '';
  return value === '' ? null : decodeURIComponent(value);
}
export function headerOf(res: WithHeaders, name: string): string {
  const v = res.headers[name];
  if (typeof v !== 'string') throw new Error(`missing header ${name}`);
  return v;
}

export const errorOf = (res: { body: unknown }) => ErrorEnvelope.parse(res.body).error;

/** The link token from a confirmation/reset email body. */
export function tokenFromMail(text: string): string {
  const m = /[?&]token=([A-Za-z0-9_-]+)/.exec(text);
  if (!m?.[1]) throw new Error('no token link in the email');
  return m[1];
}

/** Decodes (does not verify) the access token payload. */
export function jwtPayload(token: string): unknown {
  const part = token.split('.')[1] ?? '';
  return JSON.parse(Buffer.from(part, 'base64url').toString('utf8')) as unknown;
}

export async function login(server: Server, email: string, password = DEMO_PASSWORD) {
  const res = await request(server).post('/api/auth/login').send({ email, password });
  if (res.status !== 200) throw new Error(`login ${email} → ${String(res.status)}`);
  const session = AuthSession.parse(res.body);
  const refresh = cookieValue(res, 'fx_rt');
  if (refresh === null) throw new Error('login set no fx_rt cookie');
  return { session, accessToken: session.accessToken, refresh };
}

export const refreshWith = (server: Server, refresh: string) =>
  request(server).post('/api/auth/refresh').set(SAME_ORIGIN).set('Cookie', `fx_rt=${refresh}`);
```
**Verify:** `pnpm --filter @fixit/api typecheck` and `pnpm lint` pass; `VITEST_MAX_WORKERS=1 pnpm --filter @fixit/api test:int` still passes; `pnpm format && VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git commit -m "test(api): harness options and auth test helpers (M15-T18)"`

### T19 — Matrix plumbing: headers, async fixtures, passwords, token minting
- [x] done
**Files:** `api/test/world.ts`, `api/test/matrix-fixtures.ts`, `api/test/authz-matrix.int.test.ts`
**Context:** ARCH §9.3; D-9.
**Do:**
1. In `api/test/world.ts`:
   - add imports: `import { randomUUID } from 'node:crypto';`, `import { hashPassword } from '../src/infra/crypto/password';`, `import { randomToken, sha256 } from '../src/infra/crypto/tokens';`
   - add `export const MATRIX_PASSWORD = 'demo1234';` and `const FAR_FUTURE = new Date('2099-01-01T00:00:00.000Z');`
   - extend `MatrixWorld`:
```ts
export interface MatrixWorld {
  users: Record<SignedInPersona, { id: string }>;
  listings: { provider: string; otherProvider: string }; // L1, L2
  /** Not a persona: only the login rows use it, so no other row can change its password (D-9). */
  login: { id: string; email: string; password: string };
  admin: { email: string; password: string };
  /** A fresh, valid fx_rt value for `userId` (refresh tokens are single-use). */
  mintRefreshToken: (userId: string) => Promise<string>;
  /** A fresh, valid email-link token. */
  mintEmailToken: (userId: string, type: 'confirm_email' | 'reset_password') => Promise<string>;
}
```
   - in `createMatrixWorld`, before `createMany`: `const passwordHash = await hashPassword(MATRIX_PASSWORD);`; add `passwordHash,` to every persona row in the `createMany` mapping; after it add:
```ts
  await prisma.user.create({
    data: {
      id: 'm-login',
      email: 'm-login@matrix.test',
      fullName: 'Matrix login',
      passwordHash,
      emailConfirmedAt: confirmed,
    },
  });
```
   - extend the returned object with:
```ts
    login: { id: 'm-login', email: 'm-login@matrix.test', password: MATRIX_PASSWORD },
    admin: { email: `${ID.admin}@matrix.test`, password: MATRIX_PASSWORD },
    mintRefreshToken: async (userId) => {
      const raw = randomToken();
      await prisma.refreshToken.create({
        data: { userId, familyId: randomUUID(), tokenHash: sha256(raw), expiresAt: FAR_FUTURE },
      });
      return raw;
    },
    mintEmailToken: async (userId, type) => {
      const raw = randomToken();
      await prisma.authToken.create({ data: { userId, type, tokenHash: sha256(raw), expiresAt: FAR_FUTURE } });
      return raw;
    },
```
2. In `api/test/matrix-fixtures.ts`: add `headers?: Record<string, string>;` to `MatrixCall`; change `MatrixFixture` to `(world: MatrixWorld) => MatrixCall | Promise<MatrixCall>`; add `import { TEST_ENV_VARS } from './env';` and `export const SAME_ORIGIN = { Origin: TEST_ENV_VARS.APP_ORIGIN };`.
3. In `api/test/authz-matrix.int.test.ts`: in `send()`, after the bearer line add `if (call.headers) req.set(call.headers);`; in the persona `it`, change `send(ep, fixture(world), persona, world)` to `send(ep, await fixture(world), persona, world)`.
**Verify:** `VITEST_MAX_WORKERS=1 pnpm --filter @fixit/api test:int` passes (health row unchanged); `pnpm format && VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git commit -m "test(api): matrix fixtures may be async and send headers (M15-T19)"`

### T20 — `POST /auth/login` (+ AuthModule wiring, matrix row)
- [x] done
**Files:** `api/src/modules/auth/auth.service.ts`, `api/src/modules/auth/auth.controller.ts`, `api/src/modules/auth/auth.module.ts`, `api/src/app.module.ts`, `api/test/matrix-fixtures.ts`, `api/test/auth-login.int.test.ts`
**Context:** F-01, A3, BR-41/42; ARCH §3.1, §6.1 Login (constant-time missing user, suspended checked after the password), §6.2; D-4; AC3, AC4.
**Do:**
1. `auth.service.ts`:
```ts
import { Inject, Injectable } from '@nestjs/common';
import type { AuthSession, LoginBody } from '@fixit/contracts';
import { AppError } from '../../common/errors/app-error';
import { ENV } from '../../config/config.module';
import type { Env } from '../../config/env.schema';
import { hashPassword, verifyPassword } from '../../infra/crypto/password';
import { randomToken } from '../../infra/crypto/tokens';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { MeService } from '../account/me.service';
import { TokensService } from './tokens.service';

export interface IssuedSession {
  session: AuthSession;
  refreshToken: string; // raw fx_rt value
}
interface PasswordUser {
  id: string;
  isAdmin: boolean;
  status: 'active' | 'suspended';
}

@Injectable()
export class AuthService {
  private dummyHash: Promise<string> | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly tokens: TokensService,
    private readonly me: MeService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  /** A3. Suspension is checked only after a correct password (ARCH §6.1). */
  async login(body: LoginBody, userAgent: string | null): Promise<IssuedSession> {
    const user = await this.checkPassword(body);
    if (user.status === 'suspended') throw AppError.suspended();
    return this.startSession(user.id, userAgent);
  }

  /** Unknown email, Google-only account and wrong password all cost one argon2 verify (constant time). */
  private async checkPassword(body: LoginBody): Promise<PasswordUser> {
    const user = await this.prisma.user.findUnique({
      where: { email: body.email },
      select: { id: true, isAdmin: true, status: true, passwordHash: true },
    });
    if (user === null || user.passwordHash === null) {
      await verifyPassword(await this.dummy(), body.password);
      throw AppError.invalidCredentials();
    }
    if (!(await verifyPassword(user.passwordHash, body.password))) throw AppError.invalidCredentials();
    return { id: user.id, isAdmin: user.isAdmin, status: user.status };
  }

  private dummy(): Promise<string> {
    this.dummyHash ??= hashPassword(randomToken());
    return this.dummyHash;
  }

  private async startSession(userId: string, userAgent: string | null): Promise<IssuedSession> {
    const { familyId, refreshToken } = await this.tokens.startFamily(userId, userAgent);
    return { session: await this.sessionFor(userId, familyId), refreshToken };
  }

  private async sessionFor(userId: string, familyId: string): Promise<AuthSession> {
    const user = await this.me.load(userId);
    return {
      accessToken: this.tokens.accessToken(userId, user.roles, familyId),
      expiresIn: this.env.ACCESS_TOKEN_TTL_SEC,
      user,
    };
  }
}
```
2. `auth.controller.ts`:
```ts
import { Controller, HttpCode, Inject, Post, Req, Res } from '@nestjs/common';
import type { Response } from 'express';
import { AuthSession, LoginBody } from '@fixit/contracts';
import { Public } from '../../common/decorators/public';
import { ZBody } from '../../common/decorators/zod';
import type { AppRequest } from '../../common/http/app-request';
import { respond } from '../../common/http/respond';
import { RateLimit } from '../../common/rate-limit/rate-limit.decorator';
import { ENV } from '../../config/config.module';
import type { Env } from '../../config/env.schema';
import { AuthService } from './auth.service';
import { setRefreshCookie, userAgentOf } from './cookies';

@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  @Public()
  @RateLimit('login')
  @Post('login')
  @HttpCode(200)
  async login(
    @ZBody(LoginBody) body: LoginBody,
    @Req() req: AppRequest,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AuthSession> {
    const issued = await this.auth.login(body, userAgentOf(req));
    setRefreshCookie(res, this.env, issued.refreshToken);
    return respond(AuthSession, issued.session);
  }
}
```
3. `auth.module.ts`:
```ts
import { Module } from '@nestjs/common';
import { AccountModule } from '../account/account.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { TokensModule } from './tokens.module';

@Module({
  imports: [AccountModule, TokensModule, NotificationsModule],
  controllers: [AuthController],
  providers: [AuthService],
})
export class AuthModule {}
```
4. `app.module.ts`: import `AuthModule` and add it to `imports` after `HealthModule`.
5. `matrix-fixtures.ts`: add the row
```ts
  auth_login: (w) => ({ body: { email: w.login.email, password: w.login.password } }),
```
**Test:** `api/test/auth-login.int.test.ts`:
```ts
import { AccessTokenClaims, AuthSession } from '@fixit/contracts';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { RateLimiter } from '../src/common/rate-limit/rate-limiter';
import { createTestApp, TEST_NOW, type TestHarness } from './app';
import { cookieLine, createUser, DEMO_PASSWORD, errorOf, jwtPayload } from './auth-helpers';
import { resetDb } from './db';

let h: TestHarness;
beforeAll(async () => {
  h = await createTestApp();
  await resetDb(h.prisma);
});
afterAll(async () => {
  await h.close();
});
beforeEach(() => {
  h.app.get(RateLimiter).reset();
  h.clock.set(TEST_NOW);
  h.mail.clear();
});

const loginReq = (email: string, password = DEMO_PASSWORD) =>
  request(h.server).post('/api/auth/login').send({ email, password });

describe('POST /api/auth/login', () => {
  it('returns AuthSession and an fx_rt cookie with ARCH §6.2 attributes (AC4)', async () => {
    const u = await createUser(h.prisma, { email: 'ama@login.test' });
    const res = await loginReq(' AMA@login.test ');
    expect(res.status).toBe(200);
    const s = AuthSession.parse(res.body);
    expect(s.user).toMatchObject({ id: u.id, roles: ['customer'], emailConfirmed: true, authMethods: ['password'] });
    expect(s.expiresIn).toBe(900);
    const line = cookieLine(res, 'fx_rt') ?? '';
    for (const part of ['HttpOnly', 'SameSite=Lax', 'Path=/api/auth', 'Max-Age=2592000']) expect(line).toContain(part);
    expect(line).not.toContain('Secure'); // COOKIE_SECURE=false in tests
    const claims = AccessTokenClaims.parse(jwtPayload(s.accessToken));
    const row = await h.prisma.refreshToken.findFirstOrThrow({ where: { userId: u.id } });
    expect([claims.sub, claims.roles, claims.sid]).toEqual([u.id, ['customer'], row.familyId]);
  });
  it('unconfirmed users can log in (SPEC S5)', async () => {
    await createUser(h.prisma, { email: 'unconf@login.test', confirmed: false });
    const res = await loginReq('unconf@login.test');
    expect(AuthSession.parse(res.body).user.emailConfirmed).toBe(false);
  });
  it('wrong password, unknown email and Google-only all → 401 invalid_credentials (AC3)', async () => {
    await createUser(h.prisma, { email: 'wrong@login.test' });
    await createUser(h.prisma, { email: 'google@login.test', password: null, googleSub: 'g-1' });
    for (const res of [
      await loginReq('wrong@login.test', 'nope12345'),
      await loginReq('nobody@login.test'),
      await loginReq('google@login.test'),
    ]) {
      expect(res.status).toBe(401);
      expect(errorOf(res)).toMatchObject({ code: 'UNAUTHENTICATED', details: { rule: 'invalid_credentials' } });
      expect(cookieLine(res, 'fx_rt')).toBeUndefined();
    }
  });
  it('suspended: ACCOUNT_SUSPENDED only after a correct password (AC3)', async () => {
    await createUser(h.prisma, { email: 'susp@login.test', status: 'suspended' });
    const right = await loginReq('susp@login.test');
    expect([right.status, errorOf(right).code]).toEqual([401, 'ACCOUNT_SUSPENDED']);
    const wrong = await loginReq('susp@login.test', 'nope12345');
    expect(errorOf(wrong).details?.rule).toBe('invalid_credentials');
  });
  it('invalid body → 400 with SPEC messages', async () => {
    const res = await request(h.server).post('/api/auth/login').send({ email: '', password: '' });
    expect(res.status).toBe(400);
    expect(errorOf(res).fieldErrors).toMatchObject({
      email: ['Enter your email address.'],
      password: ['Enter your password.'],
    });
  });
});
```
**Verify:** `VITEST_MAX_WORKERS=1 pnpm --filter @fixit/api test:int` passes, and the matrix shows 7 passing rows for `POST /auth/login` (no `todo`); `pnpm format && VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git commit -m "feat(api): POST /auth/login with refresh cookie (M15-T20)"`

### T21 — `POST /auth/admin/login`
- [x] done
**Files:** `api/src/modules/auth/auth.service.ts`, `api/src/modules/auth/auth.controller.ts`, `api/test/matrix-fixtures.ts`, `api/test/auth-login.int.test.ts`
**Context:** F-30, S29.E4 (same generic error for non-admins), ARCH §6.1 Admin login; AC3.
**Do:**
1. Add to `AuthService`:
```ts
  /** S29.E4: a non-admin, wrong password or suspended account gets the same invalid_credentials. */
  async adminLogin(body: LoginBody, userAgent: string | null): Promise<IssuedSession> {
    const user = await this.checkPassword(body);
    if (!user.isAdmin || user.status === 'suspended') throw AppError.invalidCredentials();
    return this.startSession(user.id, userAgent);
  }
```
2. Add to `AuthController`:
```ts
  @Public()
  @RateLimit('login')
  @Post('admin/login')
  @HttpCode(200)
  async adminLogin(
    @ZBody(LoginBody) body: LoginBody,
    @Req() req: AppRequest,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AuthSession> {
    const issued = await this.auth.adminLogin(body, userAgentOf(req));
    setRefreshCookie(res, this.env, issued.refreshToken);
    return respond(AuthSession, issued.session);
  }
```
3. Matrix row: `auth_admin_login: (w) => ({ body: { email: w.admin.email, password: w.admin.password } }),`
**Test:** append to `auth-login.int.test.ts`:
```ts
describe('POST /api/auth/admin/login', () => {
  const adminReq = (email: string, password = DEMO_PASSWORD) =>
    request(h.server).post('/api/auth/admin/login').send({ email, password });
  it('admin → AuthSession with roles [admin] and a cookie', async () => {
    await createUser(h.prisma, { email: 'boss@login.test', isAdmin: true });
    const res = await adminReq('boss@login.test');
    expect(res.status).toBe(200);
    expect(AuthSession.parse(res.body).user.roles).toEqual(['admin']);
    expect(cookieLine(res, 'fx_rt')).toBeDefined();
  });
  it('a customer with the right password gets the same generic 401 (AC3)', async () => {
    await createUser(h.prisma, { email: 'olivia-like@login.test' });
    for (const res of [await adminReq('olivia-like@login.test'), await adminReq('boss@login.test', 'nope12345')]) {
      expect(res.status).toBe(401);
      expect(errorOf(res)).toMatchObject({ code: 'UNAUTHENTICATED', details: { rule: 'invalid_credentials' } });
    }
  });
  it('admins may also use /auth/login', async () => {
    const res = await loginReq('boss@login.test');
    expect(AuthSession.parse(res.body).user.roles).toEqual(['admin']);
  });
});
```
**Verify:** `VITEST_MAX_WORKERS=1 pnpm --filter @fixit/api test:int` passes (matrix: 7 rows for `/auth/admin/login`); `pnpm format && VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git commit -m "feat(api): POST /auth/admin/login (M15-T21)"`

### T22 — `GET /auth/me`
- [x] done
**Files:** `api/src/modules/auth/auth.service.ts`, `api/src/modules/auth/auth.controller.ts`, `api/test/matrix-fixtures.ts`, `api/test/account.int.test.ts`
**Context:** ARCH §3.1 (U, A; self), §6.1 Me (roles derived fresh), milestone note on counts; fixtures: `u-olivia` (customer), `u-marcus` (p01, published), `u-kasun` (p11 draft, step 3), `u-admin`.
**Do:**
1. `AuthService`: add `import type { Me } from '@fixit/contracts'` (merge into the existing type import) and
```ts
  currentUser(userId: string): Promise<Me> {
    return this.me.load(userId);
  }
```
2. `AuthController`: add `Get` to the `@nestjs/common` import, `Me` to the `@fixit/contracts` import, `import { Roles } from '../../common/decorators/roles';`, `import { CurrentUser } from '../../common/decorators/current-user';`, `import type { AuthUser } from '../../common/auth/auth-user';` and
```ts
  @Roles('user', 'admin')
  @Get('me')
  async me(@CurrentUser() user: AuthUser): Promise<Me> {
    return respond(Me, await this.auth.currentUser(user.id));
  }
```
3. Matrix row: `auth_me: () => ({}),`
**Test:** create `api/test/account.int.test.ts` (seeded world; tokens signed directly, so no login rate limits):
```ts
import { Me } from '@fixit/contracts';
import { buildWorld } from '@fixit/fixtures';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { seedWorld } from '../prisma/seed-world';
import { createTestApp, TEST_NOW, type TestHarness } from './app';
import { resetDb } from './db';
import { bearer, signAccessToken } from './tokens';

let h: TestHarness;
const world = buildWorld(TEST_NOW);
beforeAll(async () => {
  h = await createTestApp();
  await resetDb(h.prisma);
  await seedWorld(h.prisma, TEST_NOW);
}, 120_000);
afterAll(async () => {
  await h.close();
});

const authAs = (userId: string) => bearer(signAccessToken(userId, ['customer']));
const getMe = async (userId: string) => {
  const res = await request(h.server).get('/api/auth/me').set(authAs(userId));
  expect(res.status).toBe(200);
  return Me.parse(res.body);
};

describe('GET /api/auth/me', () => {
  it('Olivia: customer with open-request count from the DB', async () => {
    const me = await getMe('u-olivia');
    const open = world.requests.filter(
      (r) => r.customerId === 'u-olivia' && (r.status === 'pending' || r.status === 'accepted'),
    ).length;
    expect(me).toMatchObject({ email: 'olivia@fixit.test', roles: ['customer'], openRequestCount: open, provider: null });
  });
  it('Marcus: roles derived fresh (token claimed only customer); pending count for p01', async () => {
    const me = await getMe('u-marcus');
    const pending = world.requests.filter((r) => r.providerId === 'p01' && r.status === 'pending').length;
    expect(me.roles).toEqual(['customer', 'provider']);
    expect(me.provider).toMatchObject({ id: 'p01', businessName: 'Bell & Sons', pendingRequestCount: pending });
  });
  it('Kasun: draft listing → customer only, onboarding step 3', async () => {
    const me = await getMe('u-kasun');
    expect(me.roles).toEqual(['customer']);
    expect(me.provider?.onboarding).toEqual({ complete: false, step: 3 });
  });
  it('admin → roles [admin], no provider', async () => {
    expect((await getMe('u-admin')).roles).toEqual(['admin']);
  });
});
```
If a fixture value differs (e.g. Kasun's step or p01's business name), read it from `world` instead of the literal; if the seeded world has no such user, **STOP**.
**Verify:** `VITEST_MAX_WORKERS=1 pnpm --filter @fixit/api test:int` passes (matrix: `/auth/me` customer/provider/admin 200, anon/suspended 401); `pnpm format && VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git commit -m "feat(api): GET /auth/me (M15-T22)"`

### T23 — `POST /auth/register`
- [x] done
**Files:** `api/src/modules/auth/auth.service.ts`, `api/src/modules/auth/auth.controller.ts`, `api/test/matrix-fixtures.ts`, `api/test/auth-register.int.test.ts`
**Context:** F-01, A1, BR-35; ARCH §6.1 Register (argon2id, user active + unconfirmed, confirm token 24 h, email the link), D-4, D-6, D-8; SPEC §8.6 subject; M04 AC1.
**Do:**
1. `AuthService`:
   - imports to add: `type RegisterBody` (contracts type import), `import { Clock } from '../../infra/clock/clock';`, `import { prismaErrorCode } from '../../infra/prisma/errors';`, `import { NotificationsService } from '../notifications/notifications.service';`, `import { issueEmailToken } from './email-tokens.repo';`
   - replace the constructor with:
```ts
  constructor(
    private readonly prisma: PrismaService,
    private readonly tokens: TokensService,
    private readonly me: MeService,
    private readonly clock: Clock,
    private readonly notifications: NotificationsService,
    @Inject(ENV) private readonly env: Env,
  ) {}
```
   - add:
```ts
  /** A1. Email is lowercased by the contract; the unique index backs up the pre-check. */
  async register(body: RegisterBody): Promise<void> {
    const taken = await this.prisma.user.findUnique({ where: { email: body.email }, select: { id: true } });
    if (taken) throw AppError.conflict('email_taken');
    const passwordHash = await hashPassword(body.password);
    const now = this.clock.now();
    let raw: string;
    try {
      raw = await this.prisma.$transaction(async (tx) => {
        const user = await tx.user.create({
          data: { email: body.email, fullName: body.fullName, passwordHash },
          select: { id: true },
        });
        return issueEmailToken(tx, user.id, 'confirm_email', now);
      });
    } catch (e) {
      if (prismaErrorCode(e) === 'P2002') throw AppError.conflict('email_taken');
      throw e;
    }
    await this.notifications.confirmEmail({ email: body.email, fullName: body.fullName }, raw); // after commit, never throws
  }
```
2. `AuthController`: add `RegisterBody` to the contracts import and
```ts
  @Public()
  @RateLimit('register')
  @Post('register')
  @HttpCode(204)
  async register(@ZBody(RegisterBody) body: RegisterBody): Promise<void> {
    await this.auth.register(body);
  }
```
3. Matrix row (unique email per call):
```ts
  auth_register: () => ({
    body: { fullName: 'Matrix Signup', email: `m-reg-${randomUUID().slice(0, 8)}@matrix.test`, password: 'demo1234' },
  }),
```
with `import { randomUUID } from 'node:crypto';` at the top of `matrix-fixtures.ts`.
**Test:** create `api/test/auth-register.int.test.ts`:
```ts
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { RateLimiter } from '../src/common/rate-limit/rate-limiter';
import { createTestApp, TEST_NOW, type TestHarness } from './app';
import { createUser, errorOf, login, tokenFromMail } from './auth-helpers';
import { resetDb } from './db';

let h: TestHarness;
beforeAll(async () => {
  h = await createTestApp();
  await resetDb(h.prisma);
});
afterAll(async () => {
  await h.close();
});
beforeEach(() => {
  h.app.get(RateLimiter).reset();
  h.clock.set(TEST_NOW);
  h.mail.clear();
});

const register = (email: string, fullName = 'Ama Perera', password = 'secret123') =>
  request(h.server).post('/api/auth/register').send({ fullName, email, password });

describe('POST /api/auth/register', () => {
  it('204: unconfirmed customer + confirmation email (A1)', async () => {
    const res = await register('New@Reg.test');
    expect(res.status).toBe(204);
    const user = await h.prisma.user.findUniqueOrThrow({ where: { email: 'new@reg.test' } });
    expect([user.emailConfirmedAt, user.isAdmin, user.status]).toEqual([null, false, 'active']);
    expect(user.passwordHash).toMatch(/^\$argon2id\$/);
    expect(h.mail.outbox).toHaveLength(1);
    expect(h.mail.last()?.to).toBe('new@reg.test');
    expect(h.mail.last()?.subject).toBe('Confirm your email for Fixit');
    expect(h.mail.last()?.text).toContain('http://localhost:5173/auth/confirm?token=');
    const token = await h.prisma.authToken.findFirstOrThrow({ where: { userId: user.id } });
    expect(token.expiresAt.getTime() - TEST_NOW.getTime()).toBe(86_400_000);
    expect(token.tokenHash).not.toContain(tokenFromMail(h.mail.last()?.text ?? '')); // only the hash is stored
  });
  it('the new account can log in before confirming', async () => {
    await register('early@reg.test');
    expect((await login(h.server, 'early@reg.test', 'secret123')).session.user.emailConfirmed).toBe(false);
  });
  it('taken email (any case) → 409 CONFLICT email_taken, no email', async () => {
    await createUser(h.prisma, { email: 'taken@reg.test' });
    const res = await register('TAKEN@reg.test');
    expect(res.status).toBe(409);
    expect(errorOf(res)).toMatchObject({ code: 'CONFLICT', details: { rule: 'email_taken' } });
    expect(h.mail.outbox).toHaveLength(0);
  });
  it('invalid body → 400 with SPEC copy (M04 AC1)', async () => {
    const res = await request(h.server).post('/api/auth/register').send({ fullName: '', email: '', password: '' });
    expect(res.status).toBe(400);
    expect(errorOf(res).fieldErrors).toMatchObject({
      fullName: ['Enter your full name.'],
      email: ['Enter your email address.'],
      password: ['Use at least 8 characters with a letter and a number.'],
    });
  });
  it('a failing mail transport never fails the request (D8)', async () => {
    const spy = vi.spyOn(h.mail, 'send').mockRejectedValueOnce(new Error('smtp down'));
    expect((await register('mailfail@reg.test')).status).toBe(204);
    expect(await h.prisma.user.count({ where: { email: 'mailfail@reg.test' } })).toBe(1);
    spy.mockRestore();
  });
});
```
**Verify:** `VITEST_MAX_WORKERS=1 pnpm --filter @fixit/api test:int` passes (matrix rows for `/auth/register`: 2xx or 429 after the 5th, never 401/403); `pnpm format && VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git commit -m "feat(api): POST /auth/register with confirmation email (M15-T23)"`

### T24 — `POST /auth/confirm-email`
- [x] done
**Files:** `api/src/modules/auth/auth.service.ts`, `api/src/modules/auth/auth.controller.ts`, `api/test/matrix-fixtures.ts`, `api/test/auth-register.int.test.ts`
**Context:** A6, S8; ARCH §6.1 Confirm; D-6; M04 AC2 (reopening → already confirmed; tampered → expired state, i.e. `token_invalid`).
**Do:**
1. `AuthService`: add `type ConfirmEmailBody, type ConfirmEmailResult` to the contracts type import, `findEmailToken, isUsable` to the repo import, and
```ts
  /** A6. Reopening the link after confirming → already_confirmed (D-6). */
  async confirmEmail(body: ConfirmEmailBody): Promise<ConfirmEmailResult> {
    const now = this.clock.now();
    const token = await findEmailToken(this.prisma, body.token, 'confirm_email');
    if (!token) throw AppError.rule('token_invalid');
    if (token.user.emailConfirmedAt !== null) return { status: 'already_confirmed' };
    if (!isUsable(token, now)) throw AppError.rule('token_invalid');
    await this.prisma.$transaction([
      this.prisma.user.update({ where: { id: token.userId }, data: { emailConfirmedAt: now } }),
      this.prisma.authToken.update({ where: { id: token.id }, data: { usedAt: now } }),
    ]);
    return { status: 'confirmed' };
  }
```
2. `AuthController`: add `ConfirmEmailBody, ConfirmEmailResult` to the contracts import and
```ts
  @Public()
  @RateLimit('confirmEmail')
  @Post('confirm-email')
  @HttpCode(200)
  async confirmEmail(@ZBody(ConfirmEmailBody) body: ConfirmEmailBody): Promise<ConfirmEmailResult> {
    return respond(ConfirmEmailResult, await this.auth.confirmEmail(body));
  }
```
3. Matrix row: `auth_confirm_email: async (w) => ({ body: { token: await w.mintEmailToken(w.users.customer.id, 'confirm_email') } }),`
**Test:** add `import { ConfirmEmailResult } from '@fixit/contracts';` at the top of `auth-register.int.test.ts`, then append:
```ts
describe('POST /api/auth/confirm-email', () => {
  const confirm = (token: string) => request(h.server).post('/api/auth/confirm-email').send({ token });
  it('confirms once, then answers already_confirmed (M04 AC2)', async () => {
    await register('confirm@reg.test');
    const token = tokenFromMail(h.mail.last()?.text ?? '');
    const first = await confirm(token);
    expect([first.status, ConfirmEmailResult.parse(first.body).status]).toEqual([200, 'confirmed']);
    const user = await h.prisma.user.findUniqueOrThrow({ where: { email: 'confirm@reg.test' } });
    expect(user.emailConfirmedAt).toEqual(TEST_NOW);
    expect(ConfirmEmailResult.parse((await confirm(token)).body).status).toBe('already_confirmed');
  });
  it('tampered token → 422 token_invalid', async () => {
    const res = await confirm('x'.repeat(43));
    expect(res.status).toBe(422);
    expect(errorOf(res)).toMatchObject({ code: 'RULE_VIOLATION', details: { rule: 'token_invalid' } });
  });
  it('expired after 24 h → 422 token_invalid', async () => {
    await register('late@reg.test');
    const token = tokenFromMail(h.mail.last()?.text ?? '');
    h.clock.advance(86_400_000);
    expect(errorOf(await confirm(token)).details?.rule).toBe('token_invalid');
  });
});
```
**Verify:** `VITEST_MAX_WORKERS=1 pnpm --filter @fixit/api test:int` passes; `pnpm format && VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git commit -m "feat(api): POST /auth/confirm-email (M15-T24)"`

### T25 — `POST /auth/resend-confirmation`
- [x] done
**Files:** `api/src/modules/auth/auth.service.ts`, `api/src/modules/auth/auth.controller.ts`, `api/test/matrix-fixtures.ts`, `api/test/auth-register.int.test.ts`
**Context:** A5, S7/S8/S12; ARCH §3.1 (U, RL 1/60 s, already confirmed → 204); D-6.
**Do:**
1. `AuthService`: add `import type { AuthUser } from '../../common/auth/auth-user';` and
```ts
  /** A5. Already confirmed → 204 without an email. The 1/60 s limit is RateLimitGuard's (decision 008). */
  async resendConfirmation(user: AuthUser): Promise<void> {
    if (user.emailConfirmed) return;
    const row = await this.prisma.user.findUnique({ where: { id: user.id }, select: { email: true, fullName: true } });
    if (!row) throw AppError.notFound('User');
    const raw = await issueEmailToken(this.prisma, user.id, 'confirm_email', this.clock.now());
    await this.notifications.confirmEmail(row, raw);
  }
```
2. `AuthController`:
```ts
  @Roles('user')
  @RateLimit('resendConfirmation')
  @Post('resend-confirmation')
  @HttpCode(204)
  async resendConfirmation(@CurrentUser() user: AuthUser): Promise<void> {
    await this.auth.resendConfirmation(user);
  }
```
3. Matrix row: `auth_resend_confirmation: () => ({}),`
**Test:** append to `auth-register.int.test.ts` (add `import { bearer, signAccessToken } from './tokens';`):
```ts
describe('POST /api/auth/resend-confirmation', () => {
  it('unconfirmed → 204 and a new working link', async () => {
    const u = await createUser(h.prisma, { email: 'resend@reg.test', confirmed: false });
    const res = await request(h.server)
      .post('/api/auth/resend-confirmation')
      .set(bearer(signAccessToken(u.id, ['customer'])));
    expect(res.status).toBe(204);
    expect(h.mail.last()?.subject).toBe('Confirm your email for Fixit');
    const ok = await request(h.server)
      .post('/api/auth/confirm-email')
      .send({ token: tokenFromMail(h.mail.last()?.text ?? '') });
    expect(ConfirmEmailResult.parse(ok.body).status).toBe('confirmed');
  });
  it('already confirmed → 204 and no email', async () => {
    const u = await createUser(h.prisma, { email: 'done@reg.test' });
    const res = await request(h.server)
      .post('/api/auth/resend-confirmation')
      .set(bearer(signAccessToken(u.id, ['customer'])));
    expect(res.status).toBe(204);
    expect(h.mail.outbox).toHaveLength(0);
  });
});
```
**Verify:** `VITEST_MAX_WORKERS=1 pnpm --filter @fixit/api test:int` passes (matrix: admin → 403, anon/suspended → 401); `pnpm format && VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git commit -m "feat(api): POST /auth/resend-confirmation (M15-T25)"`

### T26 — `POST /auth/refresh` (rotation, reuse detection, Origin check)
- [x] done
**Files:** `api/src/modules/auth/auth.service.ts`, `api/src/modules/auth/auth.controller.ts`, `api/test/matrix-fixtures.ts`, `api/test/auth-session.int.test.ts`
**Context:** ARCH §6.1 Refresh, §6.2; D13; D-5; AC4, AC8.
**Do:**
1. `AuthService`:
```ts
  /** ARCH §6.2. Any refusal is 401; the controller clears the cookie. */
  async refresh(raw: string | null, userAgent: string | null): Promise<IssuedSession> {
    if (raw === null) throw AppError.unauthenticated();
    const rotated = await this.tokens.rotate(raw, userAgent);
    if (!rotated.ok) throw AppError.unauthenticated();
    const user = await this.prisma.user.findUnique({ where: { id: rotated.userId }, select: { status: true } });
    if (!user) throw AppError.unauthenticated();
    if (user.status === 'suspended') {
      await this.tokens.revokeFamily(rotated.familyId);
      throw AppError.suspended();
    }
    return { session: await this.sessionFor(rotated.userId, rotated.familyId), refreshToken: rotated.refreshToken };
  }
```
2. `AuthController`: add `AppError` import (`../../common/errors/app-error`), `isSameOriginRequest` (`./origin`), and `clearRefreshCookie, readCookie, REFRESH_COOKIE` to the `./cookies` import; add
```ts
  @Public()
  @RateLimit('refresh')
  @Post('refresh')
  @HttpCode(200)
  async refresh(@Req() req: AppRequest, @Res({ passthrough: true }) res: Response): Promise<AuthSession> {
    if (!isSameOriginRequest(req.headers, this.env.APP_ORIGIN)) throw AppError.unauthenticated(); // AC8
    try {
      const issued = await this.auth.refresh(readCookie(req, REFRESH_COOKIE), userAgentOf(req));
      setRefreshCookie(res, this.env, issued.refreshToken);
      return respond(AuthSession, issued.session);
    } catch (e) {
      clearRefreshCookie(res, this.env);
      throw e;
    }
  }
```
3. Matrix row (`SAME_ORIGIN` is exported from this file since T19):
```ts
  auth_refresh: async (w) => ({
    headers: { ...SAME_ORIGIN, Cookie: `fx_rt=${await w.mintRefreshToken(w.users.customer.id)}` },
  }),
```
**Test:** create `api/test/auth-session.int.test.ts`:
```ts
import { AccessTokenClaims, AuthSession } from '@fixit/contracts';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { RateLimiter } from '../src/common/rate-limit/rate-limiter';
import { createTestApp, TEST_NOW, type TestHarness } from './app';
import { cookieLine, cookieValue, createUser, errorOf, jwtPayload, login, refreshWith } from './auth-helpers';
import { resetDb } from './db';

let h: TestHarness;
beforeAll(async () => {
  h = await createTestApp();
  await resetDb(h.prisma);
});
afterAll(async () => {
  await h.close();
});
beforeEach(() => {
  h.app.get(RateLimiter).reset();
  h.clock.set(TEST_NOW);
});

describe('POST /api/auth/refresh', () => {
  it('rotates: new AuthSession, new cookie, same family (sid)', async () => {
    const u = await createUser(h.prisma, { email: 'rot@session.test' });
    const { refresh } = await login(h.server, 'rot@session.test');
    const res = await refreshWith(h.server, refresh);
    expect(res.status).toBe(200);
    const s = AuthSession.parse(res.body);
    expect(s.user.id).toBe(u.id);
    const next = cookieValue(res, 'fx_rt');
    expect(next).not.toBeNull();
    expect(next).not.toBe(refresh);
    const rows = await h.prisma.refreshToken.findMany({ where: { userId: u.id } });
    expect(new Set(rows.map((r) => r.familyId)).size).toBe(1);
    expect(AccessTokenClaims.parse(jwtPayload(s.accessToken)).sid).toBe(rows[0]?.familyId);
  });
  it('replaying a rotated token → 401 and the whole family is revoked (AC4)', async () => {
    await createUser(h.prisma, { email: 'theft@session.test' });
    const { refresh: first } = await login(h.server, 'theft@session.test');
    const second = cookieValue(await refreshWith(h.server, first), 'fx_rt') ?? '';
    const replay = await refreshWith(h.server, first);
    expect([replay.status, errorOf(replay).code]).toEqual([401, 'UNAUTHENTICATED']);
    expect(cookieLine(replay, 'fx_rt')).toMatch(/^fx_rt=;/); // cleared
    expect((await refreshWith(h.server, second)).status).toBe(401); // the thief's/owner's newer token died too
    const live = await h.prisma.refreshToken.count({
      where: { user: { email: 'theft@session.test' }, revokedAt: null },
    });
    expect(live).toBe(0);
  });
  it('cross-origin, header-less and cookie-less calls → 401 (AC8)', async () => {
    await createUser(h.prisma, { email: 'csrf@session.test' });
    const { refresh } = await login(h.server, 'csrf@session.test');
    const cross = await request(h.server)
      .post('/api/auth/refresh')
      .set({ Origin: 'https://evil.test', 'Sec-Fetch-Site': 'cross-site' })
      .set('Cookie', `fx_rt=${refresh}`);
    expect(cross.status).toBe(401);
    const bare = await request(h.server).post('/api/auth/refresh').set('Cookie', `fx_rt=${refresh}`);
    expect(bare.status).toBe(401);
    const noCookie = await request(h.server).post('/api/auth/refresh').set({ Origin: 'http://localhost:5173' });
    expect(noCookie.status).toBe(401);
    // the token was never consumed by the refused calls
    const sameSite = await request(h.server)
      .post('/api/auth/refresh')
      .set({ 'Sec-Fetch-Site': 'same-origin' })
      .set('Cookie', `fx_rt=${refresh}`);
    expect(sameSite.status).toBe(200);
  });
  it('expired after REFRESH_TOKEN_TTL_DAYS → 401', async () => {
    await createUser(h.prisma, { email: 'old@session.test' });
    const { refresh } = await login(h.server, 'old@session.test');
    h.clock.advance(30 * 86_400_000);
    expect((await refreshWith(h.server, refresh)).status).toBe(401);
  });
  it('suspended user (set in the DB) → 401 ACCOUNT_SUSPENDED (BR-41/42)', async () => {
    const u = await createUser(h.prisma, { email: 'susp@session.test' });
    const { refresh } = await login(h.server, 'susp@session.test');
    await h.prisma.user.update({ where: { id: u.id }, data: { status: 'suspended' } });
    const res = await refreshWith(h.server, refresh);
    expect([res.status, errorOf(res).code]).toEqual([401, 'ACCOUNT_SUSPENDED']);
  });
});
```
**Verify:** `VITEST_MAX_WORKERS=1 pnpm --filter @fixit/api test:int` passes (matrix: every persona 200 on `/auth/refresh`); `pnpm format && VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git commit -m "feat(api): POST /auth/refresh with rotation and reuse detection (M15-T26)"`

### T27 — `POST /auth/logout`
- [x] done
**Files:** `api/src/modules/auth/auth.service.ts`, `api/src/modules/auth/auth.controller.ts`, `api/test/matrix-fixtures.ts`, `api/test/auth-session.int.test.ts`
**Context:** A4; ARCH §3.1 (Pub, cookie + Origin check, revokes the presented token's family, 204, cookie cleared); D-5.
**Do:**
1. `AuthService`:
```ts
  /** A4: revokes the presented token's family (if it maps to one). */
  async logout(raw: string): Promise<void> {
    await this.tokens.revokeByRaw(raw);
  }
```
2. `AuthController`:
```ts
  @Public()
  @Post('logout')
  @HttpCode(204)
  async logout(@Req() req: AppRequest, @Res({ passthrough: true }) res: Response): Promise<void> {
    if (!isSameOriginRequest(req.headers, this.env.APP_ORIGIN)) throw AppError.unauthenticated();
    const raw = readCookie(req, REFRESH_COOKIE);
    if (raw !== null) await this.auth.logout(raw);
    clearRefreshCookie(res, this.env);
  }
```
3. Matrix row:
```ts
  auth_logout: async (w) => ({
    headers: { ...SAME_ORIGIN, Cookie: `fx_rt=${await w.mintRefreshToken(w.users.customer.id)}` },
  }),
```
**Test:** append to `auth-session.int.test.ts`:
```ts
describe('POST /api/auth/logout', () => {
  const logout = (refresh?: string) => {
    const r = request(h.server).post('/api/auth/logout').set({ Origin: 'http://localhost:5173' });
    return refresh === undefined ? r : r.set('Cookie', `fx_rt=${refresh}`);
  };
  it('204, clears the cookie, the family is dead (A4)', async () => {
    await createUser(h.prisma, { email: 'bye@session.test' });
    const { refresh } = await login(h.server, 'bye@session.test');
    const res = await logout(refresh);
    expect(res.status).toBe(204);
    expect(cookieLine(res, 'fx_rt')).toMatch(/^fx_rt=;.*Expires=Thu, 01 Jan 1970/);
    expect((await refreshWith(h.server, refresh)).status).toBe(401);
  });
  it('other sessions of the same user survive', async () => {
    await createUser(h.prisma, { email: 'two@session.test' });
    const a = await login(h.server, 'two@session.test');
    const b = await login(h.server, 'two@session.test');
    await logout(a.refresh);
    expect((await refreshWith(h.server, b.refresh)).status).toBe(200);
  });
  it('no cookie → 204; cross-origin → 401', async () => {
    expect((await logout()).status).toBe(204);
    const cross = await request(h.server).post('/api/auth/logout').set({ Origin: 'https://evil.test' });
    expect(cross.status).toBe(401);
  });
});
```
**Verify:** `VITEST_MAX_WORKERS=1 pnpm --filter @fixit/api test:int` passes; `pnpm format && VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git commit -m "feat(api): POST /auth/logout (M15-T27)"`

### T28 — `POST /auth/forgot-password`
- [x] done
**Files:** `api/src/modules/auth/auth.service.ts`, `api/src/modules/auth/auth.controller.ts`, `api/test/matrix-fixtures.ts`, `api/test/auth-password.int.test.ts`
**Context:** A7, S9 (no enumeration); ARCH §6.1 Forgot (Google-only accounts get a link too); D-6; SPEC §8.6.
**Do:**
1. `AuthService`: add `type ForgotPasswordBody` to the contracts type import and
```ts
  /** A7: always 204. Any existing account (Google-only too) gets a 1-hour link. */
  async forgotPassword(body: ForgotPasswordBody): Promise<void> {
    const user = await this.prisma.user.findUnique({
      where: { email: body.email },
      select: { id: true, email: true, fullName: true },
    });
    if (!user) return;
    const raw = await issueEmailToken(this.prisma, user.id, 'reset_password', this.clock.now());
    await this.notifications.passwordReset(user, raw);
  }
```
2. `AuthController`: add `ForgotPasswordBody` to the contracts import and
```ts
  @Public()
  @RateLimit('forgotPassword')
  @Post('forgot-password')
  @HttpCode(204)
  async forgotPassword(@ZBody(ForgotPasswordBody) body: ForgotPasswordBody): Promise<void> {
    await this.auth.forgotPassword(body);
  }
```
3. Matrix row: `auth_forgot_password: (w) => ({ body: { email: w.login.email } }),`
**Test:** create `api/test/auth-password.int.test.ts`:
```ts
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { RateLimiter } from '../src/common/rate-limit/rate-limiter';
import { createTestApp, TEST_NOW, type TestHarness } from './app';
import { createUser } from './auth-helpers';
import { resetDb } from './db';

let h: TestHarness;
beforeAll(async () => {
  h = await createTestApp();
  await resetDb(h.prisma);
});
afterAll(async () => {
  await h.close();
});
beforeEach(() => {
  h.app.get(RateLimiter).reset();
  h.clock.set(TEST_NOW);
  h.mail.clear();
});

const forgot = (email: string) => request(h.server).post('/api/auth/forgot-password').send({ email });

describe('POST /api/auth/forgot-password', () => {
  it('existing account → 204 and a reset email (S9)', async () => {
    await createUser(h.prisma, { email: 'forgot@pw.test' });
    expect((await forgot('Forgot@pw.test')).status).toBe(204);
    expect(h.mail.last()?.subject).toBe('Reset your Fixit password');
    expect(h.mail.last()?.text).toContain('http://localhost:5173/reset-password?token=');
  });
  it('unknown email → the same 204 and no email (no enumeration)', async () => {
    expect((await forgot('ghost@pw.test')).status).toBe(204);
    expect(h.mail.outbox).toHaveLength(0);
  });
  it('Google-only account also gets a link (ARCH §6.1)', async () => {
    await createUser(h.prisma, { email: 'g-only@pw.test', password: null, googleSub: 'g-pw' });
    await forgot('g-only@pw.test');
    expect(h.mail.outbox).toHaveLength(1);
  });
});
```
**Verify:** `VITEST_MAX_WORKERS=1 pnpm --filter @fixit/api test:int` passes; `pnpm format && VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git commit -m "feat(api): POST /auth/forgot-password (M15-T28)"`

### T29 — `POST /auth/reset-password`
- [x] done
**Files:** `api/src/modules/auth/auth.service.ts`, `api/src/modules/auth/auth.controller.ts`, `api/test/matrix-fixtures.ts`, `api/test/auth-password.int.test.ts`
**Context:** A8, S10; ARCH §6.1 (token 1 h; new hash; revoke all sessions); D-6; AC2 ("old password rejected"), AC4 ("password reset … revoke other sessions").
**Do:**
1. `AuthService`: add `type ResetPasswordBody` to the contracts type import and
```ts
  /** A8. One transaction: new hash, every unused reset link spent, every session revoked. */
  async resetPassword(body: ResetPasswordBody): Promise<void> {
    const now = this.clock.now();
    const token = await findEmailToken(this.prisma, body.token, 'reset_password');
    if (!token || !isUsable(token, now)) throw AppError.rule('token_invalid');
    const passwordHash = await hashPassword(body.password);
    await this.prisma.$transaction([
      this.prisma.user.update({ where: { id: token.userId }, data: { passwordHash } }),
      this.prisma.authToken.updateMany({
        where: { userId: token.userId, type: 'reset_password', usedAt: null },
        data: { usedAt: now },
      }),
      this.prisma.refreshToken.updateMany({
        where: { userId: token.userId, revokedAt: null },
        data: { revokedAt: now },
      }),
    ]);
  }
```
2. `AuthController`: add `ResetPasswordBody` to the contracts import and
```ts
  @Public()
  @RateLimit('resetPassword')
  @Post('reset-password')
  @HttpCode(204)
  async resetPassword(@ZBody(ResetPasswordBody) body: ResetPasswordBody): Promise<void> {
    await this.auth.resetPassword(body);
  }
```
3. Matrix row (the m-login password stays `demo1234`, so later login rows still work):
```ts
  auth_reset_password: async (w) => ({
    body: { token: await w.mintEmailToken(w.login.id, 'reset_password'), password: w.login.password },
  }),
```
**Test:** in `auth-password.int.test.ts` change the helpers import to `import { createUser, errorOf, login, refreshWith, tokenFromMail } from './auth-helpers';`, then append:
```ts
describe('POST /api/auth/reset-password', () => {
  const reset = (token: string, password = 'newpass123') =>
    request(h.server).post('/api/auth/reset-password').send({ token, password });
  it('sets the new password, rejects the old one, ends every session (A8, AC2, AC4)', async () => {
    await createUser(h.prisma, { email: 'reset@pw.test' });
    const { refresh } = await login(h.server, 'reset@pw.test');
    await forgot('reset@pw.test');
    const token = tokenFromMail(h.mail.last()?.text ?? '');
    expect((await reset(token)).status).toBe(204);
    expect((await refreshWith(h.server, refresh)).status).toBe(401);
    const old = await request(h.server).post('/api/auth/login').send({ email: 'reset@pw.test', password: 'demo1234' });
    expect(errorOf(old).details?.rule).toBe('invalid_credentials');
    expect((await login(h.server, 'reset@pw.test', 'newpass123')).session.user.email).toBe('reset@pw.test');
  });
  it('a used link → 422 token_invalid', async () => {
    await createUser(h.prisma, { email: 'twice@pw.test' });
    await forgot('twice@pw.test');
    const token = tokenFromMail(h.mail.last()?.text ?? '');
    await reset(token);
    const again = await reset(token, 'other1234');
    expect([again.status, errorOf(again).details?.rule]).toEqual([422, 'token_invalid']);
  });
  it('expired after 1 h → 422 token_invalid', async () => {
    await createUser(h.prisma, { email: 'slow@pw.test' });
    await forgot('slow@pw.test');
    const token = tokenFromMail(h.mail.last()?.text ?? '');
    h.clock.advance(3_600_000);
    expect(errorOf(await reset(token)).details?.rule).toBe('token_invalid');
  });
  it('weak password → 400 with SPEC copy', async () => {
    const res = await reset('x'.repeat(43), 'short');
    expect(errorOf(res).fieldErrors?.password).toEqual(['Use at least 8 characters with a letter and a number.']);
  });
});
```
**Verify:** `VITEST_MAX_WORKERS=1 pnpm --filter @fixit/api test:int` passes; `pnpm format && VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git commit -m "feat(api): POST /auth/reset-password revokes all sessions (M15-T29)"`

### T30 — `PATCH /me`
- [ ] done
**Files:** `api/src/modules/account/account.service.ts`, `api/src/modules/account/account.controller.ts`, `api/src/modules/account/account.module.ts`, `api/test/matrix-fixtures.ts`, `api/test/account.int.test.ts`
**Context:** F-03, A9, S18/S12/S19; BR-23 (providers keep a mobile); ARCH §3.1 (U only: admin → 403); mock `me_update` handler (same rule); D-4; AC2 (persist), M04 AC6.
**Do:**
1. `account.service.ts`:
```ts
import { Injectable } from '@nestjs/common';
import type { Me, UpdateMeBody } from '@fixit/contracts';
import type { AuthUser } from '../../common/auth/auth-user';
import { AppError } from '../../common/errors/app-error';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { MeService } from './me.service';

@Injectable()
export class AccountService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly me: MeService,
  ) {}

  /** A9. `mobile: null` clears it, except for published providers (BR-23). Ids come from the token only. */
  async update(user: AuthUser, body: UpdateMeBody): Promise<Me> {
    if (body.mobile === null && user.roles.includes('provider')) throw AppError.rule('mobile_missing');
    await this.prisma.user.update({
      where: { id: user.id },
      data: {
        ...(body.fullName === undefined ? {} : { fullName: body.fullName }),
        ...(body.mobile === undefined ? {} : { mobile: body.mobile }),
      },
    });
    return this.me.load(user.id);
  }
}
```
2. `account.controller.ts`:
```ts
import { Controller, Patch } from '@nestjs/common';
import { Me, UpdateMeBody } from '@fixit/contracts';
import type { AuthUser } from '../../common/auth/auth-user';
import { CurrentUser } from '../../common/decorators/current-user';
import { Roles } from '../../common/decorators/roles';
import { ZBody } from '../../common/decorators/zod';
import { respond } from '../../common/http/respond';
import { AccountService } from './account.service';

@Controller('me')
export class AccountController {
  constructor(private readonly account: AccountService) {}

  @Roles('user')
  @Patch()
  async update(@CurrentUser() user: AuthUser, @ZBody(UpdateMeBody) body: UpdateMeBody): Promise<Me> {
    return respond(Me, await this.account.update(user, body));
  }
}
```
3. `account.module.ts`:
```ts
import { Module } from '@nestjs/common';
import { AccountController } from './account.controller';
import { AccountService } from './account.service';
import { MeService } from './me.service';

@Module({ controllers: [AccountController], providers: [MeService, AccountService], exports: [MeService] })
export class AccountModule {}
```
4. Matrix row: `me_update: () => ({ body: { fullName: 'Matrix Person' } }),`
**Test:** append to `account.int.test.ts` (add `import { MOBILE_MESSAGE } from '@fixit/contracts';` to the contracts import and `import { errorOf } from './auth-helpers';`):
```ts
describe('PATCH /api/me', () => {
  const patch = (userId: string, body: object) =>
    request(h.server).patch('/api/me').set(authAs(userId)).send(body);
  it('Olivia: name + mobile saved as E.164 and persisted (M04 AC6, AC2)', async () => {
    const res = await patch('u-olivia', { fullName: 'Olivia M. Martinez', mobile: '077 123 4567' });
    expect(res.status).toBe(200);
    expect(Me.parse(res.body)).toMatchObject({ fullName: 'Olivia M. Martinez', mobile: '+94771234567' });
    const row = await h.prisma.user.findUniqueOrThrow({ where: { id: 'u-olivia' } });
    expect([row.fullName, row.mobile]).toEqual(['Olivia M. Martinez', '+94771234567']);
  });
  it('a customer may clear the mobile', async () => {
    expect(Me.parse((await patch('u-olivia', { mobile: '' })).body).mobile).toBeNull();
  });
  it('Marcus (published provider) clearing it → 422 mobile_missing (BR-23)', async () => {
    const res = await patch('u-marcus', { mobile: '' });
    expect([res.status, errorOf(res).details?.rule]).toEqual([422, 'mobile_missing']);
  });
  it('invalid mobile → 400 with the S12 message', async () => {
    const res = await patch('u-olivia', { mobile: '12345' });
    expect(errorOf(res).fieldErrors?.mobile).toEqual([MOBILE_MESSAGE]);
  });
});
```
**Verify:** `VITEST_MAX_WORKERS=1 pnpm --filter @fixit/api test:int` passes (matrix `/me`: admin 403, anon/suspended 401, others 200); `pnpm format && VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git commit -m "feat(api): PATCH /me (M15-T30)"`

### T31 — `POST /me/password`
- [ ] done
**Files:** `api/src/modules/account/account.service.ts`, `api/src/modules/account/account.controller.ts`, `api/src/modules/account/account.module.ts`, `api/test/matrix-fixtures.ts`, `api/test/auth-password.int.test.ts`
**Context:** A9, S18; ARCH §6.1 Change password (current checked, must differ, other families revoked); D-2, D-4; AC4.
**Do:**
1. `AccountService`: add `type ChangePasswordBody` to the contracts type import, `import { hashPassword, verifyPassword } from '../../infra/crypto/password';`, `import { TokensService } from '../auth/tokens.service';`; replace the constructor with
```ts
  constructor(
    private readonly prisma: PrismaService,
    private readonly me: MeService,
    private readonly tokens: TokensService,
  ) {}
```
and add
```ts
  /** A9. Google-only accounts have no current password → current_password_wrong. Other sessions end (D-2). */
  async changePassword(user: AuthUser, body: ChangePasswordBody): Promise<void> {
    const row = await this.prisma.user.findUnique({ where: { id: user.id }, select: { passwordHash: true } });
    if (!row) throw AppError.notFound('User');
    if (row.passwordHash === null || !(await verifyPassword(row.passwordHash, body.currentPassword)))
      throw AppError.rule('current_password_wrong');
    if (body.newPassword === body.currentPassword) throw AppError.rule('password_reused');
    await this.prisma.user.update({
      where: { id: user.id },
      data: { passwordHash: await hashPassword(body.newPassword) },
    });
    await this.tokens.revokeAllForUser(user.id, user.sessionId);
  }
```
2. `AccountController`: add `HttpCode, Post` to the `@nestjs/common` import, `ChangePasswordBody` to the contracts import and
```ts
  @Roles('user')
  @Post('password')
  @HttpCode(204)
  async changePassword(
    @CurrentUser() user: AuthUser,
    @ZBody(ChangePasswordBody) body: ChangePasswordBody,
  ): Promise<void> {
    await this.account.changePassword(user, body);
  }
```
3. `account.module.ts`: add `imports: [TokensModule],` (`import { TokensModule } from '../auth/tokens.module';`).
4. Matrix row: `me_password: () => ({ body: { currentPassword: MATRIX_PASSWORD, newPassword: 'demo5678' } }),` with `MATRIX_PASSWORD` imported from `./world` (the file already imports `type MatrixWorld` from there: change it to `import { MATRIX_PASSWORD, type MatrixWorld } from './world';`).
**Test:** append to `auth-password.int.test.ts` (add `import { signAccessToken } from './tokens';`):
```ts
describe('POST /api/me/password', () => {
  const change = (token: string, body: object) =>
    request(h.server).post('/api/me/password').set({ Authorization: `Bearer ${token}` }).send(body);
  it('204: other sessions end, this one keeps working, old password rejected (AC4)', async () => {
    await createUser(h.prisma, { email: 'change@pw.test' });
    const here = await login(h.server, 'change@pw.test');
    const other = await login(h.server, 'change@pw.test');
    const res = await change(here.accessToken, { currentPassword: 'demo1234', newPassword: 'changed123' });
    expect(res.status).toBe(204);
    expect((await refreshWith(h.server, other.refresh)).status).toBe(401);
    expect((await refreshWith(h.server, here.refresh)).status).toBe(200);
    const old = await request(h.server).post('/api/auth/login').send({ email: 'change@pw.test', password: 'demo1234' });
    expect(old.status).toBe(401);
  });
  it('wrong current → current_password_wrong; same → password_reused', async () => {
    const u = await createUser(h.prisma, { email: 'rules@pw.test' });
    const token = signAccessToken(u.id, ['customer']);
    const wrong = await change(token, { currentPassword: 'nope12345', newPassword: 'changed123' });
    expect([wrong.status, errorOf(wrong).details?.rule]).toEqual([422, 'current_password_wrong']);
    const same = await change(token, { currentPassword: 'demo1234', newPassword: 'demo1234' });
    expect(errorOf(same).details?.rule).toBe('password_reused');
  });
  it('Google-only account → current_password_wrong', async () => {
    const u = await createUser(h.prisma, { email: 'g2@pw.test', password: null, googleSub: 'g-2' });
    const res = await change(signAccessToken(u.id, ['customer']), { currentPassword: 'x', newPassword: 'changed123' });
    expect(errorOf(res).details?.rule).toBe('current_password_wrong');
  });
});
```
**Verify:** `VITEST_MAX_WORKERS=1 pnpm --filter @fixit/api test:int` passes; `pnpm format && VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git commit -m "feat(api): POST /me/password revokes other sessions (M15-T31)"`

## Checkpoint A (after T31)
Human: `pnpm db:reset`, then `pnpm --filter @fixit/api dev` and, in another shell:
`curl -i -X POST localhost:3000/api/auth/login -H 'content-type: application/json' -d '{"email":"olivia@fixit.test","password":"demo1234"}'` → 200 JSON + `Set-Cookie: fx_rt=…; Max-Age=2592000; Path=/api/auth; HttpOnly; SameSite=Lax`.
`curl -i -X POST localhost:3000/api/auth/forgot-password -H 'content-type: application/json' -d '{"email":"olivia@fixit.test"}'` → 204, and Mailpit (http://localhost:8025) shows `Reset your Fixit password`.

### T32 — Google identity adapter and helpers
- [ ] done
**Files:** `api/src/modules/auth/google-identity.ts`, `api/src/modules/auth/google-identity.test.ts`, `api/src/modules/auth/google-helpers.ts`, `api/src/modules/auth/google-helpers.test.ts`
**Context:** F-02, ARCH §6.1 Google (code flow + PKCE, verify `aud` and `email_verified`), D20; D-3; SPEC §8.4 (`next` same-site relative only).
**Do:**
1. `google-identity.ts`:
```ts
import { CodeChallengeMethod, OAuth2Client } from 'google-auth-library';
import { AppError } from '../../common/errors/app-error';
import type { Env } from '../../config/env.schema';

export interface GoogleProfile {
  sub: string;
  email: string; // lowercased
  emailVerified: boolean;
  name: string | null;
}

/** Port for the Google OAuth client, so tests can fake it (decision 008). */
export abstract class GoogleIdentity {
  abstract authUrl(p: { state: string; codeChallenge: string; redirectUri: string }): string;
  abstract exchange(p: { code: string; codeVerifier: string; redirectUri: string }): Promise<GoogleProfile>;
}

export class GoogleOAuthIdentity extends GoogleIdentity {
  private readonly client: OAuth2Client;

  constructor(
    private readonly clientId: string,
    clientSecret: string,
  ) {
    super();
    this.client = new OAuth2Client({ clientId, clientSecret });
  }

  authUrl(p: { state: string; codeChallenge: string; redirectUri: string }): string {
    return this.client.generateAuthUrl({
      redirect_uri: p.redirectUri,
      scope: ['openid', 'email', 'profile'],
      state: p.state,
      code_challenge: p.codeChallenge,
      code_challenge_method: CodeChallengeMethod.S256,
      prompt: 'select_account',
    });
  }

  async exchange(p: { code: string; codeVerifier: string; redirectUri: string }): Promise<GoogleProfile> {
    const { tokens } = await this.client.getToken({ code: p.code, codeVerifier: p.codeVerifier, redirect_uri: p.redirectUri });
    const idToken = tokens.id_token;
    if (typeof idToken !== 'string') throw new Error('Google returned no id_token');
    const ticket = await this.client.verifyIdToken({ idToken, audience: this.clientId }); // checks aud + signature
    const payload = ticket.getPayload();
    if (!payload?.sub || !payload.email) throw new Error('Google id_token has no sub/email');
    return {
      sub: payload.sub,
      email: payload.email.trim().toLowerCase(),
      emailVerified: payload.email_verified === true,
      name: payload.name ?? null,
    };
  }
}

/** GOOGLE_CLIENT_ID/SECRET unset: the routes answer 404 before reaching this. */
export class DisabledGoogleIdentity extends GoogleIdentity {
  authUrl(): string {
    throw AppError.notFound('Google sign-in');
  }
  exchange(): Promise<GoogleProfile> {
    return Promise.reject(AppError.notFound('Google sign-in'));
  }
}

export const googleEnabled = (env: Pick<Env, 'GOOGLE_CLIENT_ID' | 'GOOGLE_CLIENT_SECRET'>): boolean =>
  (env.GOOGLE_CLIENT_ID ?? '') !== '' && (env.GOOGLE_CLIENT_SECRET ?? '') !== '';

export function googleIdentityFor(env: Env): GoogleIdentity {
  return googleEnabled(env) && env.GOOGLE_CLIENT_ID !== undefined && env.GOOGLE_CLIENT_SECRET !== undefined
    ? new GoogleOAuthIdentity(env.GOOGLE_CLIENT_ID, env.GOOGLE_CLIENT_SECRET)
    : new DisabledGoogleIdentity();
}
```
2. `google-helpers.ts`:
```ts
const BASE = 'http://fixit.invalid';

/** SPEC §8.4: same-site relative paths only; anything else → null. */
export function safeNextPath(raw: string | undefined): string | null {
  if (raw === undefined || !raw.startsWith('/') || raw.startsWith('//') || raw.startsWith('/\\')) return null;
  try {
    const url = new URL(raw, BASE);
    return url.origin === BASE ? `${url.pathname}${url.search}${url.hash}` : null;
  } catch {
    return null;
  }
}

/** D-3: Google's name → FullName rules (2–80 chars). */
export function googleFullName(name: string | null): string {
  const trimmed = (name ?? '').trim().slice(0, 80).trim();
  return trimmed.length >= 2 ? trimmed : 'Fixit user';
}
```
**Test:** `google-helpers.test.ts`:
```ts
import { describe, expect, it } from 'vitest';
import { googleFullName, safeNextPath } from './google-helpers';

describe('safeNextPath', () => {
  it('keeps same-site relative paths', () => {
    expect(safeNextPath('/providers/p01/request')).toBe('/providers/p01/request');
    expect(safeNextPath('/requests?tab=open#x')).toBe('/requests?tab=open#x');
  });
  it('drops anything else', () => {
    for (const bad of [undefined, '', 'https://evil.test', '//evil.test', '/\\evil.test', 'requests'])
      expect(safeNextPath(bad)).toBeNull();
  });
});

describe('googleFullName', () => {
  it('trims and clamps; too short → Fixit user', () => {
    expect(googleFullName('  Ama Perera ')).toBe('Ama Perera');
    expect(googleFullName('x'.repeat(100))).toHaveLength(80);
    expect(googleFullName('A')).toBe('Fixit user');
    expect(googleFullName(null)).toBe('Fixit user');
  });
});
```
`google-identity.test.ts` (no network):
```ts
import { describe, expect, it } from 'vitest';
import { testEnv } from '../../../test/env';
import { DisabledGoogleIdentity, GoogleOAuthIdentity, googleEnabled, googleIdentityFor } from './google-identity';

describe('GoogleOAuthIdentity.authUrl', () => {
  it('asks for openid email profile with PKCE S256 and our state', () => {
    const url = new URL(
      new GoogleOAuthIdentity('cid.apps.googleusercontent.com', 'secret').authUrl({
        state: 'st',
        codeChallenge: 'ch',
        redirectUri: 'http://localhost:5173/api/auth/google/callback',
      }),
    );
    expect(url.hostname).toBe('accounts.google.com');
    const q = url.searchParams;
    expect(q.get('client_id')).toBe('cid.apps.googleusercontent.com');
    expect(q.get('state')).toBe('st');
    expect(q.get('code_challenge')).toBe('ch');
    expect(q.get('code_challenge_method')).toBe('S256');
    expect(q.get('redirect_uri')).toBe('http://localhost:5173/api/auth/google/callback');
    expect(q.get('scope')).toBe('openid email profile');
  });
});

describe('googleIdentityFor', () => {
  it('disabled unless both env vars are set', () => {
    expect(googleEnabled(testEnv())).toBe(false);
    expect(googleIdentityFor(testEnv())).toBeInstanceOf(DisabledGoogleIdentity);
    const on = testEnv({ GOOGLE_CLIENT_ID: 'cid', GOOGLE_CLIENT_SECRET: 's' });
    expect(googleIdentityFor(on)).toBeInstanceOf(GoogleOAuthIdentity);
  });
});
```
If `generateAuthUrl` joins scopes differently (e.g. `scope` comes back URL-encoded or comma-joined), assert on `q.get('scope')?.split(' ')` containing the three scopes instead; if the option names differ, **STOP**.
**Verify:** `VITEST_MAX_WORKERS=1 pnpm --filter @fixit/api test:unit` passes; `pnpm format && VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git commit -m "feat(api): Google identity adapter and next/name helpers (M15-T32)"`

### T33 — `GET /auth/google` (start)
- [ ] done
**Files:** `api/src/modules/auth/google.service.ts`, `api/src/modules/auth/google.controller.ts`, `api/src/modules/auth/auth.module.ts`, `api/test/matrix-fixtures.ts`, `api/test/auth-google.int.test.ts`, `api/test/auth-login.int.test.ts`
**Context:** F-02, A2, ARCH §3.1 (`?next&intent`; signed state cookie; 302), §6.1; D-3; AC7 (unset env → 404).
**Do:**
1. `google.service.ts`:
```ts
import { Inject, Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { z } from 'zod';
import type { GoogleStartQuery } from '@fixit/contracts';
import { AppError } from '../../common/errors/app-error';
import { ENV } from '../../config/config.module';
import type { Env } from '../../config/env.schema';
import { pkceChallenge, randomToken } from '../../infra/crypto/tokens';
import { GOOGLE_STATE_TTL_SEC } from './cookies';
import { safeNextPath } from './google-helpers';
import { GoogleIdentity, googleEnabled } from './google-identity';

/** Contents of the fx_gs cookie (decision 008). */
export const GoogleState = z.object({
  typ: z.literal('google_state'),
  state: z.string().min(1),
  verifier: z.string().min(1),
  next: z.string().nullable(),
  intent: z.enum(['provider']).nullable(),
});
export type GoogleState = z.infer<typeof GoogleState>;

@Injectable()
export class GoogleService {
  private readonly jwt: JwtService;

  constructor(
    private readonly google: GoogleIdentity,
    @Inject(ENV) private readonly env: Env,
  ) {
    this.jwt = new JwtService({ secret: env.JWT_ACCESS_SECRET, signOptions: { algorithm: 'HS256' } });
  }

  /** A2 start: Google URL + the signed state cookie value. */
  start(q: GoogleStartQuery): { url: string; stateCookie: string } {
    this.assertEnabled();
    const state = randomToken();
    const verifier = randomToken();
    const claims: GoogleState = {
      typ: 'google_state',
      state,
      verifier,
      next: safeNextPath(q.next),
      intent: q.intent ?? null,
    };
    const stateCookie = this.jwt.sign(claims, { expiresIn: GOOGLE_STATE_TTL_SEC });
    const url = this.google.authUrl({ state, codeChallenge: pkceChallenge(verifier), redirectUri: this.redirectUri() });
    return { url, stateCookie };
  }

  private assertEnabled(): void {
    if (!googleEnabled(this.env)) throw AppError.notFound('Google sign-in'); // AC7
  }

  private redirectUri(): string {
    return new URL('/api/auth/google/callback', this.env.APP_ORIGIN).toString();
  }
}
```
2. `google.controller.ts`:
```ts
import { Controller, Get, Inject, Res } from '@nestjs/common';
import type { Response } from 'express';
import { GoogleStartQuery } from '@fixit/contracts';
import { Public } from '../../common/decorators/public';
import { ZQuery } from '../../common/decorators/zod';
import { ENV } from '../../config/config.module';
import type { Env } from '../../config/env.schema';
import { setGoogleStateCookie } from './cookies';
import { GoogleService } from './google.service';

@Controller('auth/google')
export class GoogleController {
  constructor(
    private readonly google: GoogleService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  @Public()
  @Get()
  start(@ZQuery(GoogleStartQuery) query: GoogleStartQuery, @Res() res: Response): void {
    const { url, stateCookie } = this.google.start(query);
    setGoogleStateCookie(res, this.env, stateCookie);
    res.redirect(302, url);
  }
}
```
3. `auth.module.ts`: add `import { ENV } from '../../config/config.module';`, `import type { Env } from '../../config/env.schema';`, `import { GoogleController } from './google.controller';`, `import { GoogleIdentity, googleIdentityFor } from './google-identity';`, `import { GoogleService } from './google.service';`; set `controllers: [AuthController, GoogleController]` and
```ts
  providers: [
    AuthService,
    GoogleService,
    { provide: GoogleIdentity, inject: [ENV], useFactory: (env: Env): GoogleIdentity => googleIdentityFor(env) },
  ],
```
4. Matrix row (test env has no Google vars → 404 for every persona, which is allowed for public routes): `auth_google: () => ({ query: { next: '/requests' } }),`
**Test:**
- Append to `auth-login.int.test.ts`:
```ts
describe('Google disabled (AC7)', () => {
  it('GET /api/auth/google → 404 when GOOGLE_CLIENT_ID/SECRET are unset', async () => {
    const res = await request(h.server).get('/api/auth/google');
    expect([res.status, errorOf(res).code]).toEqual([404, 'NOT_FOUND']);
  });
});
```
- Create `api/test/auth-google.int.test.ts`:
```ts
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { RateLimiter } from '../src/common/rate-limit/rate-limiter';
import { GoogleIdentity, type GoogleProfile } from '../src/modules/auth/google-identity';
import { createTestApp, TEST_NOW, type TestHarness } from './app';
import { cookieLine, cookieValue, headerOf } from './auth-helpers';
import { resetDb } from './db';

class FakeGoogle extends GoogleIdentity {
  profile: GoogleProfile = { sub: 'g-new', email: 'new@gmail.test', emailVerified: true, name: 'Ama Perera' };
  failExchange = false;
  authUrl(p: { state: string; codeChallenge: string; redirectUri: string }): string {
    const u = new URL('https://accounts.google.test/auth');
    u.searchParams.set('state', p.state);
    u.searchParams.set('code_challenge', p.codeChallenge);
    u.searchParams.set('redirect_uri', p.redirectUri);
    return u.toString();
  }
  exchange(): Promise<GoogleProfile> {
    return this.failExchange ? Promise.reject(new Error('bad code')) : Promise.resolve(this.profile);
  }
}

const fake = new FakeGoogle();
let h: TestHarness;
beforeAll(async () => {
  h = await createTestApp({
    env: { GOOGLE_CLIENT_ID: 'test-client', GOOGLE_CLIENT_SECRET: 'test-secret' },
    overrides: [{ provide: GoogleIdentity, useValue: fake }],
  });
  await resetDb(h.prisma);
});
afterAll(async () => {
  await h.close();
});
beforeEach(() => {
  h.app.get(RateLimiter).reset();
  h.clock.set(TEST_NOW);
  fake.failExchange = false;
});

/** Runs GET /auth/google and returns what the browser would carry to the callback. */
async function startFlow(query: Record<string, string> = {}) {
  const res = await request(h.server).get('/api/auth/google').query(query);
  const location = new URL(headerOf(res, 'location'));
  return { res, location, state: location.searchParams.get('state') ?? '', cookie: cookieValue(res, 'fx_gs') };
}

describe('GET /api/auth/google', () => {
  it('302 to Google with PKCE S256, our callback URL and a state cookie (A2)', async () => {
    const { res, location, state, cookie } = await startFlow({ next: '/requests', intent: 'provider' });
    expect(res.status).toBe(302);
    expect(location.origin).toBe('https://accounts.google.test');
    expect(location.searchParams.get('redirect_uri')).toBe('http://localhost:5173/api/auth/google/callback');
    expect(location.searchParams.get('code_challenge')).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(state).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(cookie).not.toBeNull();
    const line = cookieLine(res, 'fx_gs') ?? '';
    for (const part of ['HttpOnly', 'SameSite=Lax', 'Path=/api/auth/google', 'Max-Age=600']) expect(line).toContain(part);
  });
});
```
**Verify:** `VITEST_MAX_WORKERS=1 pnpm --filter @fixit/api test:int` passes (matrix `/auth/google`: 404 for all personas, accepted for public); `pnpm format && VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git commit -m "feat(api): GET /auth/google with PKCE state cookie (M15-T33)"`

### T34 — `GET /auth/google/callback`
- [ ] done
**Files:** `api/src/modules/auth/google.service.ts`, `api/src/modules/auth/google.controller.ts`, `api/test/matrix-fixtures.ts`, `api/test/auth-google.int.test.ts`
**Context:** F-02 ("Google email counts as confirmed"), A2; ARCH §6.1 Google (find by `googleSub`, else link by email setting `emailConfirmedAt`, else create confirmed; admin → error; suspended → `/login?error=suspended`; refresh cookie; 302 `/auth/google/done?next=`); D-3; AC7.
**Do:**
1. `GoogleService`:
   - add imports: `import { Logger } from '@nestjs/common';` (merge), `type GoogleCallbackQuery` (merge into the contracts type import), `import { Clock } from '../../infra/clock/clock';`, `import { PrismaService } from '../../infra/prisma/prisma.service';`, `import { TokensService } from './tokens.service';`, `googleFullName` (merge into the `./google-helpers` import), `type GoogleProfile` (merge into the `./google-identity` import);
   - add near the top of the file:
```ts
export interface GoogleCallbackResult {
  redirect: string; // absolute URL on APP_ORIGIN
  refreshToken: string | null; // set only on success
}
type LoginError = 'google_cancelled' | 'suspended';
```
   - replace the constructor with:
```ts
  private readonly logger = new Logger('GoogleService');

  constructor(
    private readonly google: GoogleIdentity,
    private readonly prisma: PrismaService,
    private readonly clock: Clock,
    private readonly tokens: TokensService,
    @Inject(ENV) private readonly env: Env,
  ) {
    this.jwt = new JwtService({ secret: env.JWT_ACCESS_SECRET, signOptions: { algorithm: 'HS256' } });
  }
```
   (keep `private readonly jwt: JwtService;` above it);
   - add the methods:
```ts
  /** A2 callback. Never throws for user-caused failures: every outcome is a redirect (decision 008). */
  async callback(q: GoogleCallbackQuery, stateCookie: string | null, userAgent: string | null): Promise<GoogleCallbackResult> {
    this.assertEnabled();
    const st = this.readState(stateCookie);
    if (st === null || q.error !== undefined || q.code === undefined || q.state !== st.state)
      return this.fail('google_cancelled');
    let profile: GoogleProfile;
    try {
      profile = await this.google.exchange({ code: q.code, codeVerifier: st.verifier, redirectUri: this.redirectUri() });
    } catch (e) {
      this.logger.warn(`Google code exchange failed: ${e instanceof Error ? e.message : String(e)}`);
      return this.fail('google_cancelled');
    }
    if (!profile.emailVerified) return this.fail('google_cancelled');
    const user = await this.findOrCreate(profile);
    if (user === null) return this.fail('google_cancelled'); // admin email: no Google sign-in for admins
    if (user.status === 'suspended') return this.fail('suspended');
    const { refreshToken } = await this.tokens.startFamily(user.id, userAgent);
    const params = new URLSearchParams();
    if (st.next !== null) params.set('next', st.next);
    if (st.intent !== null) params.set('intent', st.intent);
    const qs = params.toString();
    return { redirect: this.appUrl(`/auth/google/done${qs === '' ? '' : `?${qs}`}`), refreshToken };
  }

  /** By googleSub, else link by email (confirming it), else create a confirmed customer. Admin → null. */
  private async findOrCreate(p: GoogleProfile): Promise<{ id: string; status: 'active' | 'suspended' } | null> {
    const select = { id: true, status: true, isAdmin: true, emailConfirmedAt: true } as const;
    const bySub = await this.prisma.user.findUnique({ where: { googleSub: p.sub }, select });
    if (bySub) return bySub.isAdmin ? null : bySub;
    const byEmail = await this.prisma.user.findUnique({ where: { email: p.email }, select });
    if (byEmail) {
      if (byEmail.isAdmin) return null;
      if (byEmail.status === 'suspended') return byEmail; // never linked
      return this.prisma.user.update({
        where: { id: byEmail.id },
        data: { googleSub: p.sub, emailConfirmedAt: byEmail.emailConfirmedAt ?? this.clock.now() },
        select,
      });
    }
    return this.prisma.user.create({
      data: { email: p.email, fullName: googleFullName(p.name), googleSub: p.sub, emailConfirmedAt: this.clock.now() },
      select,
    });
  }

  private readState(raw: string | null): GoogleState | null {
    if (raw === null) return null;
    try {
      const payload: unknown = this.jwt.verify(raw);
      return GoogleState.parse(payload);
    } catch {
      return null;
    }
  }

  private fail(error: LoginError): GoogleCallbackResult {
    return { redirect: this.appUrl(`/login?error=${error}`), refreshToken: null };
  }

  private appUrl(pathAndQuery: string): string {
    return `${new URL(this.env.APP_ORIGIN).origin}${pathAndQuery}`;
  }
```
2. `GoogleController`: add `Req` to the `@nestjs/common` import, `GoogleCallbackQuery` to the contracts import, `import type { AppRequest } from '../../common/http/app-request';`, and `clearGoogleStateCookie, GOOGLE_STATE_COOKIE, readCookie, setRefreshCookie, userAgentOf` to the `./cookies` import; add
```ts
  @Public()
  @Get('callback')
  async callback(
    @ZQuery(GoogleCallbackQuery) query: GoogleCallbackQuery,
    @Req() req: AppRequest,
    @Res() res: Response,
  ): Promise<void> {
    const result = await this.google.callback(query, readCookie(req, GOOGLE_STATE_COOKIE), userAgentOf(req));
    clearGoogleStateCookie(res, this.env);
    if (result.refreshToken !== null) setRefreshCookie(res, this.env, result.refreshToken);
    res.redirect(302, result.redirect);
  }
```
3. Matrix row: `auth_google_callback: () => ({ query: { code: 'matrix', state: 'matrix' } }),`
**Test:** append to `auth-google.int.test.ts` (add `AuthSession` from `@fixit/contracts`, and `createUser, refreshWith` to the `./auth-helpers` import):
```ts
describe('GET /api/auth/google/callback (AC7)', () => {
  const callback = (query: Record<string, string>, cookie: string | null) => {
    const r = request(h.server).get('/api/auth/google/callback').query(query);
    return cookie === null ? r : r.set('Cookie', `fx_gs=${cookie}`);
  };
  async function signIn(profile: GoogleProfile, start: Record<string, string> = {}) {
    fake.profile = profile;
    const { state, cookie } = await startFlow(start);
    const res = await callback({ code: 'ok', state }, cookie);
    return { res, location: new URL(headerOf(res, 'location')), refresh: cookieValue(res, 'fx_rt') };
  }

  it('new Google user → created confirmed, cookie set, lands on /auth/google/done with next + intent', async () => {
    const { res, location, refresh } = await signIn(
      { sub: 'g-new', email: 'new@gmail.test', emailVerified: true, name: 'Ama Perera' },
      { next: '/providers/p01/request', intent: 'provider' },
    );
    expect(res.status).toBe(302);
    expect(`${location.origin}${location.pathname}`).toBe('http://localhost:5173/auth/google/done');
    expect(location.searchParams.get('next')).toBe('/providers/p01/request');
    expect(location.searchParams.get('intent')).toBe('provider');
    expect(cookieLine(res, 'fx_gs')).toMatch(/^fx_gs=;/); // state cookie cleared
    const user = await h.prisma.user.findUniqueOrThrow({ where: { email: 'new@gmail.test' } });
    expect([user.googleSub, user.passwordHash, user.emailConfirmedAt, user.fullName]).toEqual([
      'g-new',
      null,
      TEST_NOW,
      'Ama Perera',
    ]);
    const session = AuthSession.parse((await refreshWith(h.server, refresh ?? '')).body); // what /auth/google/done does
    expect(session.user).toMatchObject({ email: 'new@gmail.test', emailConfirmed: true, authMethods: ['google'] });
  });
  it('existing email → linked and confirmed; the same sub signs in next time', async () => {
    const u = await createUser(h.prisma, { email: 'link@gmail.test', confirmed: false });
    const first = await signIn({ sub: 'g-link', email: 'link@gmail.test', emailVerified: true, name: 'Link' });
    expect(first.location.pathname).toBe('/auth/google/done');
    const row = await h.prisma.user.findUniqueOrThrow({ where: { id: u.id } });
    expect([row.googleSub, row.emailConfirmedAt]).toEqual(['g-link', TEST_NOW]);
    const again = await signIn({ sub: 'g-link', email: 'changed@gmail.test', emailVerified: true, name: 'Link' });
    expect(again.location.pathname).toBe('/auth/google/done');
    expect(await h.prisma.user.count({ where: { email: 'changed@gmail.test' } })).toBe(0);
  });
  it('admin email → refused, nothing linked, no cookie', async () => {
    const admin = await createUser(h.prisma, { email: 'boss@gmail.test', isAdmin: true });
    const { location, refresh } = await signIn({ sub: 'g-boss', email: 'boss@gmail.test', emailVerified: true, name: 'Boss' });
    expect(`${location.pathname}${location.search}`).toBe('/login?error=google_cancelled');
    expect(refresh).toBeNull();
    expect((await h.prisma.user.findUniqueOrThrow({ where: { id: admin.id } })).googleSub).toBeNull();
  });
  it('suspended account → /login?error=suspended, not linked', async () => {
    const s = await createUser(h.prisma, { email: 'susp@gmail.test', status: 'suspended' });
    const { location, refresh } = await signIn({ sub: 'g-susp', email: 'susp@gmail.test', emailVerified: true, name: 'S' });
    expect(`${location.pathname}${location.search}`).toBe('/login?error=suspended');
    expect(refresh).toBeNull();
    expect((await h.prisma.user.findUniqueOrThrow({ where: { id: s.id } })).googleSub).toBeNull();
  });
  it('state mismatch, missing cookie, Google error, failed exchange, unverified email → google_cancelled', async () => {
    const before = await h.prisma.user.count();
    const { state, cookie } = await startFlow();
    const outcomes = [
      await callback({ code: 'ok', state: 'wrong' }, cookie),
      await callback({ code: 'ok', state }, null),
      await callback({ error: 'access_denied', state }, cookie),
    ];
    fake.failExchange = true;
    outcomes.push(await callback({ code: 'ok', state }, cookie));
    fake.failExchange = false;
    fake.profile = { sub: 'g-unv', email: 'unv@gmail.test', emailVerified: false, name: 'U' };
    outcomes.push(await callback({ code: 'ok', state }, cookie));
    for (const res of outcomes) {
      expect(res.status).toBe(302);
      expect(headerOf(res, 'location')).toBe('http://localhost:5173/login?error=google_cancelled');
      expect(cookieValue(res, 'fx_rt')).toBeNull();
    }
    expect(await h.prisma.user.count()).toBe(before);
  });
  it('an unsafe next is dropped', async () => {
    const { location } = await signIn(
      { sub: 'g-next', email: 'next@gmail.test', emailVerified: true, name: 'Next' },
      { next: 'https://evil.test' },
    );
    expect(location.search).toBe('');
  });
});
```
**Verify:** `VITEST_MAX_WORKERS=1 pnpm --filter @fixit/api test:int` passes; the matrix shows no `todo` left for the 14 auth ids (`grep -c todo` on the int output only lists non-auth endpoints); `pnpm format && VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git commit -m "feat(api): Google callback with linking and suspension checks (M15-T34)"`

### T35 — Rate-limit integration tests (AC6)
- [ ] done
**Files:** `api/test/rate-limit.int.test.ts`
**Context:** ARCH §6.3 table; D-1; AC6 (6th login within a minute for the same IP+email → `RATE_LIMITED`; resend twice within 60 s → 429).
**Do:** create the file:
```ts
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { RateLimiter } from '../src/common/rate-limit/rate-limiter';
import { createTestApp, TEST_NOW, type TestHarness } from './app';
import { createUser, DEMO_PASSWORD, errorOf } from './auth-helpers';
import { resetDb } from './db';
import { bearer, signAccessToken } from './tokens';

let h: TestHarness;
beforeAll(async () => {
  h = await createTestApp();
  await resetDb(h.prisma);
});
afterAll(async () => {
  await h.close();
});
beforeEach(() => {
  h.app.get(RateLimiter).reset();
  h.clock.set(TEST_NOW);
});

const loginAt = (path: string, email: string, password: string) =>
  request(h.server).post(path).send({ email, password });

describe('rate limits (AC6)', () => {
  it('6th login within a minute for the same IP+email → 429 RATE_LIMITED, even with the right password', async () => {
    await createUser(h.prisma, { email: 'rl@limit.test' });
    for (let i = 0; i < 5; i++) expect((await loginAt('/api/auth/login', 'rl@limit.test', 'nope12345')).status).toBe(401);
    const sixth = await loginAt('/api/auth/login', 'rl@limit.test', DEMO_PASSWORD);
    expect([sixth.status, errorOf(sixth).code]).toEqual([429, 'RATE_LIMITED']);
    expect((await loginAt('/api/auth/login', 'other@limit.test', 'nope12345')).status).toBe(401); // other email: own bucket
    expect((await loginAt('/api/auth/admin/login', 'rl@limit.test', DEMO_PASSWORD)).status).toBe(429); // shared bucket
    h.clock.advance(60_000);
    expect((await loginAt('/api/auth/login', 'rl@limit.test', DEMO_PASSWORD)).status).toBe(200);
  });
  it('resend confirmation twice within 60 s → 429; fine again after 60 s', async () => {
    const u = await createUser(h.prisma, { email: 'resend@limit.test', confirmed: false });
    const resend = () =>
      request(h.server).post('/api/auth/resend-confirmation').set(bearer(signAccessToken(u.id, ['customer'])));
    expect((await resend()).status).toBe(204);
    expect((await resend()).status).toBe(429);
    h.clock.advance(60_000);
    expect((await resend()).status).toBe(204);
  });
  it('forgot-password: 4th request for one email within an hour → 429', async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 4; i++)
      statuses.push((await request(h.server).post('/api/auth/forgot-password').send({ email: 'x@limit.test' })).status);
    expect(statuses).toEqual([204, 204, 204, 429]);
  });
});
```
**Verify:** `VITEST_MAX_WORKERS=1 pnpm --filter @fixit/api test:int` passes; `pnpm format && VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git commit -m "test(api): auth rate limits (M15-T35)"`

### T36 — Web: mock `resolveActor` accepts a real API JWT (AC5)
- [ ] done
**Files:** `web/src/mocks/lib/identity.test.ts`
**Context:** ARCH §4.3 `resolveActor`, D2; milestone AC5 (mixed mode: signed in for real, other domains mocked); fixtures `u-marcus` (p01 published), `u-ruwan` (suspended). No production code changes (D-11) — if a case fails, **STOP** and write a blocker.
**Do:** create the test (the web test setup resets the mock db before each test):
```ts
import { describe, expect, it } from 'vitest';
import { resolveActor } from './identity';

const b64url = (o: object): string =>
  btoa(JSON.stringify(o)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
/** Same shape as the API's HS256 token (decision 008: includes sid); the signature is never checked by mocks (D2). */
const apiJwt = (claims: object): string =>
  `${b64url({ alg: 'HS256', typ: 'JWT' })}.${b64url(claims)}.c2lnbmF0dXJlLW5vdC1jaGVja2Vk`;
const withBearer = (token: string): Request =>
  new Request('http://localhost/api/me/provider/dashboard', { headers: { Authorization: `Bearer ${token}` } });
const FUTURE = 4_102_444_800; // 2100-01-01

describe('resolveActor with a real API access token (AC5, D2)', () => {
  it('seeded user: roles come from the mock db, not the claim', () => {
    const token = apiJwt({ sub: 'u-marcus', roles: ['customer'], sid: 'fam-1', iat: 1, exp: FUTURE });
    expect(resolveActor(withBearer(token))).toEqual({ userId: 'u-marcus', roles: ['customer', 'provider'] });
  });
  it('user that exists only in the real DB → shadow actor from the claims', () => {
    const token = apiJwt({ sub: 'cmnewuser0001', roles: ['customer'], sid: 'fam-2', iat: 1, exp: FUTURE });
    expect(resolveActor(withBearer(token))).toEqual({ userId: 'cmnewuser0001', roles: ['customer'] });
  });
  it('expired token → 401; suspended fixture user → ACCOUNT_SUSPENDED', () => {
    expect(() => resolveActor(withBearer(apiJwt({ sub: 'u-marcus', roles: ['customer'], iat: 1, exp: 2 })))).toThrow(
      /expired/,
    );
    expect(() =>
      resolveActor(withBearer(apiJwt({ sub: 'u-ruwan', roles: ['customer'], iat: 1, exp: FUTURE }))),
    ).toThrow(/suspended/i);
  });
});
```
**Verify:** `VITEST_MAX_WORKERS=1 pnpm --filter @fixit/web test -- src/mocks/lib/identity.test.ts` passes; `pnpm format && VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git commit -m "test(web): mock resolveActor accepts real API JWTs (M15-T36)"`

### T37 — Web: `auth` leaves the default mock domains
- [ ] done
**Files:** `.env.example` (and your untracked `apps/web/.env.local`)
**Context:** milestone header (`VITE_MOCK_DOMAINS=catalog,providers,requests,reviews,admin`); `docs/milestones/M00-index.md` "Mock domains over time"; ARCH §4.4, D23. `GOOGLE` stays off (`VITE_GOOGLE_ENABLED=false`, AC7).
**Do:**
1. In `.env.example`, web section: replace `VITE_MOCK_DOMAINS=all` with `VITE_MOCK_DOMAINS=catalog,providers,requests,reviews,admin`, and replace the comment line above it with `# Phase C: each backend milestone removes its domain (docs/milestones/M00-index.md). After M15: auth is real.`
2. Set the same `VITE_MOCK_DOMAINS` line in `apps/web/.env.local` (gitignored; create it from the web section of `.env.example` if missing). Don't commit it.
3. Don't touch `apps/web/.env.mock` (`pnpm dev:mock` keeps `all`).
**Verify:** `git diff .env.example` shows only those two lines; `pnpm --filter @fixit/web build` succeeds (the Vite plugin validates the list); `pnpm format && VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git commit -m "chore(web): auth domain is real by default (M15-T37)"`

### T38 — M15 acceptance checks
- [ ] done
**Files:** none (results go in your final report; a human records the manual ones in the M15 review)
**Context:** `docs/milestones/M15-auth-api.md` acceptance criteria; M04 acceptance criteria.
**Do:** run every check; mark each ✅/❌ with the evidence in your report.
1. **AC1 matrix:** `VITEST_MAX_WORKERS=1 pnpm --filter @fixit/api test:int -- test/authz-matrix.int.test.ts` → every row of the 14 §3.1 endpoints passes for anon, customer, otherCustomer, provider, otherProvider, admin, suspended; no auth id is `todo`.
2. **AC4 (automated part):** `auth-session.int.test.ts` passes (cookie attributes, rotation, replay → 401 + family revoked); `auth-password.int.test.ts` passes (reset and change revoke sessions). `grep -rn "localStorage" apps/web/src/lib/auth-store.ts apps/web/src/lib/http.ts` → no access-token storage.
3. **AC6:** `rate-limit.int.test.ts` passes.
4. **AC7 (automated part):** `auth-google.int.test.ts` and the `Google disabled` test in `auth-login.int.test.ts` pass.
5. **AC8:** the cross-origin test in `auth-session.int.test.ts` passes; `origin.test.ts` passes.
6. **AC5 (automated part):** `identity.test.ts` passes.
7. `pnpm format && VITEST_MAX_WORKERS=1 pnpm verify` green; `git log --oneline m15-start..` shows one commit per task T1–T37.
8. Manual checks for the human (write them in the report as "needs human", with these exact steps):
   - `pnpm db:reset && pnpm dev`, with `apps/web/.env.local` from T37. At 1440px and 390px:
   - **AC2:** `/signup` new email → S7; Mailpit http://localhost:8025 shows `Confirm your email for Fixit` → its link opens S8 `Email confirmed` → Continue → `/`; reopen the link → `Your email is already confirmed`. Log out, log in with the new account. `/forgot-password` → Mailpit `Reset your Fixit password` → S10 → new password → `/login` toast → the old password shows the S5 banner, the new one works. `/account`: change name + mobile `077 123 4567`, change password; stop and restart the API (`Ctrl-C`, `pnpm dev` again) → the changes are still there. Walk M04 AC1–AC9 the same way (M04 AC8's DevPanel forced 401 still works only on mocked endpoints: use any Discover/profile call).
   - **AC3:** wrong password → S5 banner `That email and password don't match. Try again or reset your password.`; Olivia → `/`; Marcus → `/dashboard`; `admin@fixit.test` via `/admin/login` → `/admin`; Olivia via `/admin/login` → `That email and password don't match.`; `docker compose exec postgres psql -U fixit fixit -c "update \"User\" set status='suspended' where email='olivia@fixit.test'"` → wrong password still shows the credentials banner, the right one shows `Your account is suspended. If you think this is a mistake, email us at hello@fixit.test.` (set her back to `active` afterwards).
   - **AC4:** after login, reload → still signed in; DevTools → Application → Cookies: `fx_rt` is HttpOnly, SameSite=Lax, Path=/api/auth; Local Storage has no access token.
   - **AC5:** signed in for real as Olivia: Discover, a provider profile, Request Service → S12 → submit → S13, My requests; as Marcus: `/dashboard` and a request detail — all served by MSW (DevTools Network shows `(from service worker)`/MSW log) with no 401s.
   - **AC6:** six wrong logins in a row for one email → the 6th shows `Too many attempts. Wait a few minutes and try again.`
   - **AC7 (optional, needs real Google credentials):** set `GOOGLE_CLIENT_ID/SECRET` in `apps/api/.env`, authorised redirect URI `http://localhost:5173/api/auth/google/callback`, and `VITE_GOOGLE_ENABLED=true`; `Continue with Google` from `/login?next=/requests` → Google → back on `/requests`. With the vars unset: `curl -i localhost:3000/api/auth/google` → 404 and the button is hidden.
**Verify:** all automated items ✅; manual items listed for the human.
**Commit:** none (no file changes). If any automated item fails, fix it in a new commit `fix(api): … (M15-T38)` with a test that failed before the fix, or **STOP** with a blocker.

## Checkpoints
- After T22: "Human: `VITEST_MAX_WORKERS=1 pnpm --filter @fixit/api test:int` — `auth-login` and `account` files green; matrix shows login/admin-login/me rows."
- After T31: Checkpoint A above (curl login + Mailpit reset email).
- After T34: "Human (optional): with real Google credentials, run the AC7 round trip from T38."
- After T37: "Human: `pnpm db:reset && pnpm dev`, run the T38 manual list at 1440 and 390 (sign-up → Mailpit → confirm; reset; S18 persists across an API restart; Marcus → `/dashboard` with MSW)."

## Blockers
### T23 — `POST /auth/register` test expects one password message, the contract returns it three times
- **Problem:** the plan's `auth-register.int.test.ts` case "invalid body → 400 with SPEC copy (M04 AC1)" asserts `fieldErrors.password` toMatchObject `['Use at least 8 characters with a letter and a number.']` (exact one-element array). `Password` in `contracts/src/common/primitives.ts` fails the min-length, letter and number rules on an empty string and each rule uses the same SPEC message, so the API returns that message 3 times. Everything else in T23 (service, controller, matrix row, other tests) passes; typecheck and lint are green. This is the only red test.
- **Options:**
  1. Relax the test to `expect.arrayContaining([...])` (still checks the SPEC copy; I did not apply it because it changes a plan-provided assertion).
  2. Dedupe identical messages per field in the contracts error mapping / `ZodValidationPipe` (changes M14 behaviour and its test; outside M15 scope).
  3. Make `Password` in contracts emit one message (contracts change, affects web forms; outside M15 scope).
- **Resolution:** user chose option 1 (arrayContaining); applied in T23.
- **State (before resolution):** T23 changes are in the working tree, uncommitted, with the plan's original assertion. T1–T22 are committed.


## Nice-to-haves (not tasks)
- Refresh grace window (a few seconds) so two tabs refreshing at once don't trip reuse detection and sign both out.
- Constant-time-ish `forgot-password` (send the email after the response) to close the timing side channel on account existence.
- Move the mock auth handlers' 24 h / 1 h TTLs to `AUTH_TOKEN_TTL_MS` from contracts.
- Raise or skip the 300/min default throttle in the integration test env before the matrix grows past ~40 endpoints × 7 personas (M16+).
- Daily cleanup of refresh rows expired > 7 days (ARCH §6.2) lands with the expiry job (M18).
