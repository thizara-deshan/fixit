# PLAN-M14 — API foundation
Milestone: `docs/milestones/M14-api-foundation.md` · Start tag: `m14-start` · Verify-all: `pnpm verify`
Mock domains at start → end: all → all. Only `GET /api/health` becomes real. **No web screen changes.** `apps/api` does not exist yet; this plan creates it.

Conventions for the executor:
- T1 creates tag `m14-start` and branch `m14-api-foundation` from the current HEAD. One commit per task, using the message given, ending with the attribution lines from your session instructions.
- Run `pnpm format` before `pnpm verify` in every task. Code below may not be Prettier-exact.
- Code blocks are complete files unless the step says "add", "replace" or "edit". Tests import `describe/expect/it/vi/beforeAll/afterAll` from `vitest` explicitly.
- Paths are relative to the repo root. `api/` below means `apps/api/`.
- From T5 on, `pnpm verify` needs Docker running (it starts Postgres via `pnpm db:test:up`). If Docker is not running or port 5432/1025/8025 is taken, **STOP** and write a blocker.
- TypeScript rules for `apps/api`:
  - Interfaces and type aliases (`Env`, `AuthUser`, `AppRequest`, `Role`, …) are imported with `import type` (verbatimModuleSyntax).
  - Classes used for Nest dependency injection (`PrismaService`, `Clock`, `MailService`, `StorageService`, `AuditService`, `Reflector`, `HealthService`) are imported as **values** (never `import type`), or DI breaks at runtime.
  - Numbers inside template literals are wrapped in `String(…)` (lint `restrict-template-expressions`).
- If `pnpm lint` flags plan code with `no-unsafe-*`, `no-unnecessary-type-assertion` or `restrict-template-expressions`, apply the smallest fix the message names (add/remove one `as` assertion, wrap in `String()`). Never add `eslint-disable`. If the fix needs more than 2 changed lines, **STOP** and write a blocker.
- If a library API differs from what the code assumes (NestJS 11, Prisma 6, `@nestjs/throttler` 6, `@nestjs/jwt` 11, `@node-rs/argon2` 2, nodemailer, Vitest 3.2 projects, unplugin-swc, supertest 7, zod 4), **STOP** and write a blocker.
- Never set `PRISMA_USER_CONSENT_FOR_DANGEROUS_AI_ACTION` yourself. If a Prisma command refuses to run because it was started by an AI agent, record that step as a human check in your final report and continue with the next step.

Planner's decisions the executor must follow:
- **D-1 Health in the registry.** `ENDPOINTS.health` = `GET /health`, access `['public']`, owner `none`, response `HealthResponse = {ok: true, db: boolean}`, domain `'infra'` (new `Domain` value, ARCH §3.7). `infra` is **not** a mock domain: the web never calls `/health`, so there is no MSW handler. Health always answers 200; `db` is `false` when `SELECT 1` fails.
- **D-2 Matrix guard vs. unbuilt endpoints.** `ENDPOINTS` already holds ~60 entries whose Nest routes arrive in M15–M20. Read literally, AC5 ("fails if an id has no entry") would make the matrix red until M20. So the matrix test iterates **every** `ENDPOINTS` entry; an entry with no Nest route yet is reported as `it.todo('… no API route yet')`; an entry that **has** a route but no `matrix-fixtures.ts` row fails; a fixture row for an unrouted id fails. Combined with the boot-time route audit (every route ↔ exactly one entry), a new endpoint cannot ship without matrix rows.
- **D-3 Route audit is strict.** Besides ARCH §7.1 (`@Public`/`@Roles` present; exactly one `ENDPOINTS` match), the audit also refuses: both `@Public` and `@Roles` on one route; two handlers on the same method + path; decorators that differ from the entry's `access` (`@Public()` ⇔ `['public']`; `@Roles(...)` set = `access` set).
- **D-4 Test DB reset.** `globalSetup` runs `DROP SCHEMA public CASCADE; CREATE SCHEMA public;` + `prisma migrate deploy` on `fixit_test` instead of `prisma migrate reset --force --skip-seed`. Same result (empty, fully migrated DB); `migrate reset` refuses to run under AI agents.
- **D-5 Trigram index in the schema.** The pg_trgm GIN index is declared in `schema.prisma` (`@@index([searchText(ops: raw("gin_trgm_ops"))], type: Gin, map: "provider_search_trgm")`) so later `migrate dev` runs don't try to drop it. `CREATE EXTENSION IF NOT EXISTS pg_trgm` is prepended to the init migration and `CREATE SEQUENCE request_ref_seq START 2062` appended (ARCH §8.1, §7.5).
- **D-6 Config without `@nestjs/config`.** `main.ts` reads `apps/api/.env` (if present) with `node:util` `parseEnv`, lets real environment variables win, and calls `loadEnv()` (zod, ARCH §7.10). Invalid → prints every bad variable and exits 1. The parsed `Env` goes into `AppModule.register(env)`, which provides it under the `ENV` token.
- **D-7 Versions & module format.** Prisma **6** (ARCH §8.1 syntax), NestJS 11, Vitest 3.2 (as in the repo). `apps/api` is CommonJS at runtime (`"type": "commonjs"`, Nest SWC builder). At runtime Nest requires `@fixit/contracts` from `dist/` (D19). `tsc`, ESLint and Vitest read contracts/fixtures from `src/` (tsconfig `customConditions: ["source"]`, Vitest aliases), so typecheck/lint/test need no build.
- **D-8 Libraries added now.** `@nestjs/jwt` (HS256 verify in `JwtAuthGuard`; M15 issues tokens with it) and `@node-rs/argon2` (argon2id; its defaults equal ARCH §6.1 `m=19456, t=2, p=1`; needed now because the seed stores demo password hashes). Both fill library slots ARCH leaves unnamed.
- **D-9 Default throttle.** `ThrottlerModule.forRoot([{ name: 'default', ttl: 60_000, limit: 300 }])` (planner value: 300 requests/min per IP on every route). M15 adds the per-route limits of ARCH §6.3.
- **D-10 Seed counts.** The fixtures now hold **14** provider profiles (p01–p10, p12–p14 published; p11 Kasun draft), not 10. AC1 is checked as "p01–p10 present, 13 published, 14 profiles in total, 8 categories, 3 districts, 18 towns, the 8 prototype refs, `nextval ≥ 2062`".
- **D-11 Seed details.** One argon2 hash of `demo1234` is reused for every user whose `authMethods` include `password`; users with `google` get `googleSub = 'seed-google-<id>'`; Google-only users get no password hash. `ratingAvg`/`reviewCount` (`ratingFrom`), `startingPrice`/`startingUnit` (`computeStartingPrice`), `searchText` (`providerSearchText`) and `Service.nameKey` (`serviceNameKey`) are computed by the seed. A hidden review takes `hiddenById/hiddenReason/hiddenAt` from its `review_hide` audit row. A document's `storageKey` is `documents/<providerId>/<documentId>.<ext>` (the files are not on disk; M17 decides placeholders). Seeding truncates all tables first.
- **D-12 Lint scope for Prisma.** `@prisma/client` may also be imported in `apps/api/prisma/**`, `apps/api/test/**` and `apps/api/src/**/*.test.ts` (seed and tests are not runtime code). Everything else stays as ARCH §9.6.
- **D-13 Field errors once.** `toFieldErrors(zodError)` moves to `@fixit/contracts` (dotted path keys, root issues under `_form`), so the API pipe and the MSW mocks produce identical `fieldErrors`. The mock file re-exports it.
- **D-14 Storage driver.** Only `local` exists. `STORAGE_DRIVER=s3` makes the API refuse to boot with `STORAGE_DRIVER=s3 is not implemented until M22.` Local files keep their content type in a sidecar `<key>.meta.json`.
- **D-15 Web mock default.** `.env.example` sets `VITE_MOCK_DOMAINS=all` (Phase C start). `pnpm dev` reads `apps/web/.env.local` (gitignored), created from it. No committed `.env.development` (it would override `.env.local`).
- **D-16 Watch builds keep `dist/`.** tsup `clean` is off in watch mode so `pnpm dev` never deletes `dist/` while Nest starts.

## File map
| File | Create/Modify | Responsibility |
|---|---|---|
| `packages/contracts/src/infra/schemas.ts` | Create | `HealthResponse` |
| `packages/contracts/src/endpoints.ts` | Modify | `Domain` += `infra`; `EndpointId`; `health` entry |
| `packages/contracts/src/endpoints.test.ts` | Modify | M14 row test |
| `packages/contracts/src/common/errors.ts` (+ `errors.test.ts`) | Modify / Create | `toFieldErrors()` |
| `packages/contracts/src/search/search-text.ts` (+ test) | Create | `providerSearchText()` (BR-03, ARCH §7.6) |
| `packages/contracts/src/providers/services.ts` (+ test) | Modify | `serviceNameKey()` |
| `packages/contracts/src/index.ts` | Modify | exports |
| `packages/contracts/tsup.config.ts`, `packages/fixtures/tsup.config.ts` | Modify | no clean in watch |
| `apps/web/src/mocks/lib/errors.ts` | Modify | re-export `toFieldErrors` from contracts |
| `docker-compose.yml`, `docker/postgres-init.sql` | Create | Postgres 16 (3 dbs + pg_trgm), Mailpit |
| `package.json` (root) | Modify | `dev`, `build:packages`, `db:*`, `verify` |
| `pnpm-workspace.yaml` | Modify | `allowBuilds` for Prisma, SWC |
| `eslint.config.js` | Modify | API rules (D-12) |
| `.gitignore`, `.prettierignore` | Modify | `apps/api/var/` |
| `.env.example` | Modify | API section, web `all` |
| `apps/api/package.json`, `tsconfig.json`, `tsconfig.build.json`, `nest-cli.json`, `vitest.config.ts` | Create | package scaffold |
| `apps/api/prisma/schema.prisma` | Create | full model (ARCH §8.1, §8.2) |
| `apps/api/prisma/migrations/<ts>_init/migration.sql` | Create (generated + edited) | tables + pg_trgm + `request_ref_seq` |
| `apps/api/prisma/seed.ts`, `seed-world.ts`, `seed-guard.ts` (+ test) | Create | dev seed from `@fixit/fixtures`, refuses in production |
| `apps/api/src/config/env.schema.ts` (+ test), `config.module.ts` | Create | `EnvSchema`, `loadEnv`, `ENV` token |
| `apps/api/src/infra/prisma/prisma.service.ts`, `prisma.module.ts`, `truncate.ts`, `errors.ts`, `enum-map.ts`, `enums.test.ts` | Create | Prisma adapter + helpers |
| `apps/api/src/infra/crypto/password.ts` (+ test) | Create | argon2id hash/verify |
| `apps/api/src/infra/clock/clock.ts` (+ test), `clock.module.ts` | Create | `Clock`, `SystemClock`, `FakeClock` |
| `apps/api/src/infra/mail/mail.service.ts`, `smtp.mail.ts`, `memory.mail.ts`, `mail.module.ts` | Create | `MailService` adapters |
| `apps/api/src/infra/storage/storage.service.ts`, `local.storage.ts` (+ test), `storage.module.ts` | Create | `StorageService` (local) |
| `apps/api/src/infra/audit/audit.service.ts`, `audit.module.ts` | Create | `AuditService.record(tx, …)` |
| `apps/api/src/common/errors/app-error.ts` (+ test) | Create | `AppError` + `buildEnvelope` |
| `apps/api/src/common/http/respond.ts`, `app-request.ts`, `request-id.middleware.ts` (+ tests) | Create | `respond()`, request type, `x-request-id` |
| `apps/api/src/common/pipes/zod-validation.pipe.ts` (+ test) | Create | `ZodValidationPipe` |
| `apps/api/src/common/decorators/zod.ts`, `public.ts`, `roles.ts`, `current-user.ts` | Create | `@ZBody/@ZQuery/@ZParams`, `@Public`, `@Roles`, `@CurrentUser` |
| `apps/api/src/common/auth/auth-user.ts` | Create | `AuthUser` |
| `apps/api/src/common/filters/map-exception.ts` (+ test), `all-exceptions.filter.ts`, `all-exceptions.http.test.ts` | Create | ARCH §7.3 mapping + filter |
| `apps/api/src/common/guards/jwt-auth.guard.ts`, `roles.guard.ts`, `guards.test.ts` | Create | ARCH §6.3 guards |
| `apps/api/src/common/boot/audit-routes.ts` (+ test), `route-audit.service.ts` (+ test) | Create | ARCH §7.1 boot-time route check |
| `apps/api/src/modules/health/health.service.ts` (+ test), `health.controller.ts`, `health.module.ts` | Create | `GET /health` |
| `apps/api/src/app.module.ts`, `app.setup.ts`, `main.ts` | Create | wiring, guard order, bootstrap |
| `apps/api/test/setup.ts`, `env.ts`, `tokens.ts`, `global-setup.ts`, `db.ts`, `app.ts` | Create | test harness (ARCH §9.2) |
| `apps/api/test/matrix.ts` (+ `matrix.test.ts`), `world.ts`, `matrix-fixtures.ts`, `authz-matrix.int.test.ts` | Create | matrix scaffold (ARCH §9.3) |
| `apps/api/test/health.int.test.ts`, `audit.int.test.ts`, `seed.int.test.ts` | Create | integration tests |

## Tasks

### T1 — Contracts: `HealthResponse` and the `health` registry entry
- [x] done
**Files:** `packages/contracts/src/infra/schemas.ts`, `packages/contracts/src/endpoints.ts`, `packages/contracts/src/endpoints.test.ts`, `packages/contracts/src/index.ts`
**Context:** ARCH §3.7 (`GET /health`, Pub, `{ok, db}`), §2.7; D-1.
**Do:**
1. `git tag m14-start && git switch -c m14-api-foundation`.
2. Create `packages/contracts/src/infra/schemas.ts`:
```ts
import { z } from 'zod';

/** GET /api/health (ARCH §3.7). `ok` = the process answers; `db` = `SELECT 1` succeeded. */
export const HealthResponse = z.object({ ok: z.literal(true), db: z.boolean() });
export type HealthResponse = z.infer<typeof HealthResponse>;
```
3. In `endpoints.ts`: add `import { HealthResponse } from './infra/schemas';` next to the other imports. Replace the `Domain` line with:
```ts
export type Domain = 'auth' | 'catalog' | 'providers' | 'requests' | 'reviews' | 'admin' | 'infra'; // infra = not a mock domain (D-1)
```
4. Add as the **last** entry of the `ENDPOINTS` object:
```ts
  health: {
    id: 'health',
    domain: 'infra',
    method: 'GET',
    path: '/health',
    access: ['public'],
    owner: 'none',
    response: HealthResponse,
    refs: ['§3.7', 'deploy'],
  },
```
5. After the `ENDPOINTS` object add:
```ts
export type EndpointId = keyof typeof ENDPOINTS;
```
6. In `index.ts` add `export * from './infra/schemas';`.
**Test:** append inside the `describe('ENDPOINTS', …)` block of `endpoints.test.ts`:
```ts
  it('M14 infra row matches ARCHITECTURE §3.7', () => {
    expect(ENDPOINTS.health).toMatchObject({
      method: 'GET',
      path: '/health',
      access: ['public'],
      owner: 'none',
      domain: 'infra',
    });
    expect(ENDPOINTS.health.response.parse({ ok: true, db: false })).toEqual({ ok: true, db: false });
  });
```
**Verify:** `pnpm --filter @fixit/contracts test` passes; `pnpm verify` green.
**Commit:** `git commit -m "feat(contracts): health response and registry entry (M14-T1)"`

### T2 — Contracts: shared `toFieldErrors()`
- [x] done
**Files:** `packages/contracts/src/common/errors.ts`, `packages/contracts/src/common/errors.test.ts`, `apps/web/src/mocks/lib/errors.ts`
**Context:** ARCH §7.2 (400 `VALIDATION_FAILED` with SPEC messages); D-13. Existing implementation: `apps/web/src/mocks/lib/errors.ts` `toFieldErrors`.
**Do:**
1. Append to `packages/contracts/src/common/errors.ts` (the file already imports `z`):
```ts
/** ZodError → `{ 'services.0.name': [messages] }`; issues on the root go under `_form`. Used by the API pipe and the MSW mocks (same keys on both sides). */
export function toFieldErrors(e: z.ZodError): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const issue of e.issues) {
    const key = issue.path.map(String).join('.') || '_form';
    (out[key] ??= []).push(issue.message);
  }
  return out;
}
```
2. In `apps/web/src/mocks/lib/errors.ts`: delete the local `export function toFieldErrors(…) { … }`; change the contracts import to `import { ErrorEnvelope, TransitionError, toFieldErrors, type ErrorCode } from '@fixit/contracts';` and add the line `export { toFieldErrors };` under the imports. Nothing else changes.
**Test:** `packages/contracts/src/common/errors.test.ts`
```ts
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { toFieldErrors } from './errors';

describe('toFieldErrors', () => {
  it('keys nested issues by dotted path', () => {
    const S = z.object({ services: z.array(z.object({ name: z.string().min(2, 'Too short.') })) });
    const r = S.safeParse({ services: [{ name: 'ok' }, { name: 'x' }] });
    expect(r.success).toBe(false);
    if (!r.success) expect(toFieldErrors(r.error)).toEqual({ 'services.1.name': ['Too short.'] });
  });
  it('collects several messages per key and puts root issues under _form', () => {
    const S = z
      .object({ a: z.string().min(3, 'Min 3.').regex(/\d/, 'Needs a digit.') })
      .refine(() => false, 'Whole form is wrong.');
    const r = S.safeParse({ a: 'x' });
    if (r.success) throw new Error('expected failure');
    expect(toFieldErrors(r.error)).toEqual({ a: ['Min 3.', 'Needs a digit.'] });
    const root = z.string().safeParse(1);
    if (root.success) throw new Error('expected failure');
    expect(Object.keys(toFieldErrors(root.error))).toEqual(['_form']);
  });
});
```
**Verify:** `pnpm --filter @fixit/contracts test` and `pnpm --filter @fixit/web test` pass (mock handler tests unchanged); `pnpm verify` green.
**Commit:** `git commit -m "refactor(contracts): share toFieldErrors between API and mocks (M14-T2)"`

### T3 — Contracts: `providerSearchText()` and `serviceNameKey()`
- [x] done
**Files:** `packages/contracts/src/search/search-text.ts`, `packages/contracts/src/search/search-text.test.ts`, `packages/contracts/src/providers/services.ts`, `packages/contracts/src/providers/services.test.ts`, `packages/contracts/src/index.ts`
**Context:** BR-03; ARCH §7.6 ("`searchText` = lowercased businessName + ' ' + category.name + ' ' + service names"), §8.1 `Service.nameKey` = `lower(trim(name))`; milestone note "computed by the seed with the contracts functions".
**Do:**
1. `packages/contracts/src/search/search-text.ts`:
```ts
/** BR-03 haystack stored in ProviderProfile.searchText (ARCH §7.6). Null/blank parts are skipped. */
export function providerSearchText(p: {
  businessName: string | null;
  categoryName: string | null;
  serviceNames: readonly string[];
}): string {
  return [p.businessName, p.categoryName, ...p.serviceNames]
    .filter((s): s is string => s !== null && s.trim() !== '')
    .map((s) => s.trim())
    .join(' ')
    .toLowerCase();
}
```
2. Append to `packages/contracts/src/providers/services.ts`:
```ts
/** Case-insensitive uniqueness key for a provider's service names (ARCH §8.1 `Service.nameKey`). */
export const serviceNameKey = (name: string): string => name.trim().toLowerCase();
```
3. `index.ts`: add `export * from './search/search-text';` (`services.ts` is already exported).
**Test:** `packages/contracts/src/search/search-text.test.ts`
```ts
import { describe, expect, it } from 'vitest';
import { providerSearchText } from './search-text';

describe('providerSearchText', () => {
  it('joins business, category and services, lowercased', () => {
    expect(
      providerSearchText({
        businessName: 'Bell & Sons Plumbing',
        categoryName: 'Plumbing',
        serviceNames: ['Leak repair', ' Drain unclogging '],
      }),
    ).toBe('bell & sons plumbing plumbing leak repair drain unclogging');
  });
  it('skips null and blank parts', () => {
    expect(providerSearchText({ businessName: null, categoryName: '  ', serviceNames: [] })).toBe('');
    expect(providerSearchText({ businessName: 'Silva', categoryName: null, serviceNames: ['Wiring'] })).toBe(
      'silva wiring',
    );
  });
});
```
Append to `services.test.ts` (add `serviceNameKey` to its import from `./services`):
```ts
describe('serviceNameKey', () => {
  it('trims and lowercases', () => {
    expect(serviceNameKey('  Leak Repair ')).toBe('leak repair');
    expect(serviceNameKey('LEAK repair')).toBe(serviceNameKey('leak Repair'));
  });
});
```
**Verify:** `pnpm --filter @fixit/contracts test` passes; `pnpm verify` green.
**Commit:** `git commit -m "feat(contracts): provider search text and service name key (M14-T3)"`

### T4 — Watch builds keep `dist/`; `build:packages` script
- [x] done
**Files:** `packages/contracts/tsup.config.ts`, `packages/fixtures/tsup.config.ts`, `package.json`
**Context:** D-16, D19 (Nest consumes `dist/`).
**Do:**
1. Replace both `tsup.config.ts` files with:
```ts
import { defineConfig } from 'tsup';

export default defineConfig((options) => ({
  entry: ['src/index.ts'],
  format: ['esm', 'cjs'],
  dts: true,
  clean: !options.watch, // keep dist/ during `pnpm dev` so the API can start while tsup rebuilds (D-16)
  sourcemap: true,
  target: 'es2022',
  outDir: 'dist',
}));
```
2. Root `package.json` scripts: add `"build:packages": "pnpm --filter @fixit/contracts --filter @fixit/fixtures build"`.
**Verify:** `pnpm build:packages` succeeds and `ls packages/contracts/dist/index.cjs packages/fixtures/dist/index.cjs` lists both files; `pnpm verify` green.
**Commit:** `git commit -m "chore: keep package dist during watch builds (M14-T4)"`

### T5 — Docker: Postgres 16 (3 databases + pg_trgm) and Mailpit
- [ ] done
**Files:** `docker-compose.yml`, `docker/postgres-init.sql`, `package.json`, `.gitignore`, `.prettierignore`
**Context:** ARCH §1, §9.6 (`db:test:up` in verify), §10.1, §10.2; AC1, AC7.
**Do:**
1. `docker-compose.yml`:
```yaml
name: fixit
services:
  postgres:
    image: postgres:16
    environment:
      POSTGRES_USER: fixit
      POSTGRES_PASSWORD: fixit
      POSTGRES_DB: fixit
    ports:
      - '5432:5432'
    volumes:
      - pgdata:/var/lib/postgresql/data
      - ./docker/postgres-init.sql:/docker-entrypoint-initdb.d/01-init.sql:ro
    healthcheck:
      # TCP check: during first-start init the server listens only on the socket, so this waits for init to finish
      test: ['CMD-SHELL', 'pg_isready -h 127.0.0.1 -U fixit -d fixit']
      interval: 2s
      timeout: 3s
      retries: 30
  mailpit:
    image: axllent/mailpit:latest
    ports:
      - '1025:1025'
      - '8025:8025'
    healthcheck:
      test: ['CMD', '/mailpit', 'readyz']
      interval: 2s
      timeout: 3s
      retries: 30
volumes:
  pgdata:
```
2. `docker/postgres-init.sql`:
```sql
-- Runs once, when the pgdata volume is empty (ARCHITECTURE §1).
CREATE DATABASE fixit_test;
CREATE DATABASE fixit_e2e;
\connect fixit
CREATE EXTENSION IF NOT EXISTS pg_trgm;
\connect fixit_test
CREATE EXTENSION IF NOT EXISTS pg_trgm;
\connect fixit_e2e
CREATE EXTENSION IF NOT EXISTS pg_trgm;
```
3. Root `package.json` scripts: add
```json
"db:up": "docker compose up -d --wait",
"db:down": "docker compose down",
"db:test:up": "docker compose up -d --wait postgres",
```
and replace `verify` with `"pnpm format:check && pnpm lint && pnpm typecheck && pnpm db:test:up && pnpm test && pnpm build"`.
4. `.gitignore`: add a line `apps/api/var/`. `.prettierignore`: add `apps/api/var`.
**Verify:**
- `pnpm db:up` exits 0.
- `docker compose exec -T postgres psql -U fixit -d fixit -Atc "select datname from pg_database where datname like 'fixit%' order by 1"` prints `fixit`, `fixit_e2e`, `fixit_test`.
- `docker compose exec -T postgres psql -U fixit -d fixit_test -Atc "select extname from pg_extension where extname='pg_trgm'"` prints `pg_trgm` (same for `-d fixit_e2e`).
- `curl -s -o /dev/null -w '%{http_code}\n' http://localhost:8025` prints `200`.
- `pnpm verify` green.
**Commit:** `git commit -m "chore: docker postgres and mailpit for dev and tests (M14-T5)"`

### T6 — `apps/api` package scaffold
- [ ] done
**Files:** `apps/api/package.json`, `apps/api/tsconfig.json`, `apps/api/vitest.config.ts`, `apps/api/test/setup.ts`, `pnpm-workspace.yaml`, `eslint.config.js`
**Context:** ARCH §1 (`apps/api` layout), §9.1 (Vitest + SWC, projects `unit`/`int`), §9.6 lint; D-7, D-12. The `build`, `dev`, `start` scripts and `nest-cli.json` come in T29; the int `globalSetup` in T30.
**Do:**
1. `apps/api/package.json`:
```json
{
  "name": "@fixit/api",
  "version": "0.0.0",
  "private": true,
  "type": "commonjs",
  "scripts": {
    "test": "vitest run --passWithNoTests",
    "test:unit": "vitest run --project unit --passWithNoTests",
    "test:int": "vitest run --project int --passWithNoTests",
    "typecheck": "tsc --noEmit",
    "lint": "eslint .",
    "prisma:generate": "prisma generate"
  }
}
```
2. Install (from the repo root):
```sh
pnpm --filter @fixit/api add @fixit/contracts@workspace:* @nestjs/common@^11 @nestjs/core@^11 @nestjs/platform-express@^11 @nestjs/throttler@^6 @nestjs/jwt@^11 @prisma/client@^6.16.0 @node-rs/argon2@^2 helmet@^8 nodemailer reflect-metadata@^0.2 rxjs@^7 zod@^4.6.7
pnpm --filter @fixit/api add -D @fixit/fixtures@workspace:* @nestjs/cli@^11 @nestjs/testing@^11 @swc/cli @swc/core prisma@^6.16.0 tsx@^4 typescript@~5.9.3 vitest@^3.2.7 unplugin-swc supertest@^7 @types/supertest @types/express@^5 @types/node@^22 @types/nodemailer
```
3. `pnpm-workspace.yaml` → `allowBuilds:` add `prisma: true`, `'@prisma/engines': true`, `'@prisma/client': true`, `'@swc/core': true`, `'@nestjs/core': false`. Run `pnpm install`. If it still prints "Ignored build scripts: <pkg>", add `<pkg>: false` and run `pnpm install` again.
4. `apps/api/tsconfig.json`:
```json
{
  "extends": "../../tsconfig.base.json",
  "compilerOptions": {
    "types": ["node"],
    "experimentalDecorators": true,
    "emitDecoratorMetadata": true,
    "customConditions": ["source"]
  },
  "include": ["src", "test", "prisma", "vitest.config.ts"]
}
```
5. `apps/api/vitest.config.ts`:
```ts
import { fileURLToPath } from 'node:url';
import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

const fromHere = (p: string): string => fileURLToPath(new URL(p, import.meta.url));

export default defineConfig({
  // SWC keeps decorator metadata (esbuild drops it), which Nest DI needs.
  plugins: [swc.vite({ module: { type: 'es6' } })],
  resolve: {
    // D-7: tests read the workspace packages from src/, no build step
    alias: {
      '@fixit/contracts': fromHere('../../packages/contracts/src/index.ts'),
      '@fixit/fixtures': fromHere('../../packages/fixtures/src/index.ts'),
    },
  },
  test: {
    environment: 'node',
    setupFiles: ['test/setup.ts'],
    projects: [
      {
        extends: true,
        test: {
          name: 'unit',
          include: ['src/**/*.test.ts', 'prisma/**/*.test.ts', 'test/**/*.test.ts'],
          exclude: ['**/*.int.test.ts', '**/node_modules/**', '**/dist/**'],
        },
      },
      {
        extends: true,
        test: {
          name: 'int',
          include: ['test/**/*.int.test.ts'],
          fileParallelism: false,
          testTimeout: 30_000,
          hookTimeout: 60_000,
        },
      },
    ],
  },
});
```
6. `apps/api/test/setup.ts`:
```ts
import 'reflect-metadata';
```
7. `eslint.config.js`: replace the last block (`// API (from M14): …`) with:
```js
  // API (M14)
  {
    files: ['apps/api/**/*.ts'],
    rules: { '@typescript-eslint/no-extraneous-class': ['error', { allowWithDecorator: true }] },
  },
  // Prisma allowed: infra, module mappers, repos; plus seed scripts and tests (D-12)
  {
    files: [
      'apps/api/src/infra/**/*.ts',
      'apps/api/src/modules/**/mappers*.ts',
      'apps/api/src/**/*.repo.ts',
      'apps/api/prisma/**/*.ts',
      'apps/api/test/**/*.ts',
      'apps/api/src/**/*.test.ts',
    ],
    rules: { 'no-restricted-imports': 'off' },
  },
```
**Verify:** `pnpm --filter @fixit/api typecheck` and `pnpm --filter @fixit/api test` succeed (no tests yet); `pnpm verify` green.
**Commit:** `git commit -m "chore(api): scaffold the NestJS package (M14-T6)"`

### T7 — Env schema with readable boot errors
- [ ] done
**Files:** `apps/api/src/config/env.schema.ts`, `apps/api/src/config/env.schema.test.ts`, `apps/api/src/config/config.module.ts`, `apps/api/test/env.ts`
**Context:** ARCH §7.10, §10.3; AC3; D-6.
**Do:**
1. `apps/api/src/config/env.schema.ts`:
```ts
import { z } from 'zod';

export const EnvSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']),
    PORT: z.coerce.number().int().default(3000),
    DATABASE_URL: z.url(),
    APP_ORIGIN: z.url(), // http://localhost:5173 in dev; links + Origin check
    JWT_ACCESS_SECRET: z.string().min(32),
    ACCESS_TOKEN_TTL_SEC: z.coerce.number().int().default(900),
    REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().default(30),
    COOKIE_SECURE: z.stringbool().default(true),
    TRUST_PROXY: z.stringbool().default(false),
    SMTP_URL: z.string().min(1), // smtp://localhost:1025 (Mailpit)
    MAIL_FROM: z.string().min(1),
    CONTACT_EMAIL: z.email(),
    STORAGE_DRIVER: z.enum(['local', 's3']).default('local'),
    STORAGE_LOCAL_DIR: z.string().default('./var/storage'),
    S3_ENDPOINT: z.url().optional(),
    S3_BUCKET: z.string().optional(),
    S3_ACCESS_KEY_ID: z.string().optional(),
    S3_SECRET_ACCESS_KEY: z.string().optional(),
    S3_REGION: z.string().default('auto'),
    GOOGLE_CLIENT_ID: z.string().optional(),
    GOOGLE_CLIENT_SECRET: z.string().optional(),
    ENABLE_JOBS: z.stringbool().default(true), // false in integration tests (jobs invoked directly)
  })
  .superRefine((e, ctx) => {
    if (e.STORAGE_DRIVER === 's3')
      for (const k of ['S3_ENDPOINT', 'S3_BUCKET', 'S3_ACCESS_KEY_ID', 'S3_SECRET_ACCESS_KEY'] as const)
        if (!e[k]) ctx.addIssue({ code: 'custom', path: [k], message: 'required when STORAGE_DRIVER=s3' });
    if (e.NODE_ENV === 'production' && !e.COOKIE_SECURE)
      ctx.addIssue({ code: 'custom', path: ['COOKIE_SECURE'], message: 'must be true in production' });
  });
export type Env = z.output<typeof EnvSchema>;

export class EnvError extends Error {
  override readonly name = 'EnvError';
}

/** Parses once at boot. Throws EnvError listing every invalid variable by name (AC3). */
export function loadEnv(raw: Record<string, string | undefined>): Env {
  const r = EnvSchema.safeParse(raw);
  if (r.success) return r.data;
  const lines = r.error.issues.map((i) => `  - ${i.path.map(String).join('.') || '(root)'}: ${i.message}`);
  throw new EnvError(`Invalid API environment (apps/api/.env or process env):\n${lines.join('\n')}`);
}
```
2. `apps/api/src/config/config.module.ts`:
```ts
import { Global, Module, type DynamicModule } from '@nestjs/common';
import type { Env } from './env.schema';

/** Injection token for the parsed Env: `constructor(@Inject(ENV) env: Env)`. */
export const ENV = Symbol.for('fixit.env');

@Global()
@Module({})
export class AppConfigModule {
  static forRoot(env: Env): DynamicModule {
    return { module: AppConfigModule, providers: [{ provide: ENV, useValue: env }], exports: [ENV] };
  }
}
```
3. `apps/api/test/env.ts`:
```ts
import { loadEnv, type Env } from '../src/config/env.schema';

/** Matches docker-compose.yml. Integration tests only ever touch this database. */
export const TEST_DATABASE_URL = 'postgresql://fixit:fixit@localhost:5432/fixit_test';

export const TEST_ENV_VARS = {
  NODE_ENV: 'test',
  DATABASE_URL: TEST_DATABASE_URL,
  APP_ORIGIN: 'http://localhost:5173',
  JWT_ACCESS_SECRET: 'test-only-access-secret-0123456789abcdef',
  COOKIE_SECURE: 'false',
  SMTP_URL: 'smtp://localhost:1025',
  MAIL_FROM: 'Fixit <no-reply@fixit.test>',
  CONTACT_EMAIL: 'hello@fixit.test',
  STORAGE_DRIVER: 'local',
  STORAGE_LOCAL_DIR: './var/test-storage',
  ENABLE_JOBS: 'false',
} as const;

export const testEnv = (overrides: Record<string, string | undefined> = {}): Env =>
  loadEnv({ ...TEST_ENV_VARS, ...overrides });
```
**Test:** `apps/api/src/config/env.schema.test.ts`
```ts
import { describe, expect, it } from 'vitest';
import { testEnv } from '../../test/env';
import { EnvError } from './env.schema';

const failure = (overrides: Record<string, string | undefined>): string => {
  try {
    testEnv(overrides);
  } catch (e) {
    if (e instanceof EnvError) return e.message;
    throw e;
  }
  throw new Error('expected EnvError');
};

describe('loadEnv', () => {
  it('parses the test env with defaults and booleans', () => {
    const env = testEnv();
    expect(env.PORT).toBe(3000);
    expect(env.COOKIE_SECURE).toBe(false);
    expect(env.ENABLE_JOBS).toBe(false);
    expect(env.TRUST_PROXY).toBe(false);
    expect(env.ACCESS_TOKEN_TTL_SEC).toBe(900);
  });
  it('names a missing DATABASE_URL', () => {
    expect(failure({ DATABASE_URL: undefined })).toMatch(/- DATABASE_URL: /);
  });
  it('names a short JWT_ACCESS_SECRET', () => {
    expect(failure({ JWT_ACCESS_SECRET: 'short' })).toMatch(/- JWT_ACCESS_SECRET: /);
  });
  it('lists every S3 variable when STORAGE_DRIVER=s3', () => {
    const msg = failure({ STORAGE_DRIVER: 's3' });
    for (const k of ['S3_ENDPOINT', 'S3_BUCKET', 'S3_ACCESS_KEY_ID', 'S3_SECRET_ACCESS_KEY'])
      expect(msg).toContain(`- ${k}: required when STORAGE_DRIVER=s3`);
  });
  it('requires COOKIE_SECURE in production', () => {
    expect(failure({ NODE_ENV: 'production', COOKIE_SECURE: 'false' })).toContain(
      '- COOKIE_SECURE: must be true in production',
    );
  });
});
```
**Verify:** `pnpm --filter @fixit/api test:unit` passes 5 tests; `pnpm verify` green.
**Commit:** `git commit -m "feat(api): validated env schema (M14-T7)"`

### T8 — `.env.example` and local env files
- [ ] done
**Files:** `.env.example`; local only (gitignored, not committed): `apps/api/.env`, `apps/web/.env.local`
**Context:** ARCH §10.3 (every variable, dev values); D-15; CLAUDE.md "never commit `.env`".
**Do:**
1. Replace `.env.example` with:
```sh
# Every variable: docs/ARCHITECTURE.md §10.3. Never commit real secrets.

# ── API: copy this section to apps/api/.env ─────────────────────────────
NODE_ENV=development
PORT=3000
DATABASE_URL=postgresql://fixit:fixit@localhost:5432/fixit
APP_ORIGIN=http://localhost:5173
JWT_ACCESS_SECRET=dev-only-access-secret-change-me-0123456789
ACCESS_TOKEN_TTL_SEC=900
REFRESH_TOKEN_TTL_DAYS=30
COOKIE_SECURE=false
TRUST_PROXY=false
SMTP_URL=smtp://localhost:1025
MAIL_FROM=Fixit <no-reply@fixit.test>
CONTACT_EMAIL=hello@fixit.test
STORAGE_DRIVER=local
STORAGE_LOCAL_DIR=./var/storage
# S3_ENDPOINT= S3_BUCKET= S3_ACCESS_KEY_ID= S3_SECRET_ACCESS_KEY= S3_REGION=auto   (prod, M22)
# GOOGLE_CLIENT_ID= GOOGLE_CLIENT_SECRET=                                          (unset → Google disabled)
ENABLE_JOBS=true
# ADMIN_PASSWORD=   (only for `pnpm --filter @fixit/api admin:create`, M22)

# ── Web: copy this section to apps/web/.env.local ───────────────────────
# Phase C: each backend milestone removes its domain (docs/milestones/M00-index.md, "Mock domains over time").
VITE_MOCK_DOMAINS=all
VITE_CONTACT_EMAIL=hello@fixit.test
VITE_GOOGLE_ENABLED=false
```
2. Create `apps/api/.env` with exactly the API section's uncommented lines (copy them). If `apps/web/.env.local` does not exist, create it with the 3 web lines; if it exists, leave it unchanged.
3. Check `git status --short` shows only `.env.example` changed (the two env files are ignored).
**Verify:** `git check-ignore apps/api/.env apps/web/.env.local` prints both paths; `pnpm verify` green.
**Commit:** `git commit -m "chore: api section in .env.example (M14-T8)"`

### T9 — Prisma schema (whole model)
- [ ] done
**Files:** `apps/api/prisma/schema.prisma`, `apps/api/package.json`
**Context:** ARCH §8.1, §8.2; milestone note "schema is written in full now"; D-5, D-7.
**Do:**
1. `apps/api/prisma/schema.prisma`:
```prisma
generator client {
  provider = "prisma-client-js"
}

datasource db {
  provider = "postgresql"
  url      = env("DATABASE_URL")
}

enum AccountStatus {
  active
  suspended
}

enum PriceUnit {
  per_hour
  per_visit
  fixed
}

enum TimeSlot {
  morning
  afternoon
  evening
}

enum RequestStatus {
  pending
  accepted
  declined
  cancelled
  expired
  completed
}

enum RequestActor {
  customer
  provider
  admin
  system
}

enum VerificationStatus {
  not_submitted
  pending_review
  verified
  rejected
}

enum SubmissionStatus {
  pending_review
  approved
  rejected
}

enum SubmissionTrigger {
  provider
  business_name
  category
}

enum DocumentType {
  nic_front
  nic_back
  trade_certificate
  business_registration
}

enum ReviewVisibility {
  visible
  hidden
}

/// Contracts use kebab-case (spray-can); mapped in src/infra/prisma/enum-map.ts
enum CategoryIcon {
  wrench
  zap
  spray_can
  sprout
  paint_roller
  hammer
  drill
  washing_machine
}

enum ReverificationReason {
  business_name
  category
}

enum AuthTokenType {
  confirm_email
  reset_password
}

enum AuditAction {
  verification_approve
  verification_reject
  user_suspend
  user_reactivate
  review_hide
  review_restore
  request_cancel
  category_create
  category_update
  category_reorder
  district_create
  district_update
  town_create
  town_update
}

model User {
  id               String           @id @default(cuid())
  email            String           @unique /// stored lowercased (contracts Email)
  fullName         String
  passwordHash     String?
  googleSub        String?          @unique
  isAdmin          Boolean          @default(false)
  status           AccountStatus    @default(active)
  emailConfirmedAt DateTime?
  mobile           String? /// E.164 +947XXXXXXXX
  createdAt        DateTime         @default(now())
  updatedAt        DateTime         @updatedAt
  provider         ProviderProfile?
  refreshTokens    RefreshToken[]
  authTokens       AuthToken[]
  requests         ServiceRequest[] @relation("CustomerRequests")
  reviews          Review[]
  saved            SavedProvider[]

  @@index([status])
}

model RefreshToken {
  id           String    @id @default(cuid())
  userId       String
  familyId     String
  tokenHash    String    @unique
  expiresAt    DateTime
  revokedAt    DateTime?
  replacedById String?
  userAgent    String?
  createdAt    DateTime  @default(now())
  user         User      @relation(fields: [userId], references: [id], onDelete: Cascade)

  @@index([userId])
  @@index([familyId])
}

model AuthToken {
  id        String        @id @default(cuid())
  userId    String
  type      AuthTokenType
  tokenHash String        @unique
  expiresAt DateTime
  usedAt    DateTime?
  createdAt DateTime      @default(now())
  user      User          @relation(fields: [userId], references: [id], onDelete: Cascade)

  @@index([userId, type])
}

model ProviderProfile {
  id                   String                   @id @default(cuid())
  userId               String                   @unique
  businessName         String? /// nullable while draft
  bio                  String?
  yearsExperience      Int?
  categoryId           String?
  baseTownId           String?
  photoKey             String?
  onboardingStep       Int                      @default(1)
  onboardingComplete   Boolean                  @default(false)
  publishedAt          DateTime?
  verificationStatus   VerificationStatus       @default(not_submitted)
  verifiedAt           DateTime?
  reverificationReason ReverificationReason?
  paused               Boolean                  @default(false)
  ratingAvg            Float? /// 1 dp, visible reviews only (BR-27)
  reviewCount          Int                      @default(0)
  startingPrice        Int? /// BR-10
  startingUnit         PriceUnit?
  searchText           String                   @default("") /// BR-03
  createdAt            DateTime                 @default(now())
  updatedAt            DateTime                 @updatedAt
  user                 User                     @relation(fields: [userId], references: [id], onDelete: Cascade)
  category             Category?                @relation(fields: [categoryId], references: [id])
  baseTown             Town?                    @relation("BaseTown", fields: [baseTownId], references: [id])
  services             Service[]
  areas                ServiceArea[]
  requests             ServiceRequest[]
  reviews              Review[]
  submissions          VerificationSubmission[]
  documents            VerificationDocument[]
  savedBy              SavedProvider[]

  @@index([onboardingComplete, ratingAvg(sort: Desc), reviewCount(sort: Desc)])
  @@index([categoryId])
  @@index([startingPrice])
  @@index([verificationStatus])
  @@index([baseTownId])
  @@index([searchText(ops: raw("gin_trgm_ops"))], type: Gin, map: "provider_search_trgm")
}

model Category {
  id        String            @id /// fixture ids: plumbing, electrical, …
  name      String            @unique
  blurb     String
  icon      CategoryIcon
  order     Int
  active    Boolean           @default(true)
  providers ProviderProfile[]
}

model District {
  id    String @id
  name  String @unique
  order Int
  towns Town[]
}

model Town {
  id         String            @id
  name       String
  districtId String
  order      Int               @default(0)
  active     Boolean           @default(true)
  district   District          @relation(fields: [districtId], references: [id])
  areas      ServiceArea[]
  baseOf     ProviderProfile[] @relation("BaseTown")
  requests   ServiceRequest[]

  @@unique([districtId, name])
}

model Service {
  id         String          @id @default(cuid())
  providerId String
  name       String
  nameKey    String /// lower(trim(name)) — contracts serviceNameKey()
  price      Int
  unit       PriceUnit
  createdAt  DateTime        @default(now())
  provider   ProviderProfile @relation(fields: [providerId], references: [id], onDelete: Cascade)

  @@unique([providerId, nameKey])
}

model ServiceArea {
  providerId String
  townId     String
  isBase     Boolean         @default(false)
  provider   ProviderProfile @relation(fields: [providerId], references: [id], onDelete: Cascade)
  town       Town            @relation(fields: [townId], references: [id])

  @@id([providerId, townId])
  @@index([townId])
}

model ServiceRequest {
  id             String               @id @default(cuid())
  ref            String               @unique
  customerId     String
  providerId     String
  serviceId      String? /// informational; the snapshot is authoritative
  serviceName    String
  servicePrice   Int
  serviceUnit    PriceUnit
  preferredDate  DateTime             @db.Date /// Colombo calendar day
  slot           TimeSlot
  townId         String
  addressLine1   String
  addressLine2   String?
  description    String
  customerMobile String
  agreedPrice    Int?
  status         RequestStatus        @default(pending)
  reason         String?
  closedBy       RequestActor?
  expiresAt      DateTime
  completedAt    DateTime?
  createdAt      DateTime             @default(now())
  updatedAt      DateTime             @updatedAt
  customer       User                 @relation("CustomerRequests", fields: [customerId], references: [id])
  provider       ProviderProfile      @relation(fields: [providerId], references: [id])
  town           Town                 @relation(fields: [townId], references: [id])
  events         RequestStatusEvent[]
  review         Review?

  @@index([customerId, status])
  @@index([providerId, status, createdAt(sort: Desc)])
  @@index([status, expiresAt])
  @@index([createdAt])
}

model RequestStatusEvent {
  id          String         @id @default(cuid())
  requestId   String
  status      RequestStatus
  actor       RequestActor
  actorUserId String?
  reason      String?
  at          DateTime
  request     ServiceRequest @relation(fields: [requestId], references: [id], onDelete: Cascade)

  @@index([requestId, at])
}

model Review {
  id             String           @id @default(cuid())
  requestId      String           @unique /// BR-25
  providerId     String
  authorId       String
  rating         Int
  text           String
  visibility     ReviewVisibility @default(visible)
  hiddenReason   String?
  hiddenById     String?
  hiddenAt       DateTime?
  replyText      String?
  replyCreatedAt DateTime?
  replyUpdatedAt DateTime?
  createdAt      DateTime         @default(now())
  request        ServiceRequest   @relation(fields: [requestId], references: [id])
  provider       ProviderProfile  @relation(fields: [providerId], references: [id])
  author         User             @relation(fields: [authorId], references: [id])

  @@index([providerId, visibility, createdAt(sort: Desc)])
}

model VerificationSubmission {
  id              String                 @id @default(cuid())
  providerId      String
  attempt         Int
  trigger         SubmissionTrigger      @default(provider)
  status          SubmissionStatus       @default(pending_review)
  submittedAt     DateTime               @default(now())
  decidedAt       DateTime?
  decidedById     String?
  rejectionReason String?
  provider        ProviderProfile        @relation(fields: [providerId], references: [id], onDelete: Cascade)
  documents       VerificationDocument[]

  @@unique([providerId, attempt])
  @@index([status, submittedAt])
}

model VerificationDocument {
  id           String                  @id @default(cuid())
  providerId   String
  submissionId String? /// null = staged (uploaded, not yet submitted)
  type         DocumentType
  storageKey   String /// may be shared by copies across attempts
  fileName     String
  mimeType     String
  sizeBytes    Int
  createdAt    DateTime                @default(now())
  provider     ProviderProfile         @relation(fields: [providerId], references: [id], onDelete: Cascade)
  submission   VerificationSubmission? @relation(fields: [submissionId], references: [id])

  @@index([providerId, submissionId])
}

model SavedProvider {
  userId     String
  providerId String
  createdAt  DateTime        @default(now())
  user       User            @relation(fields: [userId], references: [id], onDelete: Cascade)
  provider   ProviderProfile @relation(fields: [providerId], references: [id], onDelete: Cascade)

  @@id([userId, providerId])
}

model AuditLog {
  id         String      @id @default(cuid())
  adminId    String
  action     AuditAction
  targetType String /// user | provider | submission | review | request | category | district | town
  targetId   String
  reason     String?
  data       Json?
  at         DateTime    @default(now())

  @@index([targetType, targetId, at])
  @@index([adminId, at])
}
```
2. `apps/api/package.json` scripts: add `"postinstall": "prisma generate"`.
3. Run `pnpm --filter @fixit/api exec prisma format`, then `pnpm --filter @fixit/api exec prisma validate`, then `pnpm --filter @fixit/api prisma:generate`.
**Verify:** `prisma validate` prints "The schema … is valid"; `pnpm verify` green.
**Commit:** `git commit -m "feat(api): full prisma schema (M14-T9)"`

### T10 — Init migration with pg_trgm and `request_ref_seq`
- [ ] done
**Files:** `apps/api/prisma/migrations/<timestamp>_init/migration.sql`, `apps/api/prisma/migrations/migration_lock.toml`, `package.json`
**Context:** ARCH §7.5, §8.1 raw SQL; D-5. Docker must be up (`pnpm db:up`).
**Do:**
1. Root `package.json` scripts: add `"db:migrate": "pnpm --filter @fixit/api exec prisma migrate dev"`.
2. `pnpm db:migrate --name init --create-only` → creates `apps/api/prisma/migrations/<timestamp>_init/migration.sql` without applying it.
3. Edit that `migration.sql`: insert as the **first** lines
```sql
-- pg_trgm before the GIN trigram index below (ARCH §8.1)
CREATE EXTENSION IF NOT EXISTS pg_trgm;

```
and append at the **end**
```sql

-- Request reference FX-#### (ARCH §7.5). The seed sets it above the highest fixture ref.
CREATE SEQUENCE "request_ref_seq" START 2062;
```
4. Apply: `pnpm db:migrate`.
5. Drift check: `pnpm db:migrate --name drift_check --create-only`. Expected output contains "Already in sync" and **no** new folder. If a `*_drift_check` folder was created, delete it and **STOP** with a blocker quoting its SQL.
**Verify:**
- `docker compose exec -T postgres psql -U fixit -d fixit -Atc "select indexname from pg_indexes where indexname='provider_search_trgm'"` prints `provider_search_trgm`.
- `docker compose exec -T postgres psql -U fixit -d fixit -Atc "select nextval('request_ref_seq')"` prints `2062`.
- `pnpm verify` green.
**Commit:** `git commit -m "feat(api): init migration with trigram index and ref sequence (M14-T10)"`

### T11 — Prisma ↔ contracts enum check
- [ ] done
**Files:** `apps/api/src/infra/prisma/enum-map.ts`, `apps/api/src/infra/prisma/enums.test.ts`
**Context:** ARCH §2.2 last line ("each Prisma enum's values equal the contracts enum's `.options`"); milestone scope bullet 2.
**Do:** `apps/api/src/infra/prisma/enum-map.ts`:
```ts
import type { $Enums } from '@prisma/client';
import type { CategoryIcon } from '@fixit/contracts';

const TO_PRISMA = {
  wrench: 'wrench',
  zap: 'zap',
  'spray-can': 'spray_can',
  sprout: 'sprout',
  'paint-roller': 'paint_roller',
  hammer: 'hammer',
  drill: 'drill',
  'washing-machine': 'washing_machine',
} as const satisfies Record<CategoryIcon, $Enums.CategoryIcon>;

const FROM_PRISMA = {
  wrench: 'wrench',
  zap: 'zap',
  spray_can: 'spray-can',
  sprout: 'sprout',
  paint_roller: 'paint-roller',
  hammer: 'hammer',
  drill: 'drill',
  washing_machine: 'washing-machine',
} as const satisfies Record<$Enums.CategoryIcon, CategoryIcon>;

export const toPrismaIcon = (icon: CategoryIcon): $Enums.CategoryIcon => TO_PRISMA[icon];
export const fromPrismaIcon = (icon: $Enums.CategoryIcon): CategoryIcon => FROM_PRISMA[icon];
```
**Test:** `apps/api/src/infra/prisma/enums.test.ts`
```ts
import { $Enums } from '@prisma/client';
import {
  AccountStatus,
  AuditAction,
  CategoryIcon,
  DocumentType,
  PriceUnit,
  RequestActor,
  RequestStatus,
  ReverificationReason,
  ReviewVisibility,
  SubmissionStatus,
  SubmissionTrigger,
  TimeSlot,
  VerificationStatus,
} from '@fixit/contracts';
import { describe, expect, it } from 'vitest';
import { fromPrismaIcon, toPrismaIcon } from './enum-map';

const SAME: [string, readonly string[], readonly string[]][] = [
  ['AccountStatus', Object.values($Enums.AccountStatus), AccountStatus.options],
  ['PriceUnit', Object.values($Enums.PriceUnit), PriceUnit.options],
  ['TimeSlot', Object.values($Enums.TimeSlot), TimeSlot.options],
  ['RequestStatus', Object.values($Enums.RequestStatus), RequestStatus.options],
  ['RequestActor', Object.values($Enums.RequestActor), RequestActor.options],
  ['VerificationStatus', Object.values($Enums.VerificationStatus), VerificationStatus.options],
  ['SubmissionStatus', Object.values($Enums.SubmissionStatus), SubmissionStatus.options],
  ['SubmissionTrigger', Object.values($Enums.SubmissionTrigger), SubmissionTrigger.options],
  ['DocumentType', Object.values($Enums.DocumentType), DocumentType.options],
  ['ReviewVisibility', Object.values($Enums.ReviewVisibility), ReviewVisibility.options],
  ['ReverificationReason', Object.values($Enums.ReverificationReason), ReverificationReason.options],
  ['AuditAction', Object.values($Enums.AuditAction), AuditAction.options],
];

describe('Prisma enums = contracts enums (ARCH §2.2)', () => {
  it.each(SAME)('%s', (_name, prismaValues, contractValues) => {
    expect(prismaValues).toEqual([...contractValues]);
  });
  it('CategoryIcon maps kebab ↔ snake both ways', () => {
    expect(CategoryIcon.options.map(toPrismaIcon)).toEqual(Object.values($Enums.CategoryIcon));
    for (const icon of CategoryIcon.options) expect(fromPrismaIcon(toPrismaIcon(icon))).toBe(icon);
  });
  it('has no Prisma enum without a check (AuthTokenType is API-only)', () => {
    expect(Object.keys($Enums).sort()).toEqual(
      [...SAME.map(([name]) => name), 'CategoryIcon', 'AuthTokenType'].sort(),
    );
  });
});
```
**Verify:** `pnpm --filter @fixit/api test:unit` passes; `pnpm verify` green.
**Commit:** `git commit -m "test(api): prisma enums match contracts enums (M14-T11)"`

### T12 — `PrismaService`, `truncateAll`, Prisma error code helper
- [ ] done
**Files:** `apps/api/src/infra/prisma/prisma.service.ts`, `prisma.module.ts`, `truncate.ts`, `errors.ts`
**Context:** ARCH §1 infra, §7.3 (P2002/P2025), §9.2 (truncate + reset `request_ref_seq`).
**Do:**
1. `prisma.service.ts`:
```ts
import { Inject, Injectable, type OnModuleDestroy } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { ENV } from '../../config/config.module';
import type { Env } from '../../config/env.schema';

/** Connects lazily on first query, so /health can report db:false instead of the app failing to boot. */
@Injectable()
export class PrismaService extends PrismaClient implements OnModuleDestroy {
  constructor(@Inject(ENV) env: Env) {
    super({ datasourceUrl: env.DATABASE_URL });
  }

  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
  }
}
```
2. `prisma.module.ts`:
```ts
import { Global, Module } from '@nestjs/common';
import { PrismaService } from './prisma.service';

@Global()
@Module({ providers: [PrismaService], exports: [PrismaService] })
export class PrismaModule {}
```
3. `truncate.ts` (no Nest imports — the seed uses it):
```ts
import type { PrismaClient } from '@prisma/client';

export const REF_SEQ_START = 2062;

/** Empties every app table and restarts request_ref_seq (ARCH §9.2). Used by the dev seed and the test harness. */
export async function truncateAll(prisma: PrismaClient): Promise<void> {
  const rows = await prisma.$queryRaw<{ tablename: string }[]>`
    SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`;
  if (rows.length > 0) {
    const list = rows.map((r) => `"public"."${r.tablename}"`).join(', ');
    await prisma.$executeRawUnsafe(`TRUNCATE TABLE ${list} RESTART IDENTITY CASCADE`); // names come from pg_tables
  }
  await prisma.$executeRawUnsafe(`ALTER SEQUENCE request_ref_seq RESTART WITH ${String(REF_SEQ_START)}`);
}
```
4. `errors.ts`:
```ts
import { Prisma } from '@prisma/client';

/** 'P2002', 'P2025', … for Prisma known request errors; null for anything else. Keeps Prisma out of common/. */
export function prismaErrorCode(e: unknown): string | null {
  return e instanceof Prisma.PrismaClientKnownRequestError ? e.code : null;
}
```
**Verify:** `pnpm --filter @fixit/api typecheck` passes; `pnpm verify` green. (Behaviour is tested by the int tests in T30/T34.)
**Commit:** `git commit -m "feat(api): prisma service and truncate helper (M14-T12)"`

### T13 — Clock (System / Fake)
- [ ] done
**Files:** `apps/api/src/infra/clock/clock.ts`, `clock.test.ts`, `clock.module.ts`
**Context:** ARCH §7.4 last bullet; CLAUDE.md "Never call `new Date()` inside API services".
**Do:**
1. `clock.ts`:
```ts
/** Injected everywhere a service needs "now". SystemClock in the app, FakeClock in tests. */
export abstract class Clock {
  abstract now(): Date;
}

export class SystemClock extends Clock {
  now(): Date {
    return new Date(); // the only place the API reads the wall clock
  }
}

export class FakeClock extends Clock {
  private t: number;
  constructor(start: Date) {
    super();
    this.t = start.getTime();
  }
  now(): Date {
    return new Date(this.t);
  }
  set(d: Date): void {
    this.t = d.getTime();
  }
  advance(ms: number): void {
    this.t += ms;
  }
}
```
2. `clock.module.ts`:
```ts
import { Global, Module } from '@nestjs/common';
import { Clock, SystemClock } from './clock';

@Global()
@Module({ providers: [{ provide: Clock, useClass: SystemClock }], exports: [Clock] })
export class ClockModule {}
```
**Test:** `clock.test.ts`
```ts
import { describe, expect, it } from 'vitest';
import { FakeClock } from './clock';

describe('FakeClock', () => {
  it('returns copies that callers cannot mutate', () => {
    const c = new FakeClock(new Date('2026-11-22T04:30:00.000Z'));
    c.now().setFullYear(2000);
    expect(c.now().toISOString()).toBe('2026-11-22T04:30:00.000Z');
  });
  it('advances and sets', () => {
    const c = new FakeClock(new Date('2026-11-22T04:30:00.000Z'));
    c.advance(60_000);
    expect(c.now().toISOString()).toBe('2026-11-22T04:31:00.000Z');
    c.set(new Date('2027-01-01T00:00:00.000Z'));
    expect(c.now().toISOString()).toBe('2027-01-01T00:00:00.000Z');
  });
});
```
**Verify:** unit tests pass; `pnpm verify` green.
**Commit:** `git commit -m "feat(api): injectable clock (M14-T13)"`

### T14 — Password hashing (argon2id)
- [ ] done
**Files:** `apps/api/src/infra/crypto/password.ts`, `password.test.ts`
**Context:** ARCH §6.1 (argon2id `m=19456, t=2, p=1`); D-8. Needed by the seed (T16); M15 login reuses it.
**Do:** `password.ts` (no Nest imports):
```ts
import { hash, verify } from '@node-rs/argon2';

// @node-rs/argon2 defaults to argon2id; the cost parameters are ARCH §6.1.
const OPTIONS = { memoryCost: 19456, timeCost: 2, parallelism: 1 };

export const hashPassword = (plain: string): Promise<string> => hash(plain, OPTIONS);
export const verifyPassword = (hashed: string, plain: string): Promise<boolean> => verify(hashed, plain);
```
**Test:** `password.test.ts`
```ts
import { describe, expect, it } from 'vitest';
import { hashPassword, verifyPassword } from './password';

describe('password', () => {
  it('hashes with argon2id and the ARCH §6.1 cost', async () => {
    const h = await hashPassword('demo1234');
    expect(h).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
    expect(await verifyPassword(h, 'demo1234')).toBe(true);
    expect(await verifyPassword(h, 'demo12345')).toBe(false);
  });
});
```
**Verify:** unit test passes; `pnpm verify` green.
**Commit:** `git commit -m "feat(api): argon2id password hashing (M14-T14)"`

### T15 — Seed guard: refuse in production
- [ ] done
**Files:** `apps/api/prisma/seed-guard.ts`, `apps/api/prisma/seed-guard.test.ts`
**Context:** ARCH §8.3 last bullet; AC8.
**Do:** `seed-guard.ts`:
```ts
export const SEED_REFUSED_MESSAGE =
  'Refusing to seed: NODE_ENV=production. The demo seed is for dev/test only; create the production admin with `pnpm --filter @fixit/api admin:create`.';

export function assertSeedAllowed(nodeEnv: string | undefined): void {
  if (nodeEnv === 'production') throw new Error(SEED_REFUSED_MESSAGE);
}
```
**Test:** `seed-guard.test.ts`
```ts
import { describe, expect, it } from 'vitest';
import { assertSeedAllowed, SEED_REFUSED_MESSAGE } from './seed-guard';

describe('assertSeedAllowed', () => {
  it('refuses production', () => {
    expect(() => {
      assertSeedAllowed('production');
    }).toThrow(SEED_REFUSED_MESSAGE);
  });
  it.each([undefined, 'development', 'test'])('allows %s', (env) => {
    expect(() => {
      assertSeedAllowed(env);
    }).not.toThrow();
  });
});
```
**Verify:** unit tests pass; `pnpm verify` green.
**Commit:** `git commit -m "feat(api): seed refuses to run in production (M14-T15)"`

### T16 — Dev seed from `@fixit/fixtures` + `db:seed` / `db:reset`
- [ ] done
**Files:** `apps/api/prisma/seed-world.ts`, `apps/api/prisma/seed.ts`, `apps/api/package.json`, `package.json`
**Context:** ARCH §7.5 (setval above the highest fixture ref), §8.3; milestone note (aggregates computed with contracts functions); D-10, D-11. Fixture shapes: `packages/fixtures/src/types.ts` (`World`, `Fx*`), `RequestRecord` in `packages/contracts/src/requests/record.ts`.
**Do:**
1. `apps/api/prisma/seed-world.ts`:
```ts
import type { PrismaClient } from '@prisma/client';
import { computeStartingPrice, providerSearchText, ratingFrom, serviceNameKey } from '@fixit/contracts';
import { buildWorld, DEMO_PASSWORD, type World } from '@fixit/fixtures';
import { hashPassword } from '../src/infra/crypto/password';
import { toPrismaIcon } from '../src/infra/prisma/enum-map';
import { REF_SEQ_START, truncateAll } from '../src/infra/prisma/truncate';

export interface SeedSummary {
  categories: number;
  districts: number;
  towns: number;
  users: number;
  providers: number;
  services: number;
  requests: number;
  reviews: number;
  nextRef: number;
}

/** @db.Date columns: the Colombo calendar day 'YYYY-MM-DD' stored as UTC midnight of that day. */
const day = (iso: string): Date => new Date(`${iso}T00:00:00.000Z`);
const at = (iso: string): Date => new Date(iso);
const atOrNull = (iso: string | null): Date | null => (iso === null ? null : new Date(iso));
const EXT: Readonly<Record<string, string>> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'application/pdf': 'pdf',
};

export async function seedCatalog(
  prisma: PrismaClient,
  world: {
    categories: readonly World['categories'][number][];
    districts: readonly World['districts'][number][];
    towns: readonly World['towns'][number][];
  }, // readonly: the fixtures' CATEGORIES/DISTRICTS/TOWNS constants are readonly arrays
): Promise<void> {
  await prisma.category.createMany({
    data: world.categories.map((c) => ({
      id: c.id,
      name: c.name,
      blurb: c.blurb,
      icon: toPrismaIcon(c.icon),
      order: c.order,
      active: c.active,
    })),
  });
  await prisma.district.createMany({
    data: world.districts.map((d) => ({ id: d.id, name: d.name, order: d.order })),
  });
  await prisma.town.createMany({
    data: world.towns.map((t) => ({
      id: t.id,
      name: t.name,
      districtId: t.districtId,
      order: t.order,
      active: t.active,
    })),
  });
}

/** Empties the database and loads buildWorld(now) (D-11). Dev/test only; the caller checks NODE_ENV. */
export async function seedWorld(prisma: PrismaClient, now: Date): Promise<SeedSummary> {
  const world = buildWorld(now);
  await truncateAll(prisma);
  await seedCatalog(prisma, world);

  const passwordHash = await hashPassword(DEMO_PASSWORD); // one hash reused: same demo password everywhere
  await prisma.user.createMany({
    data: world.users.map((u) => ({
      id: u.id,
      email: u.email,
      fullName: u.fullName,
      isAdmin: u.isAdmin,
      status: u.status,
      emailConfirmedAt: atOrNull(u.emailConfirmedAt),
      mobile: u.mobile,
      createdAt: at(u.createdAt),
      passwordHash: u.authMethods.includes('password') ? passwordHash : null,
      googleSub: u.authMethods.includes('google') ? `seed-google-${u.id}` : null,
    })),
  });

  const categoryName = new Map(world.categories.map((c) => [c.id, c.name]));
  await prisma.providerProfile.createMany({
    data: world.providers.map((p) => {
      const services = world.services.filter((s) => s.providerId === p.id);
      const rating = ratingFrom(
        world.reviews.filter((r) => r.providerId === p.id && r.visibility === 'visible').map((r) => r.rating),
      );
      const start = computeStartingPrice(services);
      return {
        id: p.id,
        userId: p.userId,
        businessName: p.businessName,
        bio: p.bio,
        yearsExperience: p.yearsExperience,
        categoryId: p.categoryId,
        baseTownId: p.baseTownId,
        photoKey: p.photoKey,
        onboardingStep: p.onboardingStep,
        onboardingComplete: p.onboardingComplete,
        publishedAt: atOrNull(p.publishedAt),
        verificationStatus: p.verificationStatus,
        verifiedAt: atOrNull(p.verifiedAt),
        reverificationReason: p.reverificationReason,
        paused: p.paused,
        ratingAvg: rating.rating,
        reviewCount: rating.count,
        startingPrice: start?.amount ?? null,
        startingUnit: start?.unit ?? null,
        searchText: providerSearchText({
          businessName: p.businessName,
          categoryName: p.categoryId === null ? null : (categoryName.get(p.categoryId) ?? null),
          serviceNames: services.map((s) => s.name),
        }),
        createdAt: at(p.createdAt),
      };
    }),
  });

  await prisma.service.createMany({
    data: world.services.map((s) => ({
      id: s.id,
      providerId: s.providerId,
      name: s.name,
      nameKey: serviceNameKey(s.name),
      price: s.price,
      unit: s.unit,
    })),
  });
  await prisma.serviceArea.createMany({
    data: world.areas.map((a) => ({ providerId: a.providerId, townId: a.townId, isBase: a.isBase })),
  });

  await prisma.serviceRequest.createMany({
    data: world.requests.map((r) => ({
      id: r.id,
      ref: r.ref,
      customerId: r.customerId,
      providerId: r.providerId,
      serviceId: r.serviceId,
      serviceName: r.service.name,
      servicePrice: r.service.price,
      serviceUnit: r.service.unit,
      preferredDate: day(r.preferredDate),
      slot: r.slot,
      townId: r.townId,
      addressLine1: r.addressLine1,
      addressLine2: r.addressLine2,
      description: r.description,
      customerMobile: r.customerMobile,
      agreedPrice: r.agreedPrice,
      status: r.status,
      reason: r.reason,
      closedBy: r.closedBy,
      expiresAt: at(r.expiresAt),
      completedAt: atOrNull(r.completedAt),
      createdAt: at(r.createdAt),
      updatedAt: at(r.updatedAt),
    })),
  });
  await prisma.requestStatusEvent.createMany({
    data: world.requests.flatMap((r) =>
      r.events.map((e) => ({
        requestId: r.id,
        status: e.status,
        actor: e.actor,
        actorUserId: e.actorUserId,
        reason: e.reason,
        at: at(e.at),
      })),
    ),
  });

  const hideAudit = new Map(
    world.audit.filter((a) => a.action === 'review_hide').map((a) => [a.targetId, a] as const),
  );
  await prisma.review.createMany({
    data: world.reviews.map((v) => {
      const hide = v.visibility === 'hidden' ? hideAudit.get(v.id) : undefined;
      return {
        id: v.id,
        requestId: v.requestId,
        providerId: v.providerId,
        authorId: v.authorId,
        rating: v.rating,
        text: v.text,
        visibility: v.visibility,
        hiddenReason: hide?.reason ?? null,
        hiddenById: hide?.adminId ?? null,
        hiddenAt: hide === undefined ? null : at(hide.at),
        replyText: v.replyText,
        replyCreatedAt: atOrNull(v.replyCreatedAt),
        replyUpdatedAt: atOrNull(v.replyUpdatedAt),
        createdAt: at(v.createdAt),
      };
    }),
  });

  await prisma.verificationSubmission.createMany({
    data: world.submissions.map((s) => ({
      id: s.id,
      providerId: s.providerId,
      attempt: s.attempt,
      trigger: s.trigger,
      status: s.status,
      submittedAt: at(s.submittedAt),
      decidedAt: atOrNull(s.decidedAt),
      decidedById: s.decidedById,
      rejectionReason: s.rejectionReason,
    })),
  });
  await prisma.verificationDocument.createMany({
    data: world.documents.map((d) => ({
      id: d.id,
      providerId: d.providerId,
      submissionId: d.submissionId,
      type: d.type,
      storageKey: `documents/${d.providerId}/${d.id}.${EXT[d.mimeType] ?? 'bin'}`,
      fileName: d.fileName,
      mimeType: d.mimeType,
      sizeBytes: d.sizeBytes,
      createdAt: at(d.createdAt),
    })),
  });
  await prisma.auditLog.createMany({
    data: world.audit.map((a) => ({
      id: a.id,
      adminId: a.adminId,
      action: a.action,
      targetType: a.targetType,
      targetId: a.targetId,
      reason: a.reason,
      at: at(a.at),
    })),
  });

  const maxRef = Math.max(...world.requests.map((r) => Number(r.ref.slice(3))));
  const nextRef = Math.max(maxRef + 1, REF_SEQ_START);
  await prisma.$queryRaw`SELECT setval('request_ref_seq', ${nextRef}::bigint, false)`;

  return {
    categories: world.categories.length,
    districts: world.districts.length,
    towns: world.towns.length,
    users: world.users.length,
    providers: world.providers.length,
    services: world.services.length,
    requests: world.requests.length,
    reviews: world.reviews.length,
    nextRef,
  };
}
```
2. `apps/api/prisma/seed.ts`:
```ts
import { PrismaClient } from '@prisma/client';
import { assertSeedAllowed } from './seed-guard';
import { seedWorld } from './seed-world';

async function main(): Promise<void> {
  assertSeedAllowed(process.env.NODE_ENV);
  const prisma = new PrismaClient();
  try {
    const summary = await seedWorld(prisma, new Date());
    console.log(`Seeded ${JSON.stringify(summary)}`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
```
3. `apps/api/package.json`: add top-level `"prisma": { "seed": "tsx prisma/seed.ts" }`. (tsx runs as CommonJS here, so `@fixit/fixtures`/`@fixit/contracts` load from `dist/`; that is why the root scripts run `build:packages` first.)
4. Root `package.json` scripts: add
```json
"db:seed": "pnpm build:packages && pnpm --filter @fixit/api exec prisma db seed",
"db:reset": "pnpm build:packages && pnpm --filter @fixit/api exec prisma migrate reset --force",
```
**Verify:**
- `pnpm db:seed` prints `Seeded {"categories":8,"districts":3,"towns":18,…,"providers":14,…,"nextRef":2062}` (other counts as the fixtures give).
- `docker compose exec -T postgres psql -U fixit -d fixit -Atc "select count(*) from \"ProviderProfile\" where \"onboardingComplete\""` prints `13`.
- `NODE_ENV=production pnpm db:seed` exits non-zero and prints the `Refusing to seed: NODE_ENV=production…` message.
- `pnpm verify` green.
**Commit:** `git commit -m "feat(api): dev seed from fixtures (M14-T16)"`

### T17 — `AppError` and the error envelope
- [ ] done
**Files:** `apps/api/src/common/errors/app-error.ts`, `app-error.test.ts`
**Context:** ARCH §2.4 (`ErrorEnvelope`, `ErrorCode`, `RuleCode`), §7.3 factories.
**Do:** `app-error.ts`:
```ts
import { ErrorEnvelope, type ErrorCode, type RuleCode, type TransitionReason } from '@fixit/contracts';

type Envelope = ErrorEnvelope['error'];
export type AppErrorDetails = NonNullable<Envelope['details']>;
export interface AppErrorExtra {
  fieldErrors?: Record<string, string[]>;
  details?: AppErrorDetails;
}

/** Every expected failure. The filter turns it into the contract ErrorEnvelope. */
export class AppError extends Error {
  override readonly name = 'AppError';
  constructor(
    readonly status: number,
    readonly code: ErrorCode,
    message: string,
    readonly extra: AppErrorExtra = {},
  ) {
    super(message);
  }

  static validation(fieldErrors: Record<string, string[]>): AppError {
    return new AppError(400, 'VALIDATION_FAILED', 'Validation failed', { fieldErrors });
  }
  static unauthenticated(): AppError {
    return new AppError(401, 'UNAUTHENTICATED', 'Authentication required');
  }
  static suspended(): AppError {
    return new AppError(401, 'ACCOUNT_SUSPENDED', 'Account suspended');
  }
  static forbidden(): AppError {
    return new AppError(403, 'FORBIDDEN', 'Forbidden');
  }
  static notFound(what = 'Resource'): AppError {
    return new AppError(404, 'NOT_FOUND', `${what} not found`);
  }
  static rule(rule: RuleCode, details: Omit<AppErrorDetails, 'rule'> = {}): AppError {
    return new AppError(422, 'RULE_VIOLATION', `Rule violated: ${rule}`, { details: { ...details, rule } });
  }
  static transition(reason: TransitionReason, status: string): AppError {
    return new AppError(409, 'INVALID_TRANSITION', `Transition refused: ${reason}`, { details: { reason, status } });
  }
  static conflict(rule: RuleCode, details: Omit<AppErrorDetails, 'rule'> = {}): AppError {
    return new AppError(409, 'CONFLICT', `Conflict: ${rule}`, { details: { ...details, rule } });
  }
}

export function buildEnvelope(
  code: ErrorCode,
  message: string,
  requestId: string,
  extra: AppErrorExtra = {},
): ErrorEnvelope {
  return ErrorEnvelope.parse({ error: { code, message, requestId, ...extra } });
}
```
**Test:** `app-error.test.ts`
```ts
import { describe, expect, it } from 'vitest';
import { AppError, buildEnvelope } from './app-error';

describe('AppError', () => {
  it.each([
    [AppError.validation({ email: ['x'] }), 400, 'VALIDATION_FAILED'],
    [AppError.unauthenticated(), 401, 'UNAUTHENTICATED'],
    [AppError.suspended(), 401, 'ACCOUNT_SUSPENDED'],
    [AppError.forbidden(), 403, 'FORBIDDEN'],
    [AppError.notFound('Request'), 404, 'NOT_FOUND'],
    [AppError.rule('open_with_provider', { ref: 'FX-2061' }), 422, 'RULE_VIOLATION'],
    [AppError.transition('final_status', 'declined'), 409, 'INVALID_TRANSITION'],
    [AppError.conflict('email_taken'), 409, 'CONFLICT'],
  ])('%# → %i %s', (err, status, code) => {
    expect([err.status, err.code]).toEqual([status, code]);
  });
  it('rule() puts the rule and extra details on the envelope', () => {
    const e = AppError.rule('open_with_provider', { ref: 'FX-2061' });
    expect(buildEnvelope(e.code, e.message, 'req-1', e.extra)).toEqual({
      error: {
        code: 'RULE_VIOLATION',
        message: 'Rule violated: open_with_provider',
        requestId: 'req-1',
        details: { ref: 'FX-2061', rule: 'open_with_provider' },
      },
    });
  });
  it('transition() carries reason and current status', () => {
    expect(AppError.transition('expired', 'pending').extra.details).toEqual({ reason: 'expired', status: 'pending' });
  });
});
```
**Verify:** unit tests pass; `pnpm verify` green.
**Commit:** `git commit -m "feat(api): AppError and error envelope (M14-T17)"`

### T18 — `respond()`, `ZodValidationPipe`, `@ZBody/@ZQuery/@ZParams`
- [ ] done
**Files:** `apps/api/src/common/http/respond.ts`, `apps/api/src/common/pipes/zod-validation.pipe.ts`, `apps/api/src/common/pipes/zod-validation.pipe.test.ts`, `apps/api/src/common/decorators/zod.ts`
**Context:** ARCH §7.2; D-13 (`toFieldErrors` from contracts).
**Do:**
1. `respond.ts`:
```ts
import type { z } from 'zod';

/** Parses every response with its contract schema. Unknown keys are stripped, so a mapper can't leak fields; a mismatch throws ZodError → 500 (ARCH §7.3). */
export const respond = <S extends z.ZodType>(schema: S, data: z.input<S>): z.output<S> => schema.parse(data);
```
2. `zod-validation.pipe.ts`:
```ts
import type { PipeTransform } from '@nestjs/common';
import { toFieldErrors } from '@fixit/contracts';
import type { z } from 'zod';
import { AppError } from '../errors/app-error';

/** Created by @ZBody/@ZQuery/@ZParams, not by DI. Failure → 400 VALIDATION_FAILED with the SPEC messages. */
export class ZodValidationPipe<T extends z.ZodType> implements PipeTransform<unknown, z.output<T>> {
  constructor(private readonly schema: T) {}
  transform(value: unknown): z.output<T> {
    const r = this.schema.safeParse(value);
    if (!r.success) throw AppError.validation(toFieldErrors(r.error));
    return r.data;
  }
}
```
3. `decorators/zod.ts`:
```ts
import { Body, Param, Query } from '@nestjs/common';
import type { z } from 'zod';
import { ZodValidationPipe } from '../pipes/zod-validation.pipe';

export const ZBody = (schema: z.ZodType): ParameterDecorator => Body(new ZodValidationPipe(schema));
export const ZQuery = (schema: z.ZodType): ParameterDecorator => Query(new ZodValidationPipe(schema));
export const ZParams = (schema: z.ZodType): ParameterDecorator => Param(new ZodValidationPipe(schema));
```
**Test:** `zod-validation.pipe.test.ts`
```ts
import { Email } from '@fixit/contracts';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { AppError } from '../errors/app-error';
import { respond } from '../http/respond';
import { ZodValidationPipe } from './zod-validation.pipe';

const Body = z.object({ email: Email, services: z.array(z.object({ name: z.string().min(2, 'Too short.') })) });

describe('ZodValidationPipe', () => {
  it('returns the parsed output', () => {
    expect(new ZodValidationPipe(Body).transform({ email: ' A@B.LK ', services: [] })).toEqual({
      email: 'a@b.lk',
      services: [],
    });
  });
  it('throws 400 VALIDATION_FAILED with SPEC messages keyed by path', () => {
    let caught: unknown;
    try {
      new ZodValidationPipe(Body).transform({ email: 'nope', services: [{ name: 'x' }] });
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeInstanceOf(AppError);
    if (!(caught instanceof AppError)) return;
    expect([caught.status, caught.code]).toEqual([400, 'VALIDATION_FAILED']);
    expect(caught.extra.fieldErrors).toEqual({
      email: ['Enter a valid email address, like name@example.com.'],
      'services.0.name': ['Too short.'],
    });
  });
});

describe('respond', () => {
  const Out = z.object({ id: z.string() });
  it('strips unknown keys', () => {
    expect(respond(Out, { id: 'a', secret: 'x' } as z.input<typeof Out>)).toEqual({ id: 'a' });
  });
  it('throws ZodError on a contract mismatch', () => {
    expect(() => respond(Out, { id: 1 } as unknown as z.input<typeof Out>)).toThrow(z.ZodError);
  });
});
```
**Verify:** unit tests pass; `pnpm verify` green.
**Commit:** `git commit -m "feat(api): zod pipes and respond() (M14-T18)"`

### T19 — `x-request-id` middleware and `AppRequest`
- [ ] done
**Files:** `apps/api/src/common/auth/auth-user.ts`, `apps/api/src/common/http/app-request.ts`, `apps/api/src/common/http/request-id.middleware.ts`, `request-id.middleware.test.ts`
**Context:** ARCH §6.3 (`AuthUser`), §7.3 last paragraph ("reused from the proxy header if present").
**Do:**
1. `common/auth/auth-user.ts`:
```ts
import type { Role } from '@fixit/contracts';

/** Set on the request by JwtAuthGuard (ARCH §6.3). providerId is set for drafts too. */
export interface AuthUser {
  id: string;
  roles: Role[];
  providerId: string | null;
  emailConfirmed: boolean;
}
```
2. `common/http/app-request.ts`:
```ts
import type { Request } from 'express';
import type { AuthUser } from '../auth/auth-user';

export interface AppRequest extends Request {
  requestId?: string;
  user?: AuthUser;
}
```
3. `request-id.middleware.ts`:
```ts
import { randomUUID } from 'node:crypto';
import type { NextFunction, Response } from 'express';
import type { AppRequest } from './app-request';

const VALID_ID = /^[A-Za-z0-9._:-]{1,128}$/;

/** Reuses a sane incoming x-request-id (from the proxy), else a UUID; echoes it on every response. */
export function requestIdMiddleware(req: AppRequest, res: Response, next: NextFunction): void {
  const incoming = req.headers['x-request-id'];
  const id = typeof incoming === 'string' && VALID_ID.test(incoming) ? incoming : randomUUID();
  req.requestId = id;
  res.setHeader('x-request-id', id);
  next();
}
```
**Test:** `request-id.middleware.test.ts`
```ts
import type { NextFunction, Response } from 'express';
import { describe, expect, it, vi } from 'vitest';
import type { AppRequest } from './app-request';
import { requestIdMiddleware } from './request-id.middleware';

function run(header: string | undefined): { req: AppRequest; setHeader: ReturnType<typeof vi.fn> } {
  const req = { headers: header === undefined ? {} : { 'x-request-id': header } } as AppRequest;
  const setHeader = vi.fn();
  const next = vi.fn() as unknown as NextFunction;
  requestIdMiddleware(req, { setHeader } as unknown as Response, next);
  expect(next).toHaveBeenCalledOnce();
  return { req, setHeader };
}

describe('requestIdMiddleware', () => {
  it('generates a UUID when none is sent', () => {
    const { req, setHeader } = run(undefined);
    expect(req.requestId).toMatch(/^[0-9a-f-]{36}$/);
    expect(setHeader).toHaveBeenCalledWith('x-request-id', req.requestId);
  });
  it('reuses a valid incoming id', () => {
    expect(run('proxy-abc.123').req.requestId).toBe('proxy-abc.123');
  });
  it('replaces an invalid incoming id', () => {
    expect(run('bad id <script>').req.requestId).toMatch(/^[0-9a-f-]{36}$/);
  });
});
```
**Verify:** unit tests pass; `pnpm verify` green.
**Commit:** `git commit -m "feat(api): request id middleware (M14-T19)"`

### T20 — Exception mapping and `AllExceptionsFilter`
- [ ] done
**Files:** `apps/api/src/common/filters/map-exception.ts`, `map-exception.test.ts`, `all-exceptions.filter.ts`
**Context:** ARCH §7.3 mapping list; AC6.
**Do:**
1. `map-exception.ts`:
```ts
import { HttpException } from '@nestjs/common';
import { TransitionError, type ErrorCode } from '@fixit/contracts';
import { ZodError } from 'zod';
import { prismaErrorCode } from '../../infra/prisma/errors';
import { AppError, type AppErrorExtra } from '../errors/app-error';

export type LogLevel = 'none' | 'error' | 'contract';
export interface MappedError {
  status: number;
  code: ErrorCode;
  message: string;
  extra: AppErrorExtra;
  log: LogLevel;
}

const CODE_BY_STATUS: Readonly<Partial<Record<number, ErrorCode>>> = {
  400: 'VALIDATION_FAILED',
  401: 'UNAUTHENTICATED',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  409: 'CONFLICT',
  413: 'PAYLOAD_TOO_LARGE',
  415: 'UNSUPPORTED_MEDIA',
  422: 'RULE_VIOLATION',
  429: 'RATE_LIMITED',
};

const plain = (status: number, code: ErrorCode, message: string, log: LogLevel = 'none'): MappedError => ({
  status,
  code,
  message,
  extra: {},
  log,
});

// A ZodError from contracts' zod copy may not be `instanceof` this one; the name check covers it.
const isZodError = (e: unknown): boolean => e instanceof ZodError || (e instanceof Error && e.name === 'ZodError');

/** ARCH §7.3. Pure, so every branch is unit-tested. */
export function mapException(e: unknown): MappedError {
  if (e instanceof AppError)
    return { status: e.status, code: e.code, message: e.message, extra: e.extra, log: e.status >= 500 ? 'error' : 'none' };
  if (e instanceof TransitionError) {
    if (e.reason === 'not_owner') return plain(404, 'NOT_FOUND', 'Not found');
    if (e.reason === 'not_allowed_for_actor') return plain(403, 'FORBIDDEN', 'Forbidden');
    return { ...plain(409, 'INVALID_TRANSITION', e.message), extra: { details: { reason: e.reason } } };
  }
  if (isZodError(e)) return plain(500, 'INTERNAL', 'Internal error', 'contract'); // only respond() lets one escape
  const prisma = prismaErrorCode(e);
  if (prisma === 'P2002') return plain(409, 'CONFLICT', 'Unique constraint failed');
  if (prisma === 'P2025') return plain(404, 'NOT_FOUND', 'Not found');
  if (e instanceof HttpException) {
    const status = e.getStatus();
    if (status < 500) return plain(status, CODE_BY_STATUS[status] ?? 'VALIDATION_FAILED', e.message);
  }
  return plain(500, 'INTERNAL', 'Internal error', 'error');
}
```
2. `all-exceptions.filter.ts`:
```ts
import { Catch, Logger, type ArgumentsHost, type ExceptionFilter } from '@nestjs/common';
import type { Response } from 'express';
import { buildEnvelope } from '../errors/app-error';
import type { AppRequest } from '../http/app-request';
import { mapException } from './map-exception';

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger('AllExceptionsFilter');

  catch(exception: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const req = http.getRequest<AppRequest>();
    const res = http.getResponse<Response>();
    const requestId = req.requestId ?? 'unknown';
    const m = mapException(exception);
    const where = `[${requestId}] ${req.method} ${req.originalUrl}`;
    const err = exception instanceof Error ? exception : new Error(String(exception));
    if (m.log === 'contract')
      this.logger.error(
        `CONTRACT VIOLATION in respond(): the response does not match its contract schema. ${where}\n${err.message}`,
        err.stack,
      );
    else if (m.log === 'error') this.logger.error(`${where} → ${String(m.status)} ${err.message}`, err.stack);
    res.status(m.status).json(buildEnvelope(m.code, m.message, requestId, m.extra));
  }
}
```
**Test:** `map-exception.test.ts`
```ts
import { BadRequestException, NotFoundException, PayloadTooLargeException } from '@nestjs/common';
import { ThrottlerException } from '@nestjs/throttler';
import { Prisma } from '@prisma/client';
import { TransitionError } from '@fixit/contracts';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { AppError } from '../errors/app-error';
import { mapException } from './map-exception';

const prismaError = (code: string) => new Prisma.PrismaClientKnownRequestError('x', { code, clientVersion: 'test' });
const zodError = (() => {
  const r = z.string().safeParse(1);
  if (r.success) throw new Error('unreachable');
  return r.error;
})();
const summary = (e: unknown) => {
  const m = mapException(e);
  return [m.status, m.code, m.log];
};

describe('mapException (ARCH §7.3)', () => {
  it('AppError passes through with its extras', () => {
    const m = mapException(AppError.rule('own_listing'));
    expect([m.status, m.code, m.extra.details?.rule]).toEqual([422, 'RULE_VIOLATION', 'own_listing']);
  });
  it.each([
    ['not_owner', 404, 'NOT_FOUND'],
    ['not_allowed_for_actor', 403, 'FORBIDDEN'],
    ['final_status', 409, 'INVALID_TRANSITION'],
    ['past_cancel_deadline', 409, 'INVALID_TRANSITION'],
  ] as const)('TransitionError %s → %i', (reason, status, code) => {
    expect(summary(new TransitionError(reason))).toEqual([status, code, 'none']);
  });
  it('INVALID_TRANSITION carries details.reason', () => {
    expect(mapException(new TransitionError('expired')).extra).toEqual({ details: { reason: 'expired' } });
  });
  it('ZodError → 500 INTERNAL, logged as a contract violation', () => {
    expect(summary(zodError)).toEqual([500, 'INTERNAL', 'contract']);
  });
  it('Prisma P2002 → 409 CONFLICT, P2025 → 404, others → 500', () => {
    expect(summary(prismaError('P2002'))).toEqual([409, 'CONFLICT', 'none']);
    expect(summary(prismaError('P2025'))).toEqual([404, 'NOT_FOUND', 'none']);
    expect(summary(prismaError('P1001'))).toEqual([500, 'INTERNAL', 'error']);
  });
  it('HttpExceptions keep their status', () => {
    expect(summary(new NotFoundException())).toEqual([404, 'NOT_FOUND', 'none']);
    expect(summary(new ThrottlerException())).toEqual([429, 'RATE_LIMITED', 'none']);
    expect(summary(new PayloadTooLargeException())).toEqual([413, 'PAYLOAD_TOO_LARGE', 'none']);
    expect(summary(new BadRequestException())).toEqual([400, 'VALIDATION_FAILED', 'none']);
  });
  it('anything else → 500 INTERNAL, logged', () => {
    expect(summary(new Error('boom'))).toEqual([500, 'INTERNAL', 'error']);
    expect(summary('a string')).toEqual([500, 'INTERNAL', 'error']);
  });
});
```
**Verify:** unit tests pass; `pnpm verify` green.
**Commit:** `git commit -m "feat(api): exception mapping and global filter (M14-T20)"`

### T21 — Filter over HTTP: unknown route, forced `ZodError`, request id
- [ ] done
**Files:** `apps/api/src/common/filters/all-exceptions.http.test.ts`
**Context:** AC6 (unknown route → 404 `NOT_FOUND` with `requestId`; forced `ZodError` from `respond()` → 500 `INTERNAL` + loud log). A throwaway controller, no route audit, no DB.
**Do / Test:** `all-exceptions.http.test.ts`
```ts
import type { Server } from 'node:http';
import { Controller, Get, Logger, type INestApplication } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { ErrorEnvelope } from '@fixit/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { AppError } from '../errors/app-error';
import { respond } from '../http/respond';
import { requestIdMiddleware } from '../http/request-id.middleware';
import { AllExceptionsFilter } from './all-exceptions.filter';

const Out = z.object({ name: z.string() });

@Controller('boom')
class BoomController {
  @Get('contract')
  contract(): z.output<typeof Out> {
    return respond(Out, { name: 42 } as unknown as z.input<typeof Out>); // forced contract bug
  }
  @Get('rule')
  rule(): never {
    throw AppError.rule('open_limit_reached');
  }
}

let app: INestApplication;
let server: Server;
const logError = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);

beforeAll(async () => {
  const moduleRef = await Test.createTestingModule({
    controllers: [BoomController],
    providers: [{ provide: APP_FILTER, useClass: AllExceptionsFilter }],
  }).compile();
  app = moduleRef.createNestApplication({ logger: false });
  app.setGlobalPrefix('api');
  app.use(requestIdMiddleware);
  await app.init();
  server = app.getHttpServer() as Server;
});
afterAll(async () => {
  await app.close();
});

describe('AllExceptionsFilter over HTTP', () => {
  it('unknown route → 404 NOT_FOUND envelope with the response request id', async () => {
    const res = await request(server).get('/api/nope');
    expect(res.status).toBe(404);
    const body = ErrorEnvelope.parse(res.body);
    expect(body.error.code).toBe('NOT_FOUND');
    expect(body.error.requestId).toBe(res.headers['x-request-id']);
  });
  it('a ZodError from respond() → 500 INTERNAL and a CONTRACT VIOLATION log line', async () => {
    logError.mockClear();
    const res = await request(server).get('/api/boom/contract').set('x-request-id', 'trace-1');
    expect(res.status).toBe(500);
    expect(ErrorEnvelope.parse(res.body).error).toMatchObject({ code: 'INTERNAL', requestId: 'trace-1' });
    expect(logError).toHaveBeenCalledWith(expect.stringContaining('CONTRACT VIOLATION'), expect.any(String));
  });
  it('AppError.rule → 422 with details.rule', async () => {
    const res = await request(server).get('/api/boom/rule');
    expect(res.status).toBe(422);
    expect(ErrorEnvelope.parse(res.body).error.details?.rule).toBe('open_limit_reached');
  });
});
```
**Verify:** `pnpm --filter @fixit/api test:unit` passes; `pnpm verify` green.
**Commit:** `git commit -m "test(api): error envelope over HTTP (M14-T21)"`

### T22 — Decorators `@Public`, `@Roles`, `@CurrentUser`
- [ ] done
**Files:** `apps/api/src/common/decorators/public.ts`, `roles.ts`, `current-user.ts`
**Context:** ARCH §6.3; `Access` from `@fixit/contracts` (`'public' | 'user' | 'provider' | 'admin'`).
**Do:**
1. `public.ts`:
```ts
import { SetMetadata, type CustomDecorator } from '@nestjs/common';

export const IS_PUBLIC_KEY = 'fixit:isPublic';
/** Opts a route out of JwtAuthGuard and RolesGuard. Must match ENDPOINTS access ['public'] (route audit). */
export const Public = (): CustomDecorator<string> => SetMetadata(IS_PUBLIC_KEY, true);
```
2. `roles.ts`:
```ts
import { SetMetadata, type CustomDecorator } from '@nestjs/common';
import type { Access } from '@fixit/contracts';

export type RoleAccess = Exclude<Access, 'public'>;
export const ROLES_KEY = 'fixit:roles';
/** user = signed-in non-admin · provider = has a published listing · admin. Must equal the ENDPOINTS entry's access. */
export const Roles = (...access: [RoleAccess, ...RoleAccess[]]): CustomDecorator<string> =>
  SetMetadata(ROLES_KEY, access);
```
3. `current-user.ts`:
```ts
import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import type { AuthUser } from '../auth/auth-user';
import { AppError } from '../errors/app-error';
import type { AppRequest } from '../http/app-request';

/** The signed-in user from JwtAuthGuard. Services use its ids for "my" resources, never ids from the client. */
export const CurrentUser = createParamDecorator((_data: unknown, ctx: ExecutionContext): AuthUser => {
  const user = ctx.switchToHttp().getRequest<AppRequest>().user;
  if (!user) throw AppError.unauthenticated();
  return user;
});
```
**Verify:** `pnpm --filter @fixit/api typecheck` passes; `pnpm verify` green (behaviour tested in T23/T24).
**Commit:** `git commit -m "feat(api): public, roles and current-user decorators (M14-T22)"`

### T23 — `JwtAuthGuard`
- [ ] done
**Files:** `apps/api/src/common/guards/jwt-auth.guard.ts`, `apps/api/src/common/guards/guards.test.ts`, `apps/api/test/tokens.ts`
**Context:** ARCH §6.2 (HS256, claims), §6.3 (PK lookup per request; missing → 401; suspended → 401 `ACCOUNT_SUSPENDED`), D5, D-8.
**Do:**
1. `jwt-auth.guard.ts`:
```ts
import { Inject, Injectable, type CanActivate, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { AccessTokenClaims, deriveRoles } from '@fixit/contracts';
import { ENV } from '../../config/config.module';
import type { Env } from '../../config/env.schema';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { IS_PUBLIC_KEY } from '../decorators/public';
import { AppError } from '../errors/app-error';
import type { AppRequest } from '../http/app-request';

/** ARCH §6.3: verifies the Bearer JWT, then loads the user (roles derived fresh, suspension immediate). */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  private readonly jwt: JwtService;

  constructor(
    private readonly reflector: Reflector,
    private readonly prisma: PrismaService,
    @Inject(ENV) env: Env,
  ) {
    this.jwt = new JwtService({ secret: env.JWT_ACCESS_SECRET, verifyOptions: { algorithms: ['HS256'] } });
  }

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean | undefined>(IS_PUBLIC_KEY, [
      ctx.getHandler(),
      ctx.getClass(),
    ]);
    if (isPublic === true) return true;

    const req = ctx.switchToHttp().getRequest<AppRequest>();
    const header = req.headers.authorization;
    if (header === undefined || !header.startsWith('Bearer ')) throw AppError.unauthenticated();

    let sub: string;
    try {
      const payload: unknown = await this.jwt.verifyAsync(header.slice('Bearer '.length));
      sub = AccessTokenClaims.parse(payload).sub;
    } catch {
      throw AppError.unauthenticated();
    }

    const user = await this.prisma.user.findUnique({
      where: { id: sub },
      select: {
        id: true,
        status: true,
        isAdmin: true,
        emailConfirmedAt: true,
        provider: { select: { id: true, onboardingComplete: true } },
      },
    });
    if (!user) throw AppError.unauthenticated();
    if (user.status === 'suspended') throw AppError.suspended();

    req.user = {
      id: user.id,
      roles: deriveRoles({ isAdmin: user.isAdmin, providerPublished: user.provider?.onboardingComplete ?? false }),
      providerId: user.provider?.id ?? null,
      emailConfirmed: user.emailConfirmedAt !== null,
    };
    return true;
  }
}
```
2. `apps/api/test/tokens.ts`:
```ts
import { JwtService } from '@nestjs/jwt';
import type { Role } from '@fixit/contracts';
import { TEST_ENV_VARS } from './env';

const jwt = new JwtService({ secret: TEST_ENV_VARS.JWT_ACCESS_SECRET, signOptions: { algorithm: 'HS256' } });

/** Test-only access token, signed like M15's TokensService will (ARCH §6.2). */
export const signAccessToken = (sub: string, roles: Role[]): string => jwt.sign({ sub, roles }, { expiresIn: 900 });
export const signExpiredToken = (sub: string, roles: Role[]): string =>
  jwt.sign({ sub, roles, exp: Math.floor(Date.now() / 1000) - 60 });
export const signWithWrongSecret = (sub: string, roles: Role[]): string =>
  new JwtService({ secret: 'x'.repeat(40) }).sign({ sub, roles }, { expiresIn: 900 });
export const bearer = (token: string): { Authorization: string } => ({ Authorization: `Bearer ${token}` });
```
**Test:** `guards.test.ts`
```ts
import type { Server } from 'node:http';
import { Controller, Get, type INestApplication, type Type } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';
import { testEnv } from '../../../test/env';
import { bearer, signAccessToken, signExpiredToken, signWithWrongSecret } from '../../../test/tokens';
import { ENV } from '../../config/config.module';
import { PrismaService } from '../../infra/prisma/prisma.service';
import type { AuthUser } from '../auth/auth-user';
import { CurrentUser } from '../decorators/current-user';
import { Public } from '../decorators/public';
import { Roles } from '../decorators/roles';
import { AllExceptionsFilter } from '../filters/all-exceptions.filter';
import { JwtAuthGuard } from './jwt-auth.guard';

interface FakeUser {
  id: string;
  status: 'active' | 'suspended';
  isAdmin: boolean;
  emailConfirmedAt: Date | null;
  provider: { id: string; onboardingComplete: boolean } | null;
}
const base = { status: 'active', isAdmin: false, emailConfirmedAt: new Date('2026-01-01T00:00:00Z'), provider: null } as const;
const USERS: Record<string, FakeUser> = {
  'u-cust': { ...base, id: 'u-cust' },
  'u-unconfirmed': { ...base, id: 'u-unconfirmed', emailConfirmedAt: null },
  'u-draft': { ...base, id: 'u-draft', provider: { id: 'p-draft', onboardingComplete: false } },
  'u-prov': { ...base, id: 'u-prov', provider: { id: 'p-prov', onboardingComplete: true } },
  'u-admin': { ...base, id: 'u-admin', isAdmin: true },
  'u-susp': { ...base, id: 'u-susp', status: 'suspended' },
};
const fakePrisma = {
  user: { findUnique: (args: { where: { id: string } }) => Promise.resolve(USERS[args.where.id] ?? null) },
};

@Controller('probe')
class ProbeController {
  @Public()
  @Get('open')
  open(): { ok: true } {
    return { ok: true };
  }
  @Roles('user')
  @Get('user')
  user(): { ok: true } {
    return { ok: true };
  }
  @Roles('provider')
  @Get('provider')
  provider(): { ok: true } {
    return { ok: true };
  }
  @Roles('admin')
  @Get('admin')
  admin(): { ok: true } {
    return { ok: true };
  }
  @Roles('user', 'admin')
  @Get('me')
  me(@CurrentUser() u: AuthUser): AuthUser {
    return u;
  }
}

let app: INestApplication | undefined;
async function boot(guards: Type[]): Promise<Server> {
  const moduleRef = await Test.createTestingModule({
    controllers: [ProbeController],
    providers: [
      { provide: ENV, useValue: testEnv() },
      { provide: PrismaService, useValue: fakePrisma },
      ...guards.map((g) => ({ provide: APP_GUARD, useClass: g })),
      { provide: APP_FILTER, useClass: AllExceptionsFilter },
    ],
  }).compile();
  app = moduleRef.createNestApplication({ logger: false });
  await app.init();
  return app.getHttpServer() as Server;
}
afterEach(async () => {
  await app?.close();
  app = undefined;
});

const tok = (id: string) => bearer(signAccessToken(id, ['customer']));

describe('JwtAuthGuard', () => {
  it('lets anonymous callers through @Public()', async () => {
    const s = await boot([JwtAuthGuard]);
    expect((await request(s).get('/probe/open')).status).toBe(200);
  });
  it.each([
    ['no header', {}],
    ['not Bearer', { Authorization: 'Basic abc' }],
    ['garbage token', bearer('abc.def.ghi')],
    ['wrong secret', bearer(signWithWrongSecret('u-cust', ['customer']))],
    ['expired', bearer(signExpiredToken('u-cust', ['customer']))],
    ['unknown user', bearer(signAccessToken('u-missing', ['customer']))],
  ])('401 UNAUTHENTICATED for %s', async (_name, headers) => {
    const s = await boot([JwtAuthGuard]);
    const res = await request(s).get('/probe/user').set(headers);
    expect([res.status, (res.body as { error: { code: string } }).error.code]).toEqual([401, 'UNAUTHENTICATED']);
  });
  it('401 ACCOUNT_SUSPENDED for a suspended user', async () => {
    const s = await boot([JwtAuthGuard]);
    const res = await request(s).get('/probe/user').set(tok('u-susp'));
    expect([res.status, (res.body as { error: { code: string } }).error.code]).toEqual([401, 'ACCOUNT_SUSPENDED']);
  });
  it('derives roles from the DB, not the token claim', async () => {
    const s = await boot([JwtAuthGuard]);
    const res = await request(s).get('/probe/me').set(bearer(signAccessToken('u-prov', ['admin'])));
    expect(res.body).toEqual({ id: 'u-prov', roles: ['customer', 'provider'], providerId: 'p-prov', emailConfirmed: true });
    const draft = await request(s).get('/probe/me').set(tok('u-draft'));
    expect(draft.body).toEqual({ id: 'u-draft', roles: ['customer'], providerId: 'p-draft', emailConfirmed: true });
    const unconfirmed = await request(s).get('/probe/me').set(tok('u-unconfirmed'));
    expect((unconfirmed.body as AuthUser).emailConfirmed).toBe(false);
  });
});
```
**Verify:** unit tests pass; `pnpm verify` green.
**Commit:** `git commit -m "feat(api): jwt auth guard (M14-T23)"`

### T24 — `RolesGuard`
- [ ] done
**Files:** `apps/api/src/common/guards/roles.guard.ts`, `apps/api/src/common/guards/guards.test.ts`
**Context:** ARCH §6.3 (`user` = has `customer` (non-admin); `provider` = has `provider`; `admin`; failure → 403 `FORBIDDEN`), §3 ("Admin calling U/P routes → 403").
**Do:** `roles.guard.ts`:
```ts
import { Injectable, type CanActivate, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Role } from '@fixit/contracts';
import { IS_PUBLIC_KEY } from '../decorators/public';
import { ROLES_KEY, type RoleAccess } from '../decorators/roles';
import { AppError } from '../errors/app-error';
import type { AppRequest } from '../http/app-request';

const NEEDS: Record<RoleAccess, Role> = { user: 'customer', provider: 'provider', admin: 'admin' };

@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(ctx: ExecutionContext): boolean {
    const targets = [ctx.getHandler(), ctx.getClass()];
    if (this.reflector.getAllAndOverride<boolean | undefined>(IS_PUBLIC_KEY, targets) === true) return true;
    const required = this.reflector.getAllAndOverride<RoleAccess[] | undefined>(ROLES_KEY, targets);
    if (required === undefined || required.length === 0)
      throw new Error('Route reached RolesGuard without @Public() or @Roles(); the boot-time route audit should have refused it.');
    const user = ctx.switchToHttp().getRequest<AppRequest>().user;
    if (!user) throw AppError.unauthenticated();
    if (!required.some((a) => user.roles.includes(NEEDS[a]))) throw AppError.forbidden();
    return true;
  }
}
```
**Test:** append to `guards.test.ts` (add `import { RolesGuard } from './roles.guard';`):
```ts
describe('RolesGuard (after JwtAuthGuard)', () => {
  it.each([
    ['u-cust', '/probe/user', 200],
    ['u-cust', '/probe/provider', 403],
    ['u-cust', '/probe/admin', 403],
    ['u-draft', '/probe/provider', 403],
    ['u-prov', '/probe/provider', 200],
    ['u-prov', '/probe/user', 200],
    ['u-admin', '/probe/user', 403],
    ['u-admin', '/probe/provider', 403],
    ['u-admin', '/probe/admin', 200],
    ['u-admin', '/probe/me', 200],
    ['u-cust', '/probe/me', 200],
  ])('%s GET %s → %i', async (id, path, status) => {
    const s = await boot([JwtAuthGuard, RolesGuard]);
    const res = await request(s).get(path).set(tok(id));
    expect(res.status).toBe(status);
    if (status === 403) expect((res.body as { error: { code: string } }).error.code).toBe('FORBIDDEN');
  });
  it('anonymous on @Roles → 401, on @Public → 200', async () => {
    const s = await boot([JwtAuthGuard, RolesGuard]);
    expect((await request(s).get('/probe/admin')).status).toBe(401);
    expect((await request(s).get('/probe/open')).status).toBe(200);
  });
});
```
**Verify:** unit tests pass; `pnpm verify` green.
**Commit:** `git commit -m "feat(api): roles guard (M14-T24)"`

### T25 — `auditRoutes()` (pure route ↔ registry check)
- [ ] done
**Files:** `apps/api/src/common/boot/audit-routes.ts`, `audit-routes.test.ts`
**Context:** ARCH §7.1 last paragraph; AC4; D-3.
**Do:** `audit-routes.ts`:
```ts
import type { EndpointDef } from '@fixit/contracts';

export interface RouteInfo {
  method: string; // 'GET' | 'POST' | …
  path: `/${string}`; // without the /api prefix, Express params (/me/requests/:ref)
  isPublic: boolean;
  roles: readonly string[] | undefined;
  handler: string; // 'Controller.method', for messages
}

export function normalizePath(base: string, sub: string): `/${string}` {
  return `/${[base, sub].flatMap((p) => p.split('/')).filter((s) => s !== '').join('/')}`;
}

const matchesOf = (r: RouteInfo, endpoints: readonly EndpointDef[]) =>
  endpoints.filter((e) => e.method === r.method && e.path === r.path);

/** Every problem found; empty = the app may boot. */
export function auditRoutes(routes: readonly RouteInfo[], endpoints: readonly EndpointDef[]): string[] {
  const errors: string[] = [];
  const seen = new Map<string, string>();
  for (const r of routes) {
    const key = `${r.method} ${r.path}`;
    const label = `${key} (${r.handler})`;
    const dup = seen.get(key);
    if (dup !== undefined) errors.push(`${label} duplicates ${dup}`);
    seen.set(key, r.handler);

    const hasRoles = r.roles !== undefined && r.roles.length > 0;
    if (!r.isPublic && !hasRoles) errors.push(`${label} has neither @Public() nor @Roles()`);
    if (r.isPublic && hasRoles) errors.push(`${label} has both @Public() and @Roles()`);

    const matches = matchesOf(r, endpoints);
    const [ep] = matches;
    if (matches.length !== 1 || ep === undefined) {
      errors.push(
        matches.length === 0
          ? `${label} matches no ENDPOINTS entry`
          : `${label} matches ${String(matches.length)} ENDPOINTS entries`,
      );
      continue;
    }
    const expected = [...ep.access].sort().join(',');
    const actual = r.isPublic ? 'public' : [...(r.roles ?? [])].sort().join(',');
    if ((r.isPublic || hasRoles) && expected !== actual)
      errors.push(`${label}: decorators say [${actual}] but ENDPOINTS.${ep.id}.access is [${expected}]`);
  }
  return errors;
}

/** ENDPOINTS ids that have a Nest route (used by the authorization matrix, D-2). */
export function routedIds(routes: readonly RouteInfo[], endpoints: readonly EndpointDef[]): string[] {
  return routes.flatMap((r) => matchesOf(r, endpoints).map((e) => e.id));
}
```
**Test:** `audit-routes.test.ts`
```ts
import type { EndpointDef } from '@fixit/contracts';
import { describe, expect, it } from 'vitest';
import { auditRoutes, normalizePath, routedIds, type RouteInfo } from './audit-routes';

const EPS: EndpointDef[] = [
  { id: 'health', domain: 'infra', method: 'GET', path: '/health', access: ['public'], owner: 'none', refs: [] },
  { id: 'me', domain: 'auth', method: 'GET', path: '/auth/me', access: ['user', 'admin'], owner: 'self', refs: [] },
];
const route = (over: Partial<RouteInfo>): RouteInfo => ({
  method: 'GET',
  path: '/health',
  isPublic: true,
  roles: undefined,
  handler: 'X.y',
  ...over,
});

describe('normalizePath', () => {
  it.each([
    ['', 'health', '/health'],
    ['/', '/health', '/health'],
    ['me/provider/', '/requests/:ref', '/me/provider/requests/:ref'],
    ['', '', '/'],
  ])('%s + %s → %s', (a, b, out) => {
    expect(normalizePath(a, b)).toBe(out);
  });
});

describe('auditRoutes', () => {
  it('accepts routes that match their entry exactly', () => {
    expect(
      auditRoutes([route({}), route({ path: '/auth/me', isPublic: false, roles: ['admin', 'user'] })], EPS),
    ).toEqual([]);
  });
  it('refuses a route with neither @Public nor @Roles', () => {
    expect(auditRoutes([route({ isPublic: false })], EPS)).toEqual([
      'GET /health (X.y) has neither @Public() nor @Roles()',
    ]);
  });
  it('refuses a route with no ENDPOINTS entry', () => {
    expect(auditRoutes([route({ path: '/throwaway' })], EPS)).toEqual([
      'GET /throwaway (X.y) matches no ENDPOINTS entry',
    ]);
  });
  it('refuses both decorators, duplicates and access drift', () => {
    const errors = auditRoutes(
      [
        route({ roles: ['user'] }),
        route({ handler: 'Z.w' }),
        route({ path: '/auth/me', isPublic: false, roles: ['user'] }),
      ],
      EPS,
    );
    expect(errors).toContain('GET /health (X.y) has both @Public() and @Roles()');
    expect(errors).toContain('GET /health (Z.w) duplicates X.y');
    expect(errors).toContain('GET /auth/me (X.y): decorators say [user] but ENDPOINTS.me.access is [admin,user]');
  });
  it('routedIds lists matched entry ids', () => {
    expect(routedIds([route({}), route({ path: '/nope' })], EPS)).toEqual(['health']);
  });
});
```
**Verify:** unit tests pass; `pnpm verify` green.
**Commit:** `git commit -m "feat(api): route audit rules (M14-T25)"`

### T26 — `RouteAuditService`: refuse to boot
- [ ] done
**Files:** `apps/api/src/common/boot/route-audit.service.ts`, `route-audit.service.test.ts`
**Context:** ARCH §7.1 (`DiscoveryService`); AC4 ("shown with a throwaway test route in a unit test").
**Do:** `route-audit.service.ts`:
```ts
import { Injectable, RequestMethod, type OnApplicationBootstrap } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { DiscoveryService, MetadataScanner, Reflector } from '@nestjs/core';
import { ENDPOINTS, type EndpointDef } from '@fixit/contracts';
import { IS_PUBLIC_KEY } from '../decorators/public';
import { ROLES_KEY } from '../decorators/roles';
import { auditRoutes, normalizePath, routedIds, type RouteInfo } from './audit-routes';

const asList = (v: string | string[] | undefined): string[] => (v === undefined ? [''] : Array.isArray(v) ? v : [v]);

/** ARCH §7.1: walks every controller route on bootstrap; any problem throws, so app.init()/listen() fails. */
@Injectable()
export class RouteAuditService implements OnApplicationBootstrap {
  private routes: RouteInfo[] = [];
  private readonly endpoints: readonly EndpointDef[] = Object.values(ENDPOINTS);

  constructor(
    private readonly discovery: DiscoveryService,
    private readonly scanner: MetadataScanner,
    private readonly reflector: Reflector,
  ) {}

  onApplicationBootstrap(): void {
    this.routes = this.collect();
    const errors = auditRoutes(this.routes, this.endpoints);
    if (errors.length > 0)
      throw new Error(`Route audit failed (ARCHITECTURE §7.1):\n${errors.map((e) => `  - ${e}`).join('\n')}`);
  }

  routedEndpointIds(): string[] {
    return routedIds(this.routes, this.endpoints);
  }

  private collect(): RouteInfo[] {
    const out: RouteInfo[] = [];
    for (const wrapper of this.discovery.getControllers()) {
      const metatype = wrapper.metatype;
      const instance: unknown = wrapper.instance;
      if (typeof metatype !== 'function' || typeof instance !== 'object' || instance === null) continue;
      const proto: unknown = Object.getPrototypeOf(instance);
      if (typeof proto !== 'object' || proto === null) continue;
      const bases = asList(this.reflector.get<string | string[] | undefined>(PATH_METADATA, metatype));
      for (const name of this.scanner.getAllMethodNames(proto)) {
        const handler: unknown = Reflect.get(proto, name);
        if (typeof handler !== 'function') continue;
        const method = this.reflector.get<RequestMethod | undefined>(METHOD_METADATA, handler);
        if (method === undefined) continue; // not a route handler
        const subs = asList(this.reflector.get<string | string[] | undefined>(PATH_METADATA, handler));
        const isPublic =
          this.reflector.getAllAndOverride<boolean | undefined>(IS_PUBLIC_KEY, [handler, metatype]) === true;
        const roles = this.reflector.getAllAndOverride<string[] | undefined>(ROLES_KEY, [handler, metatype]);
        for (const base of bases)
          for (const sub of subs)
            out.push({
              method: RequestMethod[method],
              path: normalizePath(base, sub),
              isPublic,
              roles,
              handler: `${metatype.name}.${name}`,
            });
      }
    }
    return out;
  }
}
```
**Test:** `route-audit.service.test.ts`
```ts
import { Controller, Get, type Type } from '@nestjs/common';
import { DiscoveryModule } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { describe, expect, it } from 'vitest';
import { Public } from '../decorators/public';
import { RouteAuditService } from './route-audit.service';

async function init(controller: Type): Promise<RouteAuditService> {
  const moduleRef = await Test.createTestingModule({
    imports: [DiscoveryModule],
    controllers: [controller],
    providers: [RouteAuditService],
  }).compile();
  const app = moduleRef.createNestApplication({ logger: false });
  await app.init();
  const svc = app.get(RouteAuditService);
  await app.close();
  return svc;
}

@Controller()
class UndecoratedController {
  @Get('health')
  get(): string {
    return 'ok';
  }
}

@Controller('throwaway')
class UnregisteredController {
  @Public()
  @Get()
  get(): string {
    return 'ok';
  }
}

@Controller()
class GoodController {
  @Public()
  @Get('health')
  get(): string {
    return 'ok';
  }
}

describe('RouteAuditService (AC4)', () => {
  it('refuses to boot with a route that has neither @Public nor @Roles', async () => {
    await expect(init(UndecoratedController)).rejects.toThrow(
      /GET \/health \(UndecoratedController\.get\) has neither @Public\(\) nor @Roles\(\)/,
    );
  });
  it('refuses to boot with a route missing from ENDPOINTS', async () => {
    await expect(init(UnregisteredController)).rejects.toThrow(/GET \/throwaway .* matches no ENDPOINTS entry/);
  });
  it('boots when every route matches its entry, and reports the routed ids', async () => {
    const svc = await init(GoodController);
    expect(svc.routedEndpointIds()).toEqual(['health']);
  });
});
```
**Verify:** unit tests pass; `pnpm verify` green.
**Commit:** `git commit -m "feat(api): boot-time route audit (M14-T26)"`

### T27 — `MailService` (SMTP → Mailpit, Memory)
- [ ] done
**Files:** `apps/api/src/infra/mail/mail.service.ts`, `smtp.mail.ts`, `memory.mail.ts`, `mail.module.ts`
**Context:** ARCH §7.8 (MailService), §10.2 (Mailpit dev, memory in tests). Templates and `NotificationsService` come with M15+.
**Do:**
1. `mail.service.ts`:
```ts
export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  html?: string;
}

/** Sent after commit by NotificationsService; failures are logged there, never fail a request (ARCH §7.8, D8). */
export abstract class MailService {
  abstract send(m: MailMessage): Promise<void>;
}
```
2. `smtp.mail.ts`:
```ts
import { createTransport, type Transporter } from 'nodemailer';
import type { Env } from '../../config/env.schema';
import { MailService, type MailMessage } from './mail.service';

export class SmtpMailService extends MailService {
  private readonly transport: Transporter;
  constructor(private readonly env: Env) {
    super();
    this.transport = createTransport(env.SMTP_URL);
  }
  async send(m: MailMessage): Promise<void> {
    await this.transport.sendMail({
      from: this.env.MAIL_FROM,
      to: m.to,
      subject: m.subject,
      text: m.text,
      ...(m.html === undefined ? {} : { html: m.html }),
    });
  }
}
```
3. `memory.mail.ts`:
```ts
import { MailService, type MailMessage } from './mail.service';

/** Tests: an inspectable outbox. */
export class MemoryMailService extends MailService {
  readonly outbox: MailMessage[] = [];
  send(m: MailMessage): Promise<void> {
    this.outbox.push(m);
    return Promise.resolve();
  }
  last(): MailMessage | undefined {
    return this.outbox.at(-1);
  }
  clear(): void {
    this.outbox.length = 0;
  }
}
```
4. `mail.module.ts`:
```ts
import { Global, Module } from '@nestjs/common';
import { ENV } from '../../config/config.module';
import type { Env } from '../../config/env.schema';
import { MailService } from './mail.service';
import { MemoryMailService } from './memory.mail';
import { SmtpMailService } from './smtp.mail';

@Global()
@Module({
  providers: [
    {
      provide: MailService,
      inject: [ENV],
      useFactory: (env: Env): MailService =>
        env.NODE_ENV === 'test' ? new MemoryMailService() : new SmtpMailService(env),
    },
  ],
  exports: [MailService],
})
export class MailModule {}
```
**Verify:** `pnpm --filter @fixit/api typecheck` passes; `pnpm verify` green. (No logic beyond wiring; the SMTP path is exercised in M15 with Mailpit.)
**Commit:** `git commit -m "feat(api): smtp and memory mail adapters (M14-T27)"`

### T28 — `StorageService` (local)
- [ ] done
**Files:** `apps/api/src/infra/storage/storage.service.ts`, `local.storage.ts`, `local.storage.test.ts`, `storage.module.ts`
**Context:** ARCH §7.8 (`put/get/delete`, keys `photos/{providerId}/{uuid}.{ext}`, `documents/…`); D-14.
**Do:**
1. `storage.service.ts`:
```ts
import type { Readable } from 'node:stream';

export interface StoredFile {
  body: Readable;
  contentType: string;
  size: number;
}

/** Private storage; everything is served through /api/files (D12). */
export abstract class StorageService {
  abstract put(key: string, body: Buffer, contentType: string): Promise<void>;
  abstract get(key: string): Promise<StoredFile | null>;
  abstract delete(key: string): Promise<void>;
}
```
2. `local.storage.ts`:
```ts
import { createReadStream } from 'node:fs';
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { z } from 'zod';
import { StorageService, type StoredFile } from './storage.service';

const KEY = /^[A-Za-z0-9][A-Za-z0-9._/-]*$/;
const Meta = z.object({ contentType: z.string().min(1) });
const isNotFound = (e: unknown): boolean => e instanceof Error && 'code' in e && e.code === 'ENOENT';

/** Files under STORAGE_LOCAL_DIR; the content type lives in a `<key>.meta.json` sidecar (D-14). */
export class LocalStorageService extends StorageService {
  constructor(private readonly root: string) {
    super();
  }

  private pathFor(key: string): string {
    const parts = key.split('/');
    if (!KEY.test(key) || key.endsWith('.meta.json') || parts.some((p) => p === '' || p === '.' || p === '..'))
      throw new Error(`Invalid storage key: ${key}`);
    return join(this.root, ...parts);
  }

  async put(key: string, body: Buffer, contentType: string): Promise<void> {
    const p = this.pathFor(key);
    await mkdir(dirname(p), { recursive: true });
    await writeFile(p, body);
    await writeFile(`${p}.meta.json`, JSON.stringify({ contentType }));
  }

  async get(key: string): Promise<StoredFile | null> {
    const p = this.pathFor(key);
    try {
      const [info, meta] = await Promise.all([stat(p), readFile(`${p}.meta.json`, 'utf8')]);
      return { body: createReadStream(p), contentType: Meta.parse(JSON.parse(meta)).contentType, size: info.size };
    } catch (e) {
      if (isNotFound(e)) return null;
      throw e;
    }
  }

  async delete(key: string): Promise<void> {
    const p = this.pathFor(key);
    await rm(p, { force: true });
    await rm(`${p}.meta.json`, { force: true });
  }
}
```
3. `storage.module.ts`:
```ts
import { resolve } from 'node:path';
import { Global, Module } from '@nestjs/common';
import { ENV } from '../../config/config.module';
import type { Env } from '../../config/env.schema';
import { LocalStorageService } from './local.storage';
import { StorageService } from './storage.service';

@Global()
@Module({
  providers: [
    {
      provide: StorageService,
      inject: [ENV],
      useFactory: (env: Env): StorageService => {
        if (env.STORAGE_DRIVER === 's3') throw new Error('STORAGE_DRIVER=s3 is not implemented until M22.');
        return new LocalStorageService(resolve(env.STORAGE_LOCAL_DIR));
      },
    },
  ],
  exports: [StorageService],
})
export class StorageModule {}
```
**Test:** `local.storage.test.ts`
```ts
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Readable } from 'node:stream';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LocalStorageService } from './local.storage';

let dir: string;
let storage: LocalStorageService;
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'fixit-storage-test-'));
  storage = new LocalStorageService(dir);
});
afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

async function readAll(body: Readable): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const c of body) chunks.push(Buffer.from(c as Uint8Array));
  return Buffer.concat(chunks);
}

describe('LocalStorageService', () => {
  it('round-trips bytes and content type', async () => {
    await storage.put('photos/p01/a.png', Buffer.from('png-bytes'), 'image/png');
    const f = await storage.get('photos/p01/a.png');
    expect(f?.contentType).toBe('image/png');
    expect(f?.size).toBe(9);
    if (f) expect((await readAll(f.body)).toString()).toBe('png-bytes');
  });
  it('returns null for a missing key and deletes idempotently', async () => {
    expect(await storage.get('photos/p01/missing.png')).toBeNull();
    await storage.put('documents/p01/d.jpg', Buffer.from('x'), 'image/jpeg');
    await storage.delete('documents/p01/d.jpg');
    await storage.delete('documents/p01/d.jpg');
    expect(await storage.get('documents/p01/d.jpg')).toBeNull();
  });
  it.each(['../etc/passwd', '/abs/path', 'a//b', 'a/./b', 'photos/x.meta.json', ''])('rejects key %j', async (key) => {
    await expect(storage.get(key)).rejects.toThrow('Invalid storage key');
  });
});
```
**Verify:** unit tests pass; `pnpm verify` green.
**Commit:** `git commit -m "feat(api): local storage adapter (M14-T28)"`

### T29 — Health service, controller, module
- [ ] done
**Files:** `apps/api/src/modules/health/health.service.ts`, `health.service.test.ts`, `health.controller.ts`, `health.module.ts`
**Context:** ARCH §3.7; D-1.
**Do:**
1. `health.service.ts`:
```ts
import { Injectable } from '@nestjs/common';
import type { HealthResponse } from '@fixit/contracts';
import { PrismaService } from '../../infra/prisma/prisma.service';

@Injectable()
export class HealthService {
  constructor(private readonly prisma: PrismaService) {}

  async check(): Promise<HealthResponse> {
    try {
      await this.prisma.$queryRaw`SELECT 1`;
      return { ok: true, db: true };
    } catch {
      return { ok: true, db: false };
    }
  }
}
```
2. `health.controller.ts`:
```ts
import { Controller, Get } from '@nestjs/common';
import { HealthResponse } from '@fixit/contracts';
import { Public } from '../../common/decorators/public';
import { respond } from '../../common/http/respond';
import { HealthService } from './health.service';

@Controller()
export class HealthController {
  constructor(private readonly health: HealthService) {}

  @Public()
  @Get('health')
  async get(): Promise<HealthResponse> {
    return respond(HealthResponse, await this.health.check());
  }
}
```
3. `health.module.ts`:
```ts
import { Module } from '@nestjs/common';
import { HealthController } from './health.controller';
import { HealthService } from './health.service';

@Module({ controllers: [HealthController], providers: [HealthService] })
export class HealthModule {}
```
**Test:** `health.service.test.ts`
```ts
import { describe, expect, it } from 'vitest';
import type { PrismaService } from '../../infra/prisma/prisma.service';
import { HealthService } from './health.service';

const fake = (ok: boolean) =>
  ({ $queryRaw: () => (ok ? Promise.resolve([{ '?column?': 1 }]) : Promise.reject(new Error('down'))) }) as unknown as PrismaService;

describe('HealthService', () => {
  it('reports db:true when SELECT 1 works', async () => {
    expect(await new HealthService(fake(true)).check()).toEqual({ ok: true, db: true });
  });
  it('reports db:false instead of throwing when the database is down', async () => {
    expect(await new HealthService(fake(false)).check()).toEqual({ ok: true, db: false });
  });
});
```
**Verify:** unit tests pass; `pnpm verify` green.
**Commit:** `git commit -m "feat(api): health endpoint module (M14-T29)"`

### T30 — `AppModule`, `configureApp`, `main.ts`, Nest build
- [ ] done
**Files:** `apps/api/src/app.module.ts`, `apps/api/src/app.setup.ts`, `apps/api/src/main.ts`, `apps/api/nest-cli.json`, `apps/api/tsconfig.build.json`, `apps/api/package.json`
**Context:** ARCH §6.3 guard order (Throttler → JwtAuth → Roles), helmet, JSON 100 kB, `TRUST_PROXY`; §7.1; D-6, D-9; AC3.
**Do:**
1. `app.module.ts`:
```ts
import { Module, type DynamicModule } from '@nestjs/common';
import { APP_FILTER, APP_GUARD, DiscoveryModule } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { RouteAuditService } from './common/boot/route-audit.service';
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter';
import { JwtAuthGuard } from './common/guards/jwt-auth.guard';
import { RolesGuard } from './common/guards/roles.guard';
import { AppConfigModule } from './config/config.module';
import type { Env } from './config/env.schema';
import { ClockModule } from './infra/clock/clock.module';
import { MailModule } from './infra/mail/mail.module';
import { PrismaModule } from './infra/prisma/prisma.module';
import { StorageModule } from './infra/storage/storage.module';
import { HealthModule } from './modules/health/health.module';

@Module({})
export class AppModule {
  static register(env: Env): DynamicModule {
    return {
      module: AppModule,
      imports: [
        AppConfigModule.forRoot(env),
        ThrottlerModule.forRoot([{ name: 'default', ttl: 60_000, limit: 300 }]), // D-9; per-route limits in M15
        DiscoveryModule,
        PrismaModule,
        ClockModule,
        MailModule,
        StorageModule,
        HealthModule,
      ],
      providers: [
        // Global guard order = registration order (ARCH §6.3): Throttler → JwtAuth → Roles
        { provide: APP_GUARD, useClass: ThrottlerGuard },
        { provide: APP_GUARD, useClass: JwtAuthGuard },
        { provide: APP_GUARD, useClass: RolesGuard },
        { provide: APP_FILTER, useClass: AllExceptionsFilter },
        RouteAuditService,
      ],
    };
  }
}
```
2. `app.setup.ts`:
```ts
import type { NestExpressApplication } from '@nestjs/platform-express';
import helmet from 'helmet';
import { requestIdMiddleware } from './common/http/request-id.middleware';
import type { Env } from './config/env.schema';

/** Shared by main.ts and the test harness so tests run the same HTTP stack. */
export function configureApp(app: NestExpressApplication, env: Env): void {
  app.setGlobalPrefix('api');
  app.set('trust proxy', env.TRUST_PROXY);
  app.use(requestIdMiddleware); // first, so every response (incl. 404s) carries x-request-id
  app.use(helmet());
  // JSON body limit: Nest's built-in body-parser default is 100 kB (ARCH §6.3), nothing to set.
}
```
3. `main.ts`:
```ts
import 'reflect-metadata';
import { existsSync, readFileSync } from 'node:fs';
import { parseEnv as parseDotenv } from 'node:util';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';
import { configureApp } from './app.setup';
import { EnvError, loadEnv, type Env } from './config/env.schema';

/** apps/api/.env (if any) under the real environment: real env vars win (D-6). */
function readEnv(): Env {
  const fileVars = existsSync('.env') ? parseDotenv(readFileSync('.env', 'utf8')) : {};
  try {
    return loadEnv({ ...fileVars, ...process.env });
  } catch (e) {
    if (e instanceof EnvError) {
      console.error(e.message);
      process.exit(1);
    }
    throw e;
  }
}

async function bootstrap(): Promise<void> {
  const env = readEnv();
  const app = await NestFactory.create<NestExpressApplication>(AppModule.register(env), { abortOnError: false });
  configureApp(app, env);
  app.enableShutdownHooks();
  await app.listen(env.PORT); // runs the route audit; a failure rejects here
  new Logger('Bootstrap').log(`Fixit API on http://localhost:${String(env.PORT)}/api`);
}

bootstrap().catch((e: unknown) => {
  console.error(e);
  process.exit(1);
});
```
4. `apps/api/nest-cli.json`:
```json
{
  "$schema": "https://json.schemastore.org/nest-cli",
  "sourceRoot": "src",
  "entryFile": "main",
  "compilerOptions": {
    "builder": "swc",
    "typeCheck": false,
    "deleteOutDir": true,
    "tsConfigPath": "tsconfig.build.json"
  }
}
```
5. `apps/api/tsconfig.build.json`:
```json
{
  "extends": "./tsconfig.json",
  "compilerOptions": { "noEmit": false, "outDir": "./dist" },
  "include": ["src"],
  "exclude": ["src/**/*.test.ts"]
}
```
6. `apps/api/package.json` scripts: add `"dev": "nest start --watch"`, `"build": "nest build"`, `"start": "node dist/main.js"`.
**Verify:**
- `pnpm build:packages && pnpm --filter @fixit/api build`, then `ls apps/api/dist/main.js` exists. If the entry is at `apps/api/dist/src/main.js` instead, **STOP** with a blocker.
- With `pnpm db:up` running: `cd apps/api && (node dist/main.js &) ; timeout 30 bash -c 'until curl -sf http://localhost:3000/api/health; do sleep 1; done'; echo; pkill -f "node dist/main.js"; cd ../..` prints `{"ok":true,"db":true}`.
- AC3: `cd apps/api && DATABASE_URL= node dist/main.js; echo "exit $?"; cd ../..` prints `Invalid API environment …` with a line starting `  - DATABASE_URL:` and `exit 1`. Same with `JWT_ACCESS_SECRET=short` → a line `  - JWT_ACCESS_SECRET:` and `exit 1`.
- `pnpm verify` green (now builds the API too).
**Commit:** `git commit -m "feat(api): app module, bootstrap and build (M14-T30)"`

### T31 — Integration harness + health integration test
- [ ] done
**Files:** `apps/api/test/global-setup.ts`, `apps/api/test/db.ts`, `apps/api/test/app.ts`, `apps/api/test/health.int.test.ts`, `apps/api/vitest.config.ts`
**Context:** ARCH §9.2; AC2 (x-request-id), AC5 (harness wiring), AC6 (404 envelope); D-4.
**Do:**
1. `test/global-setup.ts`:
```ts
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { PrismaClient } from '@prisma/client';
import { TEST_DATABASE_URL } from './env';

/** Once per `int` run: empty fixit_test and apply every migration (D-4). */
export default async function setup(): Promise<void> {
  if (!TEST_DATABASE_URL.endsWith('/fixit_test')) throw new Error('Refusing to reset a non-test database');
  const prisma = new PrismaClient({ datasourceUrl: TEST_DATABASE_URL });
  try {
    await prisma.$executeRawUnsafe('DROP SCHEMA IF EXISTS public CASCADE');
    await prisma.$executeRawUnsafe('CREATE SCHEMA public');
  } catch (e) {
    throw new Error(`Cannot reach ${TEST_DATABASE_URL}. Run \`pnpm db:test:up\` first.\n${String(e)}`);
  } finally {
    await prisma.$disconnect();
  }
  execFileSync('pnpm', ['exec', 'prisma', 'migrate', 'deploy'], {
    cwd: fileURLToPath(new URL('..', import.meta.url)),
    env: { ...process.env, DATABASE_URL: TEST_DATABASE_URL },
    stdio: 'inherit',
  });
}
```
2. `test/db.ts`:
```ts
import type { PrismaClient } from '@prisma/client';
import { truncateAll } from '../src/infra/prisma/truncate';

/** Call in each int file's beforeAll (ARCH §9.2). */
export const resetDb = (prisma: PrismaClient): Promise<void> => truncateAll(prisma);
```
3. `test/app.ts`:
```ts
import { mkdtemp, rm } from 'node:fs/promises';
import type { Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import type { Env } from '../src/config/env.schema';
import { Clock, FakeClock } from '../src/infra/clock/clock';
import { MailService } from '../src/infra/mail/mail.service';
import { MemoryMailService } from '../src/infra/mail/memory.mail';
import { PrismaService } from '../src/infra/prisma/prisma.service';
import { testEnv } from './env';

/** 2026-11-22 10:00 Colombo — the same instant the fixtures tests use. */
export const TEST_NOW = new Date('2026-11-22T04:30:00.000Z');

export interface TestHarness {
  app: NestExpressApplication;
  server: Server;
  env: Env;
  prisma: PrismaService;
  clock: FakeClock;
  mail: MemoryMailService;
  storageDir: string;
  close: () => Promise<void>;
}

/** Boots the real AppModule once per file: FakeClock, MemoryMail, temp storage, ENABLE_JOBS=false (ARCH §9.2). */
export async function createTestApp(): Promise<TestHarness> {
  const storageDir = await mkdtemp(join(tmpdir(), 'fixit-storage-'));
  const env = testEnv({ STORAGE_LOCAL_DIR: storageDir });
  const clock = new FakeClock(TEST_NOW);
  const mail = new MemoryMailService();
  const moduleRef = await Test.createTestingModule({ imports: [AppModule.register(env)] })
    .overrideProvider(Clock)
    .useValue(clock)
    .overrideProvider(MailService)
    .useValue(mail)
    .compile();
  const app = moduleRef.createNestApplication<NestExpressApplication>({ logger: ['error', 'warn'] });
  configureApp(app, env);
  await app.init();
  return {
    app,
    server: app.getHttpServer() as Server,
    env,
    prisma: app.get(PrismaService),
    clock,
    mail,
    storageDir,
    close: async () => {
      await app.close();
      await rm(storageDir, { recursive: true, force: true });
    },
  };
}
```
4. `vitest.config.ts`: in the `int` project's `test` object add `globalSetup: ['test/global-setup.ts'],`.
**Test:** `test/health.int.test.ts`
```ts
import { ErrorEnvelope } from '@fixit/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ENV } from '../src/config/config.module';
import { Clock } from '../src/infra/clock/clock';
import { MailService } from '../src/infra/mail/mail.service';
import { MemoryMailService } from '../src/infra/mail/memory.mail';
import { createTestApp, TEST_NOW, type TestHarness } from './app';
import { resetDb } from './db';

let h: TestHarness;
beforeAll(async () => {
  h = await createTestApp();
  await resetDb(h.prisma);
});
afterAll(async () => {
  await h.close();
});

describe('harness (AC5)', () => {
  it('boots with FakeClock, MemoryMail, temp storage and ENABLE_JOBS=false', () => {
    expect(h.app.get(Clock).now().toISOString()).toBe(TEST_NOW.toISOString());
    expect(h.app.get(MailService)).toBeInstanceOf(MemoryMailService);
    expect(h.app.get<symbol, { ENABLE_JOBS: boolean; STORAGE_LOCAL_DIR: string }>(ENV)).toMatchObject({
      ENABLE_JOBS: false,
      STORAGE_LOCAL_DIR: h.storageDir,
    });
  });
  it('starts each file from an empty, migrated database', async () => {
    expect(await h.prisma.user.count()).toBe(0);
    const [row] = await h.prisma.$queryRaw<{ n: number }[]>`SELECT nextval('request_ref_seq')::int AS n`;
    expect(row?.n).toBe(2062);
  });
});

describe('GET /api/health', () => {
  it('returns {ok:true, db:true} with an x-request-id header', async () => {
    const res = await request(h.server).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true, db: true });
    expect(res.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
  });
  it('reuses an incoming x-request-id', async () => {
    const res = await request(h.server).get('/api/health').set('x-request-id', 'proxy-123');
    expect(res.headers['x-request-id']).toBe('proxy-123');
  });
});

describe('error envelope (AC6)', () => {
  it('unknown route → 404 NOT_FOUND with requestId', async () => {
    const res = await request(h.server).get('/api/does-not-exist');
    expect(res.status).toBe(404);
    const body = ErrorEnvelope.parse(res.body);
    expect(body.error.code).toBe('NOT_FOUND');
    expect(body.error.requestId).toBe(res.headers['x-request-id']);
  });
});
```
**Verify:** `pnpm --filter @fixit/api test:int` passes (the log shows `prisma migrate deploy` applying the init migration once); `pnpm verify` green.
**Commit:** `git commit -m "test(api): integration harness and health test (M14-T31)"`

### T32 — `AuditService` scaffold
- [ ] done
**Files:** `apps/api/src/infra/audit/audit.service.ts`, `audit.module.ts`, `apps/api/src/app.module.ts`, `apps/api/test/audit.int.test.ts`
**Context:** ARCH §7.9 (`record(tx, { adminId, action, targetType, targetId, reason?, data? })` inside the admin mutation's transaction); CLAUDE.md "Admin mutations write `AuditLog` in the same transaction".
**Do:**
1. `audit.service.ts`:
```ts
import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { AuditAction, AuditTargetType } from '@fixit/contracts';
import { Clock } from '../clock/clock';

export interface AuditEntry {
  adminId: string;
  action: AuditAction;
  targetType: AuditTargetType;
  targetId: string;
  reason?: string | null;
  data?: Prisma.InputJsonValue;
}

@Injectable()
export class AuditService {
  constructor(private readonly clock: Clock) {}

  /** Always call with the `tx` of the admin mutation's $transaction, so the row commits or rolls back with it. */
  async record(tx: Prisma.TransactionClient, e: AuditEntry): Promise<void> {
    await tx.auditLog.create({
      data: {
        adminId: e.adminId,
        action: e.action,
        targetType: e.targetType,
        targetId: e.targetId,
        reason: e.reason ?? null,
        ...(e.data === undefined ? {} : { data: e.data }),
        at: this.clock.now(),
      },
    });
  }
}
```
2. `audit.module.ts`:
```ts
import { Global, Module } from '@nestjs/common';
import { AuditService } from './audit.service';

@Global()
@Module({ providers: [AuditService], exports: [AuditService] })
export class AuditModule {}
```
3. `app.module.ts`: import `AuditModule` from `./infra/audit/audit.module` and add it to `imports` after `StorageModule`.
**Test:** `test/audit.int.test.ts`
```ts
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AuditService } from '../src/infra/audit/audit.service';
import { createTestApp, TEST_NOW, type TestHarness } from './app';
import { resetDb } from './db';

let h: TestHarness;
beforeAll(async () => {
  h = await createTestApp();
  await resetDb(h.prisma);
});
afterAll(async () => {
  await h.close();
});

describe('AuditService.record', () => {
  it('writes inside the transaction with the clock time', async () => {
    const audit = h.app.get(AuditService);
    await h.prisma.$transaction(async (tx) => {
      await audit.record(tx, { adminId: 'u-admin', action: 'user_suspend', targetType: 'user', targetId: 'u-1', reason: 'Spam reports' });
    });
    const rows = await h.prisma.auditLog.findMany();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ action: 'user_suspend', targetId: 'u-1', reason: 'Spam reports', at: TEST_NOW });
  });
  it('rolls back with the transaction', async () => {
    const audit = h.app.get(AuditService);
    await expect(
      h.prisma.$transaction(async (tx) => {
        await audit.record(tx, { adminId: 'u-admin', action: 'review_hide', targetType: 'review', targetId: 'v-1' });
        throw new Error('mutation failed');
      }),
    ).rejects.toThrow('mutation failed');
    expect(await h.prisma.auditLog.count({ where: { targetId: 'v-1' } })).toBe(0);
  });
});
```
**Verify:** `pnpm --filter @fixit/api test:int` passes; `pnpm verify` green.
**Commit:** `git commit -m "feat(api): audit service scaffold (M14-T32)"`

### T33 — Matrix scaffold: personas, `expectedFor`, world factory
- [ ] done
**Files:** `apps/api/test/matrix.ts`, `apps/api/test/matrix.test.ts`, `apps/api/test/world.ts`
**Context:** ARCH §9.3 (personas; `expectedFor` rules: public → not 401/403; anon on non-public → 401; role not in access → 403; other owner → 404; owner → 2xx or a rule 4xx; suspended → 401 on every non-public endpoint). Request R1 / review V1 come with M18/M19.
**Do:**
1. `test/matrix.ts`:
```ts
import type { Access, EndpointDef, OwnerRule, Role } from '@fixit/contracts';

export const PERSONAS = ['anon', 'customer', 'otherCustomer', 'provider', 'otherProvider', 'admin', 'suspended'] as const;
export type Persona = (typeof PERSONAS)[number];
export type SignedInPersona = Exclude<Persona, 'anon'>;

/** What each persona passes in RolesGuard terms, and the roles its token claims. */
export const PERSONA_ACCESS: Record<SignedInPersona, readonly Access[]> = {
  customer: ['user'],
  otherCustomer: ['user'],
  provider: ['user', 'provider'],
  otherProvider: ['user', 'provider'],
  admin: ['admin'],
  suspended: ['user'],
};
export const PERSONA_ROLES: Record<SignedInPersona, Role[]> = {
  customer: ['customer'],
  otherCustomer: ['customer'],
  provider: ['customer', 'provider'],
  otherProvider: ['customer', 'provider'],
  admin: ['admin'],
  suspended: ['customer'],
};

/** Personas that own the resource the matrix fixture points at; 'any' = no owner restriction. */
const OWNERS: Record<OwnerRule, readonly Persona[] | 'any'> = {
  none: 'any',
  self: 'any',
  request_customer: ['customer'],
  request_provider: ['provider'],
  resource_provider: ['provider'],
  provider_or_admin: ['provider', 'admin'],
};

export interface Expectation {
  label: string;
  accepts: (status: number) => boolean;
}
const exactly = (s: number): Expectation => ({ label: String(s), accepts: (x) => x === s });

export function expectedFor(ep: Pick<EndpointDef, 'access' | 'owner'>, persona: Persona): Expectation {
  if (ep.access.includes('public')) return { label: 'not 401/403', accepts: (s) => s !== 401 && s !== 403 };
  if (persona === 'anon' || persona === 'suspended') return exactly(401);
  if (!PERSONA_ACCESS[persona].some((a) => ep.access.includes(a))) return exactly(403);
  const owners = OWNERS[ep.owner];
  if (owners !== 'any' && !owners.includes(persona)) return exactly(404);
  return {
    label: '2xx or a rule 4xx (never 401/403/404, never 5xx)',
    accepts: (s) => s < 500 && s !== 401 && s !== 403 && s !== 404,
  };
}
```
2. `test/world.ts`:
```ts
import type { PrismaClient } from '@prisma/client';
import { CATEGORIES, DISTRICTS, TOWNS } from '@fixit/fixtures';
import { seedCatalog } from '../prisma/seed-world';
import type { SignedInPersona } from './matrix';

export interface MatrixWorld {
  users: Record<SignedInPersona, { id: string }>;
  listings: { provider: string; otherProvider: string }; // L1, L2
}

const ID: Record<SignedInPersona, string> = {
  customer: 'm-customer',
  otherCustomer: 'm-other-customer',
  provider: 'm-provider',
  otherProvider: 'm-other-provider',
  admin: 'm-admin',
  suspended: 'm-suspended',
};

/** Minimal persona world for the authorization matrix (ARCH §9.3). Later milestones add R1, V1, … here. */
export async function createMatrixWorld(prisma: PrismaClient): Promise<MatrixWorld> {
  await seedCatalog(prisma, { categories: CATEGORIES, districts: DISTRICTS, towns: TOWNS });
  const confirmed = new Date('2026-01-01T00:00:00.000Z');
  await prisma.user.createMany({
    data: (Object.keys(ID) as SignedInPersona[]).map((p) => ({
      id: ID[p],
      email: `${ID[p]}@matrix.test`,
      fullName: `Matrix ${p}`,
      isAdmin: p === 'admin',
      status: p === 'suspended' ? ('suspended' as const) : ('active' as const),
      emailConfirmedAt: confirmed,
      mobile: '+94771234567',
    })),
  });
  const listing = (id: string, userId: string, businessName: string) => ({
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
  });
  await prisma.providerProfile.createMany({
    data: [listing('m-l1', ID.provider, 'Matrix Plumbing One'), listing('m-l2', ID.otherProvider, 'Matrix Plumbing Two')],
  });
  return {
    users: Object.fromEntries((Object.keys(ID) as SignedInPersona[]).map((p) => [p, { id: ID[p] }])) as MatrixWorld['users'],
    listings: { provider: 'm-l1', otherProvider: 'm-l2' },
  };
}
```
(`CATEGORIES`, `DISTRICTS`, `TOWNS` are the exports of `packages/fixtures/src/catalog.ts`. If `colombo` is not a **town** id in `TOWNS`, **STOP**.)
**Test:** `test/matrix.test.ts` (unit project)
```ts
import type { EndpointDef } from '@fixit/contracts';
import { describe, expect, it } from 'vitest';
import { expectedFor, PERSONAS, type Persona } from './matrix';

const ep = (access: EndpointDef['access'], owner: EndpointDef['owner']) => ({ access, owner });
const check = (e: Pick<EndpointDef, 'access' | 'owner'>, persona: Persona, status: number) =>
  expectedFor(e, persona).accepts(status);

describe('expectedFor (ARCH §9.3)', () => {
  it('public: any persona, never 401/403', () => {
    for (const p of PERSONAS) {
      expect(check(ep(['public'], 'none'), p, 200)).toBe(true);
      expect(check(ep(['public'], 'none'), p, 401)).toBe(false);
    }
  });
  it('anon and suspended get 401 on non-public', () => {
    expect(check(ep(['user'], 'self'), 'anon', 401)).toBe(true);
    expect(check(ep(['admin'], 'none'), 'suspended', 401)).toBe(true);
    expect(check(ep(['user'], 'self'), 'suspended', 200)).toBe(false);
  });
  it('wrong role → 403', () => {
    expect(check(ep(['user'], 'self'), 'admin', 403)).toBe(true);
    expect(check(ep(['provider'], 'self'), 'customer', 403)).toBe(true);
    expect(check(ep(['admin'], 'none'), 'provider', 403)).toBe(true);
  });
  it('other owner → 404; owner → success or rule error', () => {
    const req = ep(['user'], 'request_customer');
    expect(check(req, 'otherCustomer', 404)).toBe(true);
    expect(check(req, 'provider', 404)).toBe(true);
    expect(check(req, 'customer', 200)).toBe(true);
    expect(check(req, 'customer', 422)).toBe(true);
    expect(check(req, 'customer', 404)).toBe(false);
    expect(check(ep(['provider', 'admin'], 'provider_or_admin'), 'admin', 200)).toBe(true);
    expect(check(ep(['provider', 'admin'], 'provider_or_admin'), 'otherProvider', 404)).toBe(true);
  });
});
```
**Verify:** `pnpm --filter @fixit/api test:unit` passes; `pnpm verify` green.
**Commit:** `git commit -m "test(api): authorization matrix personas and expectations (M14-T33)"`

### T34 — Authorization matrix test + `matrix-fixtures.ts` guard
- [ ] done
**Files:** `apps/api/test/matrix-fixtures.ts`, `apps/api/test/authz-matrix.int.test.ts`
**Context:** ARCH §9.3; CLAUDE.md backend rule (matrix row per endpoint); AC5; D-2.
**Do:**
1. `test/matrix-fixtures.ts`:
```ts
import type { EndpointId } from '@fixit/contracts';
import type { MatrixWorld } from './world';

export interface MatrixCall {
  params?: Record<string, string>;
  query?: Record<string, string>;
  body?: unknown;
}
export type MatrixFixture = (world: MatrixWorld) => MatrixCall;

/**
 * One row per ENDPOINTS id that has a Nest route: a VALID call for the owning persona (ARCH §9.3).
 * Each backend milestone adds its rows together with its routes; the matrix test fails otherwise (D-2).
 */
export const matrixFixtures: Partial<Record<EndpointId, MatrixFixture>> = {
  health: () => ({}),
};
```
2. `test/authz-matrix.int.test.ts`:
```ts
import { ENDPOINTS, type EndpointDef, type EndpointId } from '@fixit/contracts';
import request, { type Test } from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { RouteAuditService } from '../src/common/boot/route-audit.service';
import { createTestApp } from './app';
import { resetDb } from './db';
import { expectedFor, PERSONA_ROLES, PERSONAS, type Persona } from './matrix';
import { matrixFixtures, type MatrixCall } from './matrix-fixtures';
import { bearer, signAccessToken } from './tokens';
import { createMatrixWorld, type MatrixWorld } from './world';

// Top-level await: the routed ids must be known while tests are being declared.
const h = await createTestApp();
await resetDb(h.prisma);
const world = await createMatrixWorld(h.prisma);
const routed = new Set(h.app.get(RouteAuditService).routedEndpointIds());
afterAll(async () => {
  await h.close();
});

function fill(path: string, params: Record<string, string> = {}): string {
  return path.replace(/:([A-Za-z]+)/g, (_m, name: string) => {
    const v = params[name];
    if (v === undefined) throw new Error(`matrix fixture is missing param :${name} for ${path}`);
    return encodeURIComponent(v);
  });
}

function send(ep: EndpointDef, call: MatrixCall, persona: Persona, w: MatrixWorld): Test {
  const url = `/api${fill(ep.path, call.params)}`;
  const agent = request(h.server);
  const req =
    ep.method === 'GET'
      ? agent.get(url)
      : ep.method === 'POST'
        ? agent.post(url)
        : ep.method === 'PUT'
          ? agent.put(url)
          : ep.method === 'PATCH'
            ? agent.patch(url)
            : agent.delete(url);
  if (persona !== 'anon') req.set(bearer(signAccessToken(w.users[persona].id, PERSONA_ROLES[persona])));
  if (call.query) req.query(call.query);
  return call.body === undefined ? req : req.send(call.body as object);
}

describe('matrix guard (D-2)', () => {
  it('every routed ENDPOINTS id has a matrix fixture', () => {
    expect([...routed].filter((id) => !(id in matrixFixtures))).toEqual([]);
  });
  it('every matrix fixture belongs to a routed ENDPOINTS id', () => {
    expect(Object.keys(matrixFixtures).filter((id) => !routed.has(id))).toEqual([]);
  });
});

for (const ep of Object.values(ENDPOINTS) as EndpointDef[]) {
  const fixture = matrixFixtures[ep.id as EndpointId];
  if (!routed.has(ep.id) || fixture === undefined) {
    it.todo(`${ep.method} ${ep.path} (${ep.id}) — no API route yet`);
    continue;
  }
  describe(`${ep.method} ${ep.path}`, () => {
    for (const persona of PERSONAS)
      it(persona, async () => {
        const res = await send(ep, fixture(world), persona, world);
        const exp = expectedFor(ep, persona);
        expect(exp.accepts(res.status), `${persona} got ${String(res.status)}, expected ${exp.label}`).toBe(true);
      });
  });
}
```
**Verify:** `pnpm --filter @fixit/api test:int` passes: `GET /health` × 7 personas green, the other entries listed as todo. Sanity check (do not commit): temporarily delete the `health` row from `matrixFixtures` → `every routed ENDPOINTS id has a matrix fixture` fails listing `health`; restore it. `pnpm verify` green.
**Commit:** `git commit -m "test(api): authorization matrix scaffold (M14-T34)"`

### T35 — Seed integration test
- [ ] done
**Files:** `apps/api/test/seed.int.test.ts`
**Context:** AC1 (automated part), AC8 (guard), D-10, D-11.
**Do / Test:** `test/seed.int.test.ts`
```ts
import { PrismaClient } from '@prisma/client';
import { providerSearchText, ratingFrom } from '@fixit/contracts';
import { buildWorld } from '@fixit/fixtures';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { seedWorld, type SeedSummary } from '../prisma/seed-world';
import { verifyPassword } from '../src/infra/crypto/password';
import { TEST_NOW } from './app';
import { resetDb } from './db';
import { TEST_DATABASE_URL } from './env';

const prisma = new PrismaClient({ datasourceUrl: TEST_DATABASE_URL });
const world = buildWorld(TEST_NOW);
let summary: SeedSummary;
beforeAll(async () => {
  await resetDb(prisma);
  summary = await seedWorld(prisma, TEST_NOW);
}, 120_000);
afterAll(async () => {
  await prisma.$disconnect();
});

const PROTOTYPE_REFS = ['FX-2037', 'FX-2041', 'FX-2046', 'FX-2050', 'FX-2054', 'FX-2058', 'FX-2059', 'FX-2061'];

describe('seedWorld (AC1)', () => {
  it('loads the catalog and every provider profile', async () => {
    expect(await prisma.category.count()).toBe(8);
    expect(await prisma.district.count()).toBe(3);
    expect(await prisma.town.count()).toBe(18);
    expect(await prisma.providerProfile.count()).toBe(world.providers.length);
    expect(await prisma.providerProfile.count({ where: { onboardingComplete: true } })).toBe(
      world.providers.filter((p) => p.onboardingComplete).length,
    );
    const ids = (await prisma.providerProfile.findMany({ select: { id: true } })).map((p) => p.id);
    for (let i = 1; i <= 10; i++) expect(ids).toContain(`p${String(i).padStart(2, '0')}`);
  });
  it('loads the 8 prototype requests and sets request_ref_seq ≥ 2062', async () => {
    expect(await prisma.serviceRequest.count({ where: { ref: { in: PROTOTYPE_REFS } } })).toBe(8);
    expect(await prisma.serviceRequest.count()).toBe(world.requests.length);
    const [row] = await prisma.$queryRaw<{ n: number }[]>`SELECT nextval('request_ref_seq')::int AS n`;
    expect(row?.n).toBe(summary.nextRef);
    expect(summary.nextRef).toBeGreaterThanOrEqual(2062);
  });
  it('computes aggregates and searchText with the contracts functions', async () => {
    const p01 = await prisma.providerProfile.findUniqueOrThrow({
      where: { id: 'p01' },
      include: { services: true, category: true },
    });
    const expected = ratingFrom(
      world.reviews.filter((r) => r.providerId === 'p01' && r.visibility === 'visible').map((r) => r.rating),
    );
    expect([p01.ratingAvg, p01.reviewCount]).toEqual([expected.rating, expected.count]);
    expect([p01.startingPrice, p01.startingUnit]).toEqual([2500, 'per_hour']);
    expect(p01.searchText).toBe(
      providerSearchText({
        businessName: p01.businessName,
        categoryName: p01.category?.name ?? null,
        serviceNames: world.services.filter((s) => s.providerId === 'p01').map((s) => s.name),
      }),
    );
  });
  it('stores demo passwords as argon2id hashes and Google-only users without one', async () => {
    const olivia = await prisma.user.findUniqueOrThrow({ where: { email: 'olivia@fixit.test' } });
    expect(olivia.passwordHash).not.toBeNull();
    if (olivia.passwordHash) expect(await verifyPassword(olivia.passwordHash, 'demo1234')).toBe(true);
    const google = world.users.filter((u) => u.authMethods.includes('google') && !u.authMethods.includes('password'));
    for (const u of google) {
      const row = await prisma.user.findUniqueOrThrow({ where: { id: u.id } });
      expect([row.passwordHash, row.googleSub]).toEqual([null, `seed-google-${u.id}`]);
    }
  });
  it('fills hidden-review metadata from the audit log', async () => {
    const hidden = await prisma.review.findMany({ where: { visibility: 'hidden' } });
    expect(hidden.length).toBeGreaterThan(0);
    for (const v of hidden) expect(v.hiddenById).not.toBeNull();
  });
});
```
**Verify:** `pnpm --filter @fixit/api test:int` passes; `pnpm verify` green.
**Commit:** `git commit -m "test(api): seed loads the fixture world (M14-T35)"`

### T36 — `pnpm dev` runs Docker, watches, API and web
- [ ] done
**Files:** `package.json`
**Context:** ARCH §10.1 `pnpm dev`; AC2.
**Do:** Root `package.json` → replace `dev` with:
```json
"dev": "pnpm db:up && pnpm build:packages && pnpm --parallel --filter @fixit/contracts --filter @fixit/fixtures --filter @fixit/api --filter @fixit/web dev",
```
**Verify:** (needs `apps/api/.env`, `apps/web/.env.local` from T8, migrated + seeded dev DB from T10/T16)
```sh
pnpm dev > /tmp/fixit-dev.log 2>&1 &
timeout 120 bash -c 'until curl -sf http://localhost:5173/api/health > /dev/null; do sleep 2; done'
curl -si http://localhost:5173/api/health
kill %1; pkill -f "nest start" ; pkill -f vite ; pkill -f "tsup --watch"
```
Expected: `HTTP/1.1 200`, an `x-request-id:` header, body `{"ok":true,"db":true}`. `pnpm verify` green.
**Commit:** `git commit -m "chore: pnpm dev runs docker, package watch, api and web (M14-T36)"`

### T37 — M14 acceptance checks
- [ ] done
**Files:** `docs/plans/PLAN-M14-api-foundation.md` (tick boxes), `docs/milestones/M00-index.md` (M14 status → `Done`)
**Do:** Run each check; record pass/fail in your final report. Anything that fails → **STOP** with a blocker naming the criterion.
1. **AC1** — `pnpm db:reset` (if Prisma refuses because an AI agent runs it, mark "human check" and instead run `pnpm db:seed`). Then:
   - `docker compose exec -T postgres psql -U fixit -d fixit -Atc "select datname from pg_database where datname like 'fixit%' order by 1"` → `fixit fixit_e2e fixit_test`.
   - `… -d fixit -Atc "select count(*) from \"Category\"; select count(*) from \"Town\"; select count(*) from \"ProviderProfile\"; select count(*) from \"ServiceRequest\" where ref in ('FX-2037','FX-2041','FX-2046','FX-2050','FX-2054','FX-2058','FX-2059','FX-2061'); select nextval('request_ref_seq')"` → `8`, `18`, `14` (D-10), `8`, `≥ 2062`.
   - `… -d fixit_test -Atc "select extname from pg_extension"` includes `pg_trgm`; `curl -s -o /dev/null -w '%{http_code}' http://localhost:8025` → `200`.
2. **AC2** — the T36 verify block.
3. **AC3** — the T30 AC3 commands (empty `DATABASE_URL`, `JWT_ACCESS_SECRET=short`) both exit 1 naming the variable.
4. **AC4** — `pnpm --filter @fixit/api test:unit -- route-audit` passes (throwaway routes refused).
5. **AC5** — `pnpm --filter @fixit/api test:int` passes; output shows one `migrate deploy`, `harness (AC5)` tests, `GET /health` × 7 personas, and todos for unrouted endpoints.
6. **AC6** — `health.int.test.ts` "unknown route" and `all-exceptions.http.test.ts` "ZodError from respond()" pass.
7. **AC7** — `grep -n '"verify"' package.json` shows `pnpm db:test:up` between typecheck and test; `pnpm verify` green; `pnpm --filter @fixit/web test` green (web unchanged under `VITE_MOCK_DOMAINS=all`). Human check below.
8. **AC8** — `NODE_ENV=production pnpm db:seed` exits non-zero with `Refusing to seed: NODE_ENV=production…`; `seed-guard.test.ts` passes.
9. Set M14 to `Done` in `docs/milestones/M00-index.md`, tick every box in this plan, `pnpm verify` green.
**Commit:** `git commit -m "chore: M14 acceptance checks (M14-T37)"`

## Checkpoints
- After T5: "Human: `pnpm db:up`; open http://localhost:8025 (Mailpit UI loads); `docker compose ps` shows postgres and mailpit healthy."
- After T16: "Human: `pnpm db:reset` (Prisma lets humans run it), then `docker compose exec postgres psql -U fixit -d fixit -c 'select id, \"businessName\", \"ratingAvg\", \"reviewCount\", \"startingPrice\" from \"ProviderProfile\" order by id'` — p01 Bell & Sons with LKR 2,500, ratings match the S2 cards in `pnpm dev:mock`."
- After T30: "Human: `cd apps/api && DATABASE_URL= node dist/main.js` — the error message is readable and names DATABASE_URL."
- After T36: "Human: `pnpm dev`; `curl -i http://localhost:5173/api/health`; then open http://localhost:5173 at 1440 and 390: home, /discover, DevPanel → sign in as Marcus → /dashboard, all on mocks exactly as before (AC7)."

## Blockers
(executor writes here; leave empty)

## Nice-to-haves (not tasks)
- `nest start --watch` doesn't restart when `packages/contracts/dist` changes; a contracts edit needs an API restart during `pnpm dev`.
- Express-level errors (malformed JSON body, body over 100 kB) are answered by Express before the Nest filter and may not use the envelope; M15 (first JSON bodies) should verify and add an Express error handler if so.
- `/health` could return 503 when `db:false` for the M22 load balancer.
- The MSW discover handler could call `providerSearchText()` instead of building its haystack inline.
- Seeded verification documents have no files on disk; a dev placeholder file per document would make S32 previews work against the real API (M17/M20).
- Matrix privacy probe (no other user's email/mobile/address in any body, ARCH §9.3) lands with the first endpoints that return personal data (M15/M18).
- A tiny `pnpm --filter @fixit/api mail:smoke` script to send one message to Mailpit.

## Blockers

### T5 — `docker compose up` fails with a phantom container name
- **Problem:** `pnpm db:up` (`docker compose up -d --wait`) fails creating `fixit-mailpit-1`: `Conflict. The container name "/fixit-mailpit-1" is already in use by container 8c9475f00ecf…`. But `docker ps -a` lists no containers and `docker inspect 8c9475f00ecf` says "no such object". `docker compose down` does not clear it. Postgres is never started, so the T5 verify steps and every later `pnpm verify` (`db:test:up`) cannot pass. No port conflict (5432/1025/8025 were free). The T5 files (`docker-compose.yml`, `docker/postgres-init.sql`, root `package.json`, `.gitignore`, `.prettierignore`) are written but uncommitted.
- **Options:**
  1. Restart the Docker daemon (e.g. `sudo systemctl restart docker`) to clear the stale name reservation, then re-run T5 verify.
  2. Run `docker system prune` (removes stopped containers/networks) after checking nothing else is needed.
  3. Check whether another Docker context or a second daemon (rootless vs system) holds that container.
