# PLAN-M18 — Requests API, expiry & request emails
Milestone: `docs/milestones/M18-requests-api.md` · Start tag: `m18-start` · Verify-all: `pnpm verify`
Mock domains at start → end: `requests,reviews,admin` → `reviews,admin` (the `requests` domain becomes real). The MSW `requests` handlers stay (web tests use them).

Conventions for the executor:
- T1 creates tag `m18-start` and branch `m18-requests-api` from the current HEAD (`main`). One commit per task, using the message given, ending with the attribution lines from your session instructions.
- Run `pnpm format` before `pnpm verify` in every task. Code below may not be Prettier-exact.
- Run tests with `VITEST_MAX_WORKERS=1` (e.g. `VITEST_MAX_WORKERS=1 pnpm verify`); the laptop freezes otherwise.
- Code blocks are complete files unless the step says "add", "replace" or "edit". Tests import `describe/expect/it/beforeAll/afterAll/afterEach/vi` from `vitest` explicitly.
- Paths are relative to the repo root. `api/` means `apps/api/`, `web/` means `apps/web/`, `contracts/` means `packages/contracts/`.
- `pnpm verify` needs Docker running (Postgres via `pnpm db:test:up`). If Docker is not running or a port is taken, **STOP** and write a blocker.
- TypeScript rules for `apps/api` (same as M14–M17):
  - Interfaces/type aliases (`AuthUser`, `RequestRow`, `MailRow`, `Tx`, `RequestMailFacts`, `CreateInputs`, …) are imported with `import type` / `type` specifiers.
  - Classes used for Nest DI (`PrismaService`, `Clock`, `NotificationsService`, `RequestViewsService`, `RequestMailer`, `ExpiryJob`, every `*Service`) are imported as **values**.
  - zod schemas used in `@ZBody` / `@ZQuery` / `respond()` / `.parse()` / `.safeParse()` (`CreateRequestBody`, `CancelBody`, `AcceptBody`, `DeclineBody`, `CompleteBody`, `AgreedPriceBody`, `RequestListQuery`, `ProviderRequestListQuery`, `CustomerRequestView`, `ProviderRequestView`, `MyRequestList`, `ProviderRequestList`, `Eligibility`, `RequestRef`, `Id`) are imported as values; the same name is usable as the type.
  - `@prisma/client` may only be imported in `infra/`, `modules/**/mappers*.ts`, `*.repo.ts`, `prisma/`, `test/` and `*.test.ts` (lint). Services and `requests.policies.ts` use the `Tx` type re-exported by `request.repo.ts`.
  - No `!` non-null assertions. Where the plan casts with `as`, the comment above it says why it is safe; keep that comment.
  - Never call `new Date()` in `src/` (use `Clock` / the `now` argument). `new Date(<value>)` that converts a stored value is fine.
- If `pnpm lint` flags plan code with `no-unsafe-*`, `no-unnecessary-type-assertion`, `no-unnecessary-condition`, `restrict-template-expressions` or `require-await`, apply the smallest fix the message names. Never add `eslint-disable`. If the fix needs more than 2 changed lines, **STOP** and write a blocker.
- If a library API differs from what the code assumes (NestJS 11, `@nestjs/schedule` 6 `ScheduleModule.forRoot()` / `@Cron` / `CronExpression.EVERY_MINUTE`, Prisma 6 `groupBy` / interactive `$transaction`, supertest 7, zod 4), **STOP** and write a blocker.
- Never set `PRISMA_USER_CONSENT_FOR_DANGEROUS_AI_ACTION`. **No schema change or migration** in this milestone: `ServiceRequest`, `RequestStatusEvent`, `RefreshToken` and `request_ref_seq` exist since M14. If you think one is needed, **STOP**.
- **No contracts change.** Every schema, rule, projection and registry row M18 needs exists (M08–M10). If a contracts function seems wrong, **STOP** with a blocker; don't edit it.
- Web changes are limited to T35 (env default). The M07–M10 screens already call the §3.4 endpoints through `http()` with the contract schemas and already refresh lists, tiles and `me` after each action.

Planner's decisions the executor must follow (T1 records them as decision 011):
- **D-1 Module layout.** `api/src/modules/requests/`: `mappers.ts` (row → `RequestRecord` + view contexts + mail facts), `transitions.ts` (`transitionOrThrow`), `request.repo.ts` (locks, sequence, machine load, status write), `requests.policies.ts` (gathers `checkCreateRequest` / `evaluateEligibility` inputs, ARCH §7.1), `request-views.service.ts` (load + project), `request-mailer.service.ts` (mail facts after commit), `customer-requests.service.ts` + `customer-requests.controller.ts` (`/me/request-eligibility/:providerId`, `/me/requests…`), `provider-requests.service.ts` + `provider-requests.controller.ts` (`/me/provider/requests…`), `expiry.job.ts`, `expiry.scheduler.ts`, `jobs.module.ts`, `requests.module.ts`. Email templates: `api/src/infra/mail/templates/requests.ts`.
- **D-2 Status codes = the mocks.** Every §3.4 route returns **200** (POSTs use `@HttpCode(200)`).
- **D-3 Transition errors = the mocks.** Services call `assertTransition` through `transitionOrThrow`, which turns a `TransitionError` into `AppError`: `not_owner` → 404, `not_allowed_for_actor` → 403, every other reason → **409 `INVALID_TRANSITION`** with `details: { reason, status: <current status> }` (the MSW `transitionOr409` shape; the global filter's mapping has no `status`). `PUT …/agreed-price` on a request that isn't Accepted → 409 `INVALID_TRANSITION` `details.reason = 'invalid_transition'` (= M10 mock).
- **D-4 Date window.** Milestone AC6 says "date tomorrow−1 → 400 with the SPEC range message". Decision 004 (accepted, M08) moved the window out of the body schema: the server returns **422 `RULE_VIOLATION` `details.rule = 'date_out_of_window'`** from `checkCreateRequest`, and only a malformed date is a 400. M18 follows decision 004; the AC6 test asserts the 422. (The SPEC range message is shown by the web form before submitting.)
- **D-5 Reads don't sweep.** The MSW handlers call `expireDue()` on every read; the API changes status only in the expiry job (≤ 1 minute later, ARCH D7). Between deadline and sweep, `GET` returns the stored `pending` status, but `canCancel` is false and accept/decline/cancel are refused `409 expired` by the state machine. The dashboard already counts lapsed pending rows as expired (decision 010 §12).
- **D-6 Locking (ARCH §7.4).** Create: `SELECT … FOR UPDATE` on the customer's `User` row, then gather inputs, `checkCreateRequest`, `nextval('request_ref_seq')`, insert + `pending` event, all in one transaction. Transitions: `SELECT id FROM "ServiceRequest" WHERE ref = … AND "<owner>" = … FOR UPDATE` (no row → 404), then reload the machine fields, `transitionOrThrow`, update + `RequestStatusEvent` in the same transaction. Expiry: lock by id, re-read, skip if no longer pending.
- **D-7 Timestamps from the Clock.** Every write sets `createdAt` / `updatedAt` / `completedAt` / event `at` from `clock.now()` explicitly (Prisma's `@updatedAt` would otherwise use the wall clock and break FakeClock tests).
- **D-8 Lists.** `GET /me/requests`: SQL filter by status group, order `updatedAt desc, ref desc`, 20 per page, counts per group over all the customer's rows (= `myRequestList`). `GET /me/provider/requests`: loads the provider's rows' search fields (ref, status, createdAt, expiresAt, customer full name), filters with contracts `matchesInboxSearch` (privacy-aware search, M10 D-3), counts after search, sorts with `compareInbox`, pages 20, then loads the full rows of the page (= `inboxList`). v1 volumes are small.
- **D-9 Emails (SPEC §8.6, PRODUCT §8, ARCH D8).** After commit, `RequestMailer` loads the mail facts and calls one `NotificationsService` method per event; templates render the SPEC subject and a short body (SPEC leaves bodies out of scope). Recipients: new request → provider; accepted / declined / completed → customer; cancelled by customer → provider; expired → both. Before acceptance, mails to the provider name the customer only as `Olivia M.` (no address or mobile). The accepted mail carries the provider's mobile (`+94 77 123 4567`) and the agreed price when set; declined/cancelled carry the reason when given; completed carries `{APP_ORIGIN}/requests/{ref}/review`. Customer links → `/requests/{ref}`, provider links → `/dashboard/requests/{ref}`. Every failure (loading or sending) is logged and never fails the request or the job.
- **D-10 Expiry job.** `ExpiryJob.run(now)`: the ≤ 200 oldest `pending` rows with `expiresAt <= now`, one transaction per row (lock, re-check, `assertTransition(system → expired)`, update + `system` event), then emails both parties, then deletes `RefreshToken` rows with `expiresAt <= now` (ARCH §7.4 "refresh-token cleanup"; revoked-but-unexpired rows stay so reuse detection keeps working). `ExpiryScheduler` (`@Cron` every minute, skips a tick while the previous run is still going) is registered only when `ENABLE_JOBS=true`; tests call `run()` directly.
- **D-11 Matrix file split.** The default throttle is 300 requests/minute per IP; the matrix would send ~350 in one file after M18. The 11 `requests` rows run in a new file `authz-matrix-requests.int.test.ts` (own app instance, own throttle budget) with a privacy probe; `fill`/`send` move to `test/matrix-http.ts`.
- **D-12 BR-23 mobile.** When the profile has no mobile, the body's `mobile` is saved to the profile in the create transaction (= mock), and copied onto the request.
- **D-13 Mixed mode.** With `VITE_MOCK_DOMAINS=reviews,admin`, posting a review on S16 still goes to MSW (mock db), so it fails or succeeds independently of the real request (milestone note). That's expected until M19.

## File map
| File | Create/Modify | Responsibility |
|---|---|---|
| `docs/decisions/011-requests-api-details.md` | Create | records D-1…D-13 |
| `api/package.json`, `pnpm-lock.yaml` | Modify | `@nestjs/schedule` |
| `api/src/infra/mail/templates/requests.ts` (+ `requests.test.ts`) | Create | `RequestMailFacts`, six request mails, mail formatters |
| `api/src/modules/notifications/notifications.service.ts` (+ test) | Modify | `newRequest`, `requestAccepted`, `requestDeclined`, `requestCancelledByCustomer`, `requestExpired`, `requestCompleted` |
| `api/test/requests.ts` | Create | int-test factories: customers with distinct mobiles, request rows with history, create bodies |
| `api/src/modules/requests/mappers.ts` (+ `mappers.test.ts`) | Create | selects, `toRequestRecord`, view contexts, `toCustomerViewOf`, `toProviderViewOf`, `toMailFacts` |
| `api/src/modules/requests/transitions.ts` (+ `transitions.test.ts`) | Create | `transitionOrThrow` (D-3) |
| `api/src/modules/requests/request.repo.ts`, `api/test/request-repo.int.test.ts` | Create | `lockUser`, `lockRequest`, `lockRequestById`, `loadMachine`, `nextRequestRef`, `applyStatus` |
| `api/src/modules/requests/requests.policies.ts`, `api/test/requests-policies.int.test.ts` | Create | `gatherCreateInputs`, `gatherEligibility` |
| `api/src/modules/requests/request-views.service.ts` | Create | load row → view |
| `api/src/modules/requests/request-mailer.service.ts` | Create | mail facts → notifications (never throws) |
| `api/test/matrix-http.ts`, `api/test/authz-matrix.int.test.ts`, `api/test/authz-matrix-requests.int.test.ts` | Create/Modify | D-11 |
| `api/test/world.ts`, `api/test/matrix-fixtures.ts` | Modify | `mintRequest`, 11 matrix rows |
| `api/src/modules/requests/customer-requests.{service,controller}.ts` | Create | eligibility, create, list, get, cancel |
| `api/src/modules/requests/provider-requests.{service,controller}.ts` | Create | inbox list, detail, accept, decline, complete, agreed price |
| `api/src/modules/requests/requests.module.ts`, `api/src/app.module.ts` | Create/Modify | wiring |
| `api/src/modules/requests/expiry.job.ts` | Create | D-10 run |
| `api/src/modules/requests/expiry.scheduler.ts` (+ test), `api/src/modules/requests/jobs.module.ts`, `api/test/jobs.int.test.ts` | Create | D-10 cron, `ENABLE_JOBS` |
| `api/test/requests-create.int.test.ts` | Create | A11 + eligibility + AC6 create rules |
| `api/test/requests-concurrency.int.test.ts` | Create | AC4 |
| `api/test/requests-customer.int.test.ts` | Create | F-12, F-13, AC6 cancel cut-off |
| `api/test/requests-provider.int.test.ts` | Create | F-17, F-18, F-19 price, AC3, AC7 counters |
| `api/test/requests-complete.int.test.ts` | Create | A16, AC6 completion date, AC7 review link |
| `api/test/requests-privacy.int.test.ts` | Create | AC1 privacy probe |
| `api/test/requests-expiry.int.test.ts` | Create | AC5 |
| `api/test/requests-mail-failure.int.test.ts` | Create | AC8 |
| `.env.example` (+ untracked `web/.env.local`) | Modify | default mock domains `reviews,admin` |

## Tasks

### T1 — Start tag, branch, decision record 011
- [x] done
**Files:** `docs/decisions/011-requests-api-details.md`
**Context:** CLAUDE.md "Changing an approved decision needs a record"; ARCH §3.4, §7.3, §7.4, §7.5, D6–D8, D18; decisions 004, 010; milestone M18 AC5, AC6.
**Do:**
1. `git tag m18-start && git switch -c m18-requests-api`
2. Create `docs/decisions/011-requests-api-details.md`:
```md
# 011 — Requests API: errors, locking, lists, emails, expiry job
Date: 2026-12-02 · Status: accepted · Milestone: M18

## Context
ARCHITECTURE §3.4 lists the request routes, §7.4 the transaction/lock/state-machine pattern and the expiry job, §7.3 the TransitionError mapping. The M08–M10 MSW handlers (which M18 must match) answer 200 for every route, return 409 `INVALID_TRANSITION` with `details.reason` **and** `details.status`, sweep expired requests on every read, and search the provider inbox only by what the provider may see. Milestone M18 AC6 expects "date tomorrow−1 → 400", but decision 004 made the booking window a 422 rule. The default throttle (300/min) is too small for one matrix file with every endpoint.

## Decision
1. **Module** `modules/requests` (mappers, transitions, repo, policies, views, mailer, two services, two controllers, expiry job + scheduler + jobs module). Request email templates in `infra/mail/templates/requests.ts`.
2. **Status codes:** every §3.4 route → 200.
3. **Transition errors:** `not_owner` → 404, `not_allowed_for_actor` → 403, others → 409 `INVALID_TRANSITION` with `details { reason, status }`. Agreed price outside Accepted → 409 `invalid_transition`.
4. **Date window:** decision 004 stands; an out-of-window date is 422 `date_out_of_window`, a malformed date 400. AC6's "400" is read as this.
5. **No sweep on read:** status changes to Expired only in the job (≤ 1 min); lapsed Pending requests are refused `expired` and show `canCancel: false` meanwhile.
6. **Locking:** create locks the customer's User row; transitions lock the request row by ref + owner (miss → 404); expiry locks by id and re-checks.
7. **Timestamps** come from the injected Clock on every write.
8. **Lists:** customer list in SQL (`updatedAt desc, ref desc`); provider inbox filtered/sorted in memory with contracts `matchesInboxSearch` / `compareInbox`, then the page is loaded.
9. **Emails** after commit, SPEC §8.6 subjects, short bodies; provider mails before acceptance name the customer as "First L." only; accepted mail has the provider's mobile and agreed price; completed mail has `{APP_ORIGIN}/requests/{ref}/review`; failures are logged, never thrown.
10. **Expiry job:** ≤ 200 oldest due rows per run, one transaction each, both parties emailed, then refresh tokens past `expiresAt` deleted. The minute cron runs only when `ENABLE_JOBS=true`, never overlaps itself.
11. **Matrix:** the `requests` rows run in their own file with a privacy probe (no emails or user ids in any 2xx body).
12. **BR-23:** a mobile sent with the first request is saved to the profile.
13. **Mixed mode:** until M19, S16 posts reviews to MSW while requests are real.

## Consequences
The real API and the MSW `requests` handlers give the same answers to the M07–M10 screens, except that an expired request flips up to one minute later on the real API. Concurrent creates can't exceed BR-33, and a request can't be accepted twice.
```
**Verify:** `git describe --tags --abbrev=0` → `m18-start`; `git branch --show-current` → `m18-requests-api`.
**Commit:** `git add docs/decisions/011-requests-api-details.md && git commit -m "docs: decision 011 requests API details (M18-T1)"`

---

### T2 — Add `@nestjs/schedule`
- [x] done
**Files:** `api/package.json`, `pnpm-lock.yaml`
**Context:** ARCH D7, D15 (`@nestjs/schedule` for expiry); D-10.
**Do:**
1. `pnpm --filter @fixit/api add @nestjs/schedule@^6`
2. Check it loads with Nest 11: `cd apps/api && node -e "const s=require('@nestjs/schedule'); console.log(typeof s.ScheduleModule.forRoot, typeof s.Cron, s.CronExpression.EVERY_MINUTE)" && cd ../..` → prints `function function * * * * *` (the last value may also print as `0 * * * * *`; both are fine). A peer-dependency error during install or anything else printed: **STOP** with a blocker.
**Verify:** `pnpm format && VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git add -A && git commit -m "chore(api): add @nestjs/schedule (M18-T2)"`

---

### T3 — Request email templates
- [x] done
**Files:** `api/src/infra/mail/templates/requests.ts`, `api/src/infra/mail/templates/requests.test.ts`
**Context:** SPEC §8.6 subjects (`New request {FX-2061}: {Service} on {Sat, 21 Nov}`, `{Business} accepted your request {FX-2061}`, `{Business} declined your request {FX-2061}`, `{Olivia M.} cancelled request {FX-2061}`, `Request {FX-2061} expired`, `How did {Business} do? Leave a review`); PRODUCT §8 (accepted with phone + agreed price, declined with reason, completed with review link), §6.3 privacy; PRODUCT A-11 phone format; D-9. Reuse `escapeHtml`, `firstName` (`templates/auth.ts`), `displayNameOf`, `formatInColombo`, `colomboStartOfDay` (contracts).
**Do:** create `api/src/infra/mail/templates/requests.ts`:
```ts
import { colomboStartOfDay, displayNameOf, formatInColombo, type TimeSlot } from '@fixit/contracts';
import type { MailMessage } from '../mail.service';
import { escapeHtml, firstName } from './auth';

/** What every request email may use. Loaded after commit by RequestMailer (D-9). */
export interface RequestMailFacts {
  ref: string;
  serviceName: string;
  preferredDate: string; // IsoDate (Colombo day)
  slot: TimeSlot;
  townName: string;
  expiresAt: Date;
  agreedPrice: number | null;
  reason: string | null;
  customer: { email: string; fullName: string };
  provider: { businessName: string; email: string; ownerName: string; mobile: string | null };
}

const SLOT: Record<TimeSlot, string> = { morning: 'Morning', afternoon: 'Afternoon', evening: 'Evening' };

/** `Sat, 21 Nov` (SPEC §8.6 subject). */
export const mailDay = (isoDate: string): string => formatInColombo(colomboStartOfDay(isoDate), 'EEE, d MMM');
/** `Sat, 21 Nov, 3:42 PM` (Colombo). */
export const mailDateTime = (instant: Date): string => formatInColombo(instant, 'EEE, d MMM, h:mm a');
/** `+94771234567` → `+94 77 123 4567` (PRODUCT A-11). */
export function mailPhone(e164: string): string {
  const d = e164.slice(3);
  return `+94 ${d.slice(0, 2)} ${d.slice(2, 5)} ${d.slice(5)}`;
}
/** `LKR 6,500`. */
export const mailLkr = (amount: number): string => `LKR ${amount.toLocaleString('en-US')}`;

interface MailLink {
  label: string;
  url: string;
}
function compose(to: string, subject: string, name: string, lines: string[], link: MailLink): MailMessage {
  return {
    to,
    subject,
    text: [`Hi ${name},`, '', ...lines, '', `${link.label}:`, link.url].join('\n'),
    html: [
      `<p>Hi ${escapeHtml(name)},</p>`,
      ...lines.map((l) => `<p>${escapeHtml(l)}</p>`),
      `<p><a href="${escapeHtml(link.url)}">${escapeHtml(link.label)}</a></p>`,
    ].join('\n'),
  };
}
const when = (f: RequestMailFacts): string => `${mailDay(f.preferredDate)} (${SLOT[f.slot]})`;

/** Provider: new request. Pending → the customer is "Olivia M." only (§6.3). */
export function newRequestMail(f: RequestMailFacts, url: string): MailMessage {
  return compose(
    f.provider.email,
    `New request ${f.ref}: ${f.serviceName} on ${mailDay(f.preferredDate)}`,
    firstName(f.provider.ownerName),
    [
      `${displayNameOf(f.customer.fullName)} asked for ${f.serviceName} on ${when(f)} in ${f.townName}.`,
      `Reply by ${mailDateTime(f.expiresAt)}, or the request expires.`,
    ],
    { label: 'Open the request', url },
  );
}

/** Customer: accepted, with the provider's mobile and the agreed price when set (PRODUCT §8). */
export function acceptedMail(f: RequestMailFacts, url: string): MailMessage {
  const lines = [`${f.provider.businessName} accepted your request for ${f.serviceName} on ${when(f)}.`];
  if (f.provider.mobile !== null) lines.push(`Their mobile number: ${mailPhone(f.provider.mobile)}`);
  if (f.agreedPrice !== null) lines.push(`Agreed price: ${mailLkr(f.agreedPrice)}`);
  lines.push('Contact them directly to arrange the details.');
  return compose(
    f.customer.email,
    `${f.provider.businessName} accepted your request ${f.ref}`,
    firstName(f.customer.fullName),
    lines,
    { label: 'See your request', url },
  );
}

/** Customer: declined, with the reason when given. */
export function declinedMail(f: RequestMailFacts, url: string): MailMessage {
  const lines = [`${f.provider.businessName} declined your request for ${f.serviceName} on ${when(f)}.`];
  if (f.reason !== null) lines.push(`Their reason: ${f.reason}`);
  lines.push('You can send a request to another provider.');
  return compose(
    f.customer.email,
    `${f.provider.businessName} declined your request ${f.ref}`,
    firstName(f.customer.fullName),
    lines,
    { label: 'See your request', url },
  );
}

/** Provider: the customer cancelled (name as "Olivia M.", reason when given). */
export function cancelledByCustomerMail(f: RequestMailFacts, url: string): MailMessage {
  const who = displayNameOf(f.customer.fullName);
  const lines = [`${who} cancelled their request for ${f.serviceName} on ${when(f)}.`];
  if (f.reason !== null) lines.push(`Their reason: ${f.reason}`);
  return compose(f.provider.email, `${who} cancelled request ${f.ref}`, firstName(f.provider.ownerName), lines, {
    label: 'See the request',
    url,
  });
}

/** Both parties: expired (A17). */
export function expiredMail(f: RequestMailFacts, to: 'customer' | 'provider', url: string): MailMessage {
  const subject = `Request ${f.ref} expired`;
  if (to === 'customer')
    return compose(
      f.customer.email,
      subject,
      firstName(f.customer.fullName),
      [
        `${f.provider.businessName} didn't reply in time, so your request for ${f.serviceName} on ${when(f)} expired.`,
        'You can send a request to another provider.',
      ],
      { label: 'See your request', url },
    );
  return compose(
    f.provider.email,
    subject,
    firstName(f.provider.ownerName),
    [
      `The request from ${displayNameOf(f.customer.fullName)} for ${f.serviceName} on ${when(f)} expired because it wasn't answered in time.`,
    ],
    { label: 'See the request', url },
  );
}

/** Customer: completed, with the review link (A16). */
export function completedMail(f: RequestMailFacts, reviewUrl: string): MailMessage {
  return compose(
    f.customer.email,
    `How did ${f.provider.businessName} do? Leave a review`,
    firstName(f.customer.fullName),
    [
      `${f.provider.businessName} marked your ${f.serviceName} job as completed.`,
      'Tell other customers how it went. You can leave a review for 30 days.',
    ],
    { label: 'Leave a review', url: reviewUrl },
  );
}
```
**Test:** create `api/src/infra/mail/templates/requests.test.ts`:
```ts
import { describe, expect, it } from 'vitest';
import {
  acceptedMail,
  cancelledByCustomerMail,
  completedMail,
  declinedMail,
  expiredMail,
  mailDateTime,
  mailDay,
  mailLkr,
  mailPhone,
  newRequestMail,
  type RequestMailFacts,
} from './requests';

const facts = (o: Partial<RequestMailFacts> = {}): RequestMailFacts => ({
  ref: 'FX-2061',
  serviceName: 'Leak repair',
  preferredDate: '2026-11-21',
  slot: 'morning',
  townName: 'Colombo',
  expiresAt: new Date('2026-11-20T10:12:00.000Z'), // 15:42 Colombo
  agreedPrice: null,
  reason: null,
  customer: { email: 'olivia@fixit.test', fullName: 'Olivia Martinez' },
  provider: { businessName: 'Bell & Sons Plumbing', email: 'marcus@fixit.test', ownerName: 'Marcus Bell', mobile: '+94771234567' },
  ...o,
});

describe('request mail formatters', () => {
  it('formats day, date-time, phone and money', () => {
    expect(mailDay('2026-11-21')).toBe('Sat, 21 Nov');
    expect(mailDateTime(new Date('2026-11-20T10:12:00.000Z'))).toBe('Fri, 20 Nov, 3:42 PM');
    expect(mailPhone('+94771234567')).toBe('+94 77 123 4567');
    expect(mailLkr(6500)).toBe('LKR 6,500');
  });
});

describe('request mails (SPEC §8.6)', () => {
  it('new request → provider; customer named "Olivia M." only', () => {
    const m = newRequestMail(facts(), 'http://x/dashboard/requests/FX-2061');
    expect(m.to).toBe('marcus@fixit.test');
    expect(m.subject).toBe('New request FX-2061: Leak repair on Sat, 21 Nov');
    expect(m.text).toContain('Hi Marcus,');
    expect(m.text).toContain('Olivia M. asked for Leak repair on Sat, 21 Nov (Morning) in Colombo.');
    expect(m.text).toContain('Reply by Fri, 20 Nov, 3:42 PM');
    expect(m.text).not.toContain('Martinez');
    expect(m.text).not.toContain('olivia@fixit.test');
    expect(m.text).toContain('http://x/dashboard/requests/FX-2061');
  });
  it('accepted → customer with phone and agreed price', () => {
    const m = acceptedMail(facts({ agreedPrice: 6500 }), 'http://x/requests/FX-2061');
    expect([m.to, m.subject]).toEqual(['olivia@fixit.test', 'Bell & Sons Plumbing accepted your request FX-2061']);
    expect(m.text).toContain('Their mobile number: +94 77 123 4567');
    expect(m.text).toContain('Agreed price: LKR 6,500');
    expect(m.html).toContain('Bell &amp; Sons Plumbing');
    expect(acceptedMail(facts(), 'u').text).not.toContain('Agreed price');
  });
  it('declined → customer with the reason when given', () => {
    const m = declinedMail(facts({ reason: 'Fully booked that week.' }), 'u');
    expect(m.subject).toBe('Bell & Sons Plumbing declined your request FX-2061');
    expect(m.text).toContain('Their reason: Fully booked that week.');
    expect(declinedMail(facts(), 'u').text).not.toContain('Their reason');
  });
  it('cancelled by customer → provider', () => {
    const m = cancelledByCustomerMail(facts({ reason: 'Fixed it myself.' }), 'u');
    expect([m.to, m.subject]).toEqual(['marcus@fixit.test', 'Olivia M. cancelled request FX-2061']);
    expect(m.text).toContain('Their reason: Fixed it myself.');
  });
  it('expired → one mail per party', () => {
    expect(expiredMail(facts(), 'customer', 'u')).toMatchObject({ to: 'olivia@fixit.test', subject: 'Request FX-2061 expired' });
    const p = expiredMail(facts(), 'provider', 'u');
    expect([p.to, p.subject]).toEqual(['marcus@fixit.test', 'Request FX-2061 expired']);
    expect(p.text).not.toContain('Martinez');
  });
  it('completed → customer with the review link', () => {
    const m = completedMail(facts(), 'http://x/requests/FX-2061/review');
    expect(m.subject).toBe('How did Bell & Sons Plumbing do? Leave a review');
    expect(m.text).toContain('http://x/requests/FX-2061/review');
  });
});
```
**Verify:** `VITEST_MAX_WORKERS=1 pnpm --filter @fixit/api test:unit -- src/infra/mail/templates/requests.test.ts` green. `pnpm format && VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git add -A && git commit -m "feat(api): request email templates (M18-T3)"`

---

### T4 — `NotificationsService`: request events
- [x] done
**Files:** `api/src/modules/notifications/notifications.service.ts`, `api/src/modules/notifications/notifications.service.test.ts`
**Context:** ARCH §7.8 (one method per SPEC §8.6 event, after commit, never throws); D-9; existing `safeSend`.
**Do:**
1. In `notifications.service.ts`, add this import below the `provider` template import:
```ts
import {
  acceptedMail,
  cancelledByCustomerMail,
  completedMail,
  declinedMail,
  expiredMail,
  newRequestMail,
  type RequestMailFacts,
} from '../../infra/mail/templates/requests';
```
2. Add these methods after `badgeRemoved` (before `private link`):
```ts
  /** A11: the provider gets the new request (S22 link). */
  async newRequest(f: RequestMailFacts): Promise<void> {
    await this.safeSend('request_new', newRequestMail(f, this.page(`/dashboard/requests/${f.ref}`)));
  }

  /** A13: the customer, with the provider's mobile and agreed price. */
  async requestAccepted(f: RequestMailFacts): Promise<void> {
    await this.safeSend('request_accepted', acceptedMail(f, this.page(`/requests/${f.ref}`)));
  }

  /** A14: the customer, with the reason when given. */
  async requestDeclined(f: RequestMailFacts): Promise<void> {
    await this.safeSend('request_declined', declinedMail(f, this.page(`/requests/${f.ref}`)));
  }

  /** A12: the provider. */
  async requestCancelledByCustomer(f: RequestMailFacts): Promise<void> {
    await this.safeSend(
      'request_cancelled',
      cancelledByCustomerMail(f, this.page(`/dashboard/requests/${f.ref}`)),
    );
  }

  /** A17: both parties. */
  async requestExpired(f: RequestMailFacts): Promise<void> {
    await this.safeSend('request_expired', expiredMail(f, 'customer', this.page(`/requests/${f.ref}`)));
    await this.safeSend(
      'request_expired',
      expiredMail(f, 'provider', this.page(`/dashboard/requests/${f.ref}`)),
    );
  }

  /** A16: the customer, with `{APP_ORIGIN}/requests/{ref}/review`. */
  async requestCompleted(f: RequestMailFacts): Promise<void> {
    await this.safeSend('request_completed', completedMail(f, this.page(`/requests/${f.ref}/review`)));
  }

  private page(path: string): string {
    return new URL(path, this.env.APP_ORIGIN).toString();
  }
```
**Test:** in `notifications.service.test.ts`:
1. Add the import `import type { RequestMailFacts } from '../../infra/mail/templates/requests';`
2. Below `const user = …`, add:
```ts
const facts: RequestMailFacts = {
  ref: 'FX-2061',
  serviceName: 'Leak repair',
  preferredDate: '2026-11-21',
  slot: 'morning',
  townName: 'Colombo',
  expiresAt: new Date('2026-11-20T10:12:00.000Z'),
  agreedPrice: 6500,
  reason: null,
  customer: { email: 'olivia@x.test', fullName: 'Olivia Martinez' },
  provider: { businessName: 'Bell & Sons Plumbing', email: 'marcus@x.test', ownerName: 'Marcus Bell', mobile: '+94771234567' },
};
```
3. Add inside the `describe`:
```ts
  it('request mails go to the right party with APP_ORIGIN links (D-9)', async () => {
    const mail = new MemoryMailService();
    const n = new NotificationsService(mail, testEnv());
    await n.newRequest(facts);
    expect(mail.last()).toMatchObject({ to: 'marcus@x.test' });
    expect(mail.last()?.text).toContain('http://localhost:5173/dashboard/requests/FX-2061');
    await n.requestAccepted(facts);
    expect(mail.last()).toMatchObject({ to: 'olivia@x.test', subject: 'Bell & Sons Plumbing accepted your request FX-2061' });
    expect(mail.last()?.text).toContain('http://localhost:5173/requests/FX-2061');
    await n.requestDeclined(facts);
    expect(mail.last()?.to).toBe('olivia@x.test');
    await n.requestCancelledByCustomer(facts);
    expect(mail.last()?.to).toBe('marcus@x.test');
    await n.requestCompleted(facts);
    expect(mail.last()?.text).toContain('http://localhost:5173/requests/FX-2061/review');
    mail.clear();
    await n.requestExpired(facts);
    expect(mail.outbox.map((m) => m.to)).toEqual(['olivia@x.test', 'marcus@x.test']);
  });
  it('request mails never throw when the transport fails (D8)', async () => {
    await expect(new NotificationsService(new FailingMail(), testEnv()).requestExpired(facts)).resolves.toBeUndefined();
  });
```
**Verify:** `VITEST_MAX_WORKERS=1 pnpm --filter @fixit/api test:unit -- src/modules/notifications` green. `pnpm format && VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git commit -am "feat(api): notifications for request events (M18-T4)"`

---

### T5 — Integration-test factories for requests
- [x] done
**Files:** `api/test/requests.ts`
**Context:** ARCH §9.2 (factories per file); existing `api/test/providers.ts` (`createListing`, `authAs`, `seedProviderCatalog`), `api/test/auth-helpers.ts` (`createUser`); contracts `expiresAt`, `colomboToday`, `addDays`. Distinct mobiles per persona make the AC1 privacy probe meaningful (`createListing` defaults every owner to `+94771234567`).
**Do:** create `api/test/requests.ts`:
```ts
import type { PrismaClient, RequestStatus } from '@prisma/client';
import { addDays, colomboToday, expiresAt as expiryFor } from '@fixit/contracts';
import { TEST_NOW } from './app';
import { createUser } from './auth-helpers';
import { authAs } from './providers';

/** 2026-11-22: the Colombo day of TEST_NOW. */
export const TODAY = colomboToday(TEST_NOW);
export const day = (n: number): string => addDays(TODAY, n);
const HOUR = 3_600_000;
export const hoursBefore = (h: number): Date => new Date(TEST_NOW.getTime() - h * HOUR);

let mobileSeq = 0;
/** A different valid E.164 mobile on every call (+9477xxxxxxx). */
export function nextMobile(): string {
  mobileSeq += 1;
  return `+9477${String(1_000_000 + mobileSeq).slice(-7)}`;
}

export interface Customer {
  id: string;
  email: string;
  fullName: string;
  mobile: string; // '' when created without one
  auth: { Authorization: string };
}
export async function createCustomer(
  prisma: PrismaClient,
  o: { fullName?: string; mobile?: string | null; confirmed?: boolean } = {},
): Promise<Customer> {
  const mobile = o.mobile === undefined ? nextMobile() : o.mobile;
  const u = await createUser(prisma, {
    fullName: o.fullName ?? 'Olivia Martinez',
    mobile,
    ...(o.confirmed === undefined ? {} : { confirmed: o.confirmed }),
  });
  return { id: u.id, email: u.email, fullName: u.fullName, mobile: u.mobile ?? '', auth: authAs(u.id) };
}

export const PRIVATE_ADDRESS_1 = '42 Private Lane, Colombo 05';
export const PRIVATE_ADDRESS_2 = 'Flat 3B';

export interface SeedRequestOptions {
  customer: { id: string; mobile: string };
  provider: { providerId: string; userId: string };
  status?: RequestStatus;
  preferredDate?: string; // default day(3)
  createdAt?: Date; // default 1 h before TEST_NOW
  agreedPrice?: number | null;
  reason?: string | null;
}
let refSeq = 7000;
/** A request row with a consistent history (pending → …), like the fixtures. Limits are not checked. */
export async function seedRequest(prisma: PrismaClient, o: SeedRequestOptions): Promise<{ id: string; ref: string }> {
  refSeq += 1;
  const status = o.status ?? 'pending';
  const createdAt = o.createdAt ?? hoursBefore(1);
  const preferredDate = o.preferredDate ?? day(3);
  const later = new Date(createdAt.getTime() + HOUR / 2);
  type Step = { status: RequestStatus; actor: 'customer' | 'provider' | 'system'; actorUserId: string | null; at: Date };
  const steps: Step[] = [{ status: 'pending', actor: 'customer', actorUserId: o.customer.id, at: createdAt }];
  if (status === 'accepted' || status === 'completed')
    steps.push({ status: 'accepted', actor: 'provider', actorUserId: o.provider.userId, at: later });
  if (status === 'completed')
    steps.push({ status: 'completed', actor: 'provider', actorUserId: o.provider.userId, at: new Date(later.getTime() + HOUR) });
  if (status === 'declined') steps.push({ status, actor: 'provider', actorUserId: o.provider.userId, at: later });
  if (status === 'cancelled') steps.push({ status, actor: 'customer', actorUserId: o.customer.id, at: later });
  if (status === 'expired') steps.push({ status, actor: 'system', actorUserId: null, at: later });
  const last = steps[steps.length - 1] ?? steps[0];
  const closed = status !== 'pending' && status !== 'accepted';
  const row = await prisma.serviceRequest.create({
    data: {
      ref: `FX-${String(refSeq)}`,
      customerId: o.customer.id,
      providerId: o.provider.providerId,
      serviceName: 'Leak repair',
      servicePrice: 2500,
      serviceUnit: 'per_hour',
      preferredDate: new Date(`${preferredDate}T00:00:00.000Z`),
      slot: 'morning',
      townId: 'colombo',
      addressLine1: PRIVATE_ADDRESS_1,
      addressLine2: PRIVATE_ADDRESS_2,
      description: 'Kitchen tap is leaking under the sink.',
      customerMobile: o.customer.mobile,
      agreedPrice: o.agreedPrice ?? null,
      status,
      reason: o.reason ?? null,
      closedBy: closed ? (last?.actor ?? null) : null,
      expiresAt: expiryFor(createdAt, preferredDate),
      completedAt: status === 'completed' ? (last?.at ?? null) : null,
      createdAt,
      updatedAt: last?.at ?? createdAt,
      events: {
        create: steps.map((s) => ({
          status: s.status,
          actor: s.actor,
          actorUserId: s.actorUserId,
          reason: s.status === status ? (o.reason ?? null) : null,
          at: s.at,
        })),
      },
    },
    select: { id: true, ref: true },
  });
  return row;
}

/** A valid POST /me/requests body for the listing's first service. */
export async function createBody(
  prisma: PrismaClient,
  providerId: string,
  o: Record<string, unknown> = {},
): Promise<Record<string, unknown>> {
  const s = await prisma.service.findFirstOrThrow({ where: { providerId }, select: { id: true } });
  return {
    providerId,
    serviceId: s.id,
    preferredDate: day(3),
    slot: 'morning',
    townId: 'colombo',
    addressLine1: '42 Galle Road, Colombo 03',
    description: 'Kitchen tap is leaking under the sink.',
    ...o,
  };
}
```
   If TypeScript says `last` can't be undefined (no `noUncheckedIndexedAccess`), drop the `?? steps[0]` and the `?.`/`??` fallbacks on `last` (smallest change that compiles).
**Test:** none (test helper; exercised from T8 on).
**Verify:** `pnpm --filter @fixit/api typecheck && pnpm --filter @fixit/api lint` green. `pnpm format && VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git add -A && git commit -m "test(api): request factories for integration tests (M18-T5)"`

---

### T6 — Mappers: row → `RequestRecord`, view contexts, mail facts
- [x] done
**Files:** `api/src/modules/requests/mappers.ts`, `api/src/modules/requests/mappers.test.ts`
**Context:** ARCH §2.9 projections, D18; milestone note "the mapper builds a `RequestRecord` and nothing else" (views come from contracts `toCustomerView` / `toProviderView`); the MSW `customerViewOf` / `providerViewOf` (`web/src/mocks/lib/requests.ts`) gather the same contexts; `LISTED_WHERE` (`api/src/modules/catalog/listed.repo.ts`) = BR-01; `photoUrlOf` (`providers/mappers.ts`); `fromPrismaIcon`; `RequestMailFacts` (T3).
**Do:** create `api/src/modules/requests/mappers.ts`:
```ts
import type { Prisma } from '@prisma/client';
import {
  displayNameOf,
  toCustomerView,
  toProviderView,
  type CustomerRequestView,
  type CustomerViewContext,
  type ProviderRequestView,
  type ProviderViewContext,
  type RequestRecord,
} from '@fixit/contracts';
import type { RequestMailFacts } from '../../infra/mail/templates/requests';
import { fromPrismaIcon } from '../../infra/prisma/enum-map';
import { photoUrlOf } from '../providers/mappers';

/** 'YYYY-MM-DD' of a @db.Date column (Prisma returns UTC midnight). */
export const isoDateOf = (d: Date): string => d.toISOString().slice(0, 10);
/** A Colombo calendar day as the value Prisma stores in a @db.Date column. */
export const toDateColumn = (isoDate: string): Date => new Date(`${isoDate}T00:00:00.000Z`);

export const REQUEST_SELECT = {
  id: true,
  ref: true,
  customerId: true,
  providerId: true,
  serviceId: true,
  serviceName: true,
  servicePrice: true,
  serviceUnit: true,
  preferredDate: true,
  slot: true,
  townId: true,
  addressLine1: true,
  addressLine2: true,
  description: true,
  customerMobile: true,
  agreedPrice: true,
  status: true,
  reason: true,
  closedBy: true,
  expiresAt: true,
  completedAt: true,
  createdAt: true,
  updatedAt: true,
  events: {
    select: { status: true, at: true, actor: true, actorUserId: true, reason: true },
    orderBy: [{ at: 'asc' as const }, { id: 'asc' as const }],
  },
  town: { select: { id: true, name: true } },
  customer: { select: { fullName: true } },
  provider: {
    select: {
      id: true,
      userId: true,
      businessName: true,
      photoKey: true,
      verificationStatus: true,
      ratingAvg: true,
      reviewCount: true,
      onboardingComplete: true,
      publishedAt: true,
      categoryId: true,
      baseTownId: true,
      startingPrice: true,
      startingUnit: true,
      category: { select: { id: true, icon: true } },
      user: { select: { mobile: true, status: true } },
    },
  },
  review: {
    select: {
      id: true,
      rating: true,
      text: true,
      createdAt: true,
      visibility: true,
      author: { select: { fullName: true } },
    },
  },
} satisfies Prisma.ServiceRequestSelect;
export type RequestRow = Prisma.ServiceRequestGetPayload<{ select: typeof REQUEST_SELECT }>;

/** BR-01 on a loaded row: the same predicate as LISTED_WHERE (catalog/listed.repo.ts). */
export function isListedRow(p: RequestRow['provider']): boolean {
  return (
    p.onboardingComplete &&
    p.publishedAt !== null &&
    p.user.status === 'active' &&
    p.businessName !== null &&
    p.categoryId !== null &&
    p.baseTownId !== null &&
    p.startingPrice !== null &&
    p.startingUnit !== null
  );
}

/** The storage-neutral record the contracts projections take. Nothing else (D18). */
export function toRequestRecord(r: RequestRow): RequestRecord {
  return {
    id: r.id,
    ref: r.ref,
    customerId: r.customerId,
    providerId: r.providerId,
    providerUserId: r.provider.userId,
    serviceId: r.serviceId,
    service: { name: r.serviceName, price: r.servicePrice, unit: r.serviceUnit },
    preferredDate: isoDateOf(r.preferredDate),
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
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
    expiresAt: r.expiresAt.toISOString(),
    completedAt: r.completedAt?.toISOString() ?? null,
    events: r.events.map((e) => ({
      status: e.status,
      at: e.at.toISOString(),
      actor: e.actor,
      actorUserId: e.actorUserId,
      reason: e.reason,
    })),
  };
}

/** What toCustomerView needs besides the record (= mock customerViewOf). */
export function customerContextOf(r: RequestRow): CustomerViewContext {
  const p = r.provider;
  // A request is only ever created for a published listing, which always has a category.
  if (p.category === null) throw new Error(`Request ${r.ref}: provider ${p.id} has no category`);
  return {
    provider: {
      id: p.id,
      categoryId: p.category.id,
      businessName: p.businessName ?? '',
      photoUrl: p.photoKey === null ? null : photoUrlOf(p.photoKey),
      categoryIcon: fromPrismaIcon(p.category.icon),
      verified: p.verificationStatus === 'verified',
      rating: p.reviewCount > 0 ? p.ratingAvg : null, // BR-27
      reviewCount: p.reviewCount,
      listed: isListedRow(p),
      mobile: p.user.mobile, // the projection hides it unless accepted | completed (§6.3)
    },
    town: { id: r.town.id, name: r.town.name },
    ownReview:
      r.review === null
        ? null
        : {
            id: r.review.id,
            rating: r.review.rating,
            text: r.review.text,
            createdAt: r.review.createdAt.toISOString(),
            visibility: r.review.visibility,
          },
  };
}

/** What toProviderView needs besides the record (= mock providerViewOf). */
export function providerContextOf(r: RequestRow): ProviderViewContext {
  const v = r.review;
  return {
    customer: { fullName: r.customer.fullName }, // the projection reveals it only when accepted | completed
    town: { id: r.town.id, name: r.town.name },
    review:
      v !== null && v.visibility === 'visible'
        ? { id: v.id, rating: v.rating, authorDisplayName: displayNameOf(v.author.fullName) }
        : null,
    reviewed: v !== null,
  };
}

export const toCustomerViewOf = (r: RequestRow, now: Date): CustomerRequestView =>
  toCustomerView(toRequestRecord(r), customerContextOf(r), now);
export const toProviderViewOf = (r: RequestRow, now: Date): ProviderRequestView =>
  toProviderView(toRequestRecord(r), providerContextOf(r), now);

export const MAIL_SELECT = {
  ref: true,
  serviceName: true,
  preferredDate: true,
  slot: true,
  expiresAt: true,
  agreedPrice: true,
  reason: true,
  town: { select: { name: true } },
  customer: { select: { email: true, fullName: true } },
  provider: {
    select: { businessName: true, user: { select: { email: true, fullName: true, mobile: true } } },
  },
} satisfies Prisma.ServiceRequestSelect;
export type MailRow = Prisma.ServiceRequestGetPayload<{ select: typeof MAIL_SELECT }>;

export function toMailFacts(r: MailRow): RequestMailFacts {
  return {
    ref: r.ref,
    serviceName: r.serviceName,
    preferredDate: isoDateOf(r.preferredDate),
    slot: r.slot,
    townName: r.town.name,
    expiresAt: r.expiresAt,
    agreedPrice: r.agreedPrice,
    reason: r.reason,
    customer: { email: r.customer.email, fullName: r.customer.fullName },
    provider: {
      businessName: r.provider.businessName ?? '',
      email: r.provider.user.email,
      ownerName: r.provider.user.fullName,
      mobile: r.provider.user.mobile,
    },
  };
}
```
**Test:** create `api/src/modules/requests/mappers.test.ts`:
```ts
import { CustomerRequestView, ProviderRequestView } from '@fixit/contracts';
import { describe, expect, it } from 'vitest';
import { isListedRow, toCustomerViewOf, toDateColumn, toProviderViewOf, toRequestRecord, type RequestRow } from './mappers';

const NOW = new Date('2026-11-22T04:30:00.000Z');
const row = (o: Partial<RequestRow> = {}): RequestRow => ({
  id: 'r1',
  ref: 'FX-2061',
  customerId: 'u-olivia',
  providerId: 'p01',
  serviceId: 's1',
  serviceName: 'Leak repair',
  servicePrice: 2500,
  serviceUnit: 'per_hour',
  preferredDate: new Date('2026-11-25T00:00:00.000Z'),
  slot: 'morning',
  townId: 'colombo',
  addressLine1: '42 Private Lane',
  addressLine2: null,
  description: 'Kitchen tap is leaking under the sink.',
  customerMobile: '+94770000001',
  agreedPrice: null,
  status: 'pending',
  reason: null,
  closedBy: null,
  expiresAt: new Date('2026-11-24T18:30:00.000Z'),
  completedAt: null,
  createdAt: new Date('2026-11-22T03:30:00.000Z'),
  updatedAt: new Date('2026-11-22T03:30:00.000Z'),
  events: [
    { status: 'pending', at: new Date('2026-11-22T03:30:00.000Z'), actor: 'customer', actorUserId: 'u-olivia', reason: null },
  ],
  town: { id: 'colombo', name: 'Colombo' },
  customer: { fullName: 'Olivia Martinez' },
  provider: {
    id: 'p01',
    userId: 'u-marcus',
    businessName: 'Bell & Sons Plumbing',
    photoKey: 'abc.png',
    verificationStatus: 'verified',
    ratingAvg: 4.8,
    reviewCount: 12,
    onboardingComplete: true,
    publishedAt: new Date('2026-01-01T00:00:00.000Z'),
    categoryId: 'plumbing',
    baseTownId: 'colombo',
    startingPrice: 2500,
    startingUnit: 'per_hour',
    category: { id: 'plumbing', icon: 'spray_can' },
    user: { mobile: '+94770000002', status: 'active' },
  },
  review: null,
  ...o,
});

describe('requests mappers', () => {
  it('toRequestRecord: ISO strings, Colombo day, events in order', () => {
    const r = toRequestRecord(row());
    expect(r.preferredDate).toBe('2026-11-25');
    expect(r.providerUserId).toBe('u-marcus');
    expect(r.service).toEqual({ name: 'Leak repair', price: 2500, unit: 'per_hour' });
    expect(r.events).toEqual([{ status: 'pending', at: '2026-11-22T03:30:00.000Z', actor: 'customer', actorUserId: 'u-olivia', reason: null }]);
    expect(toDateColumn('2026-11-25').toISOString()).toBe('2026-11-25T00:00:00.000Z');
  });
  it('customer view: icon mapped, photo url, provider mobile hidden while pending', () => {
    const v = CustomerRequestView.parse(toCustomerViewOf(row(), NOW));
    expect(v.provider).toMatchObject({ categoryIcon: 'spray-can', photoUrl: '/api/files/photos/abc.png', listed: true, mobile: null });
    expect(CustomerRequestView.parse(toCustomerViewOf(row({ status: 'accepted' }), NOW)).provider.mobile).toBe('+94770000002');
  });
  it('provider view: contact hidden while pending, revealed when accepted', () => {
    expect(ProviderRequestView.parse(toProviderViewOf(row(), NOW)).customer).toEqual({ revealed: false, displayName: 'Olivia M.' });
    expect(ProviderRequestView.parse(toProviderViewOf(row({ status: 'accepted' }), NOW)).customer).toMatchObject({
      revealed: true,
      fullName: 'Olivia Martinez',
      mobile: '+94770000001',
    });
  });
  it('provider view: only a visible review is shown, but any review counts as reviewed', () => {
    const review = { id: 'v1', rating: 5, text: 'Great work, fixed quickly.', createdAt: NOW, visibility: 'hidden' as const, author: { fullName: 'Olivia Martinez' } };
    const v = toProviderViewOf(row({ status: 'completed', completedAt: NOW, review }), NOW);
    expect(v.review).toBeNull();
    expect(v.reviewDeadline).toBeNull();
  });
  it('isListedRow: suspended owner or unpublished → false', () => {
    const p = row().provider;
    expect(isListedRow(p)).toBe(true);
    expect(isListedRow({ ...p, user: { ...p.user, status: 'suspended' } })).toBe(false);
    expect(isListedRow({ ...p, publishedAt: null })).toBe(false);
  });
});
```
**Verify:** `VITEST_MAX_WORKERS=1 pnpm --filter @fixit/api test:unit -- src/modules/requests/mappers.test.ts` green. `pnpm format && VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git add -A && git commit -m "feat(api): request mappers to RequestRecord and view contexts (M18-T6)"`

---

### T7 — `transitionOrThrow`
- [x] done
**Files:** `api/src/modules/requests/transitions.ts`, `api/src/modules/requests/transitions.test.ts`
**Context:** CLAUDE.md "status changes only through `assertTransition()`"; ARCH §7.3 mapping; D-3; MSW `transitionOr409` (`web/src/mocks/lib/requests.ts`).
**Do:** create `api/src/modules/requests/transitions.ts`:
```ts
import {
  assertTransition,
  TransitionError,
  type MachineActor,
  type MachineRequest,
  type RequestStatus,
  type TransitionInput,
} from '@fixit/contracts';
import { AppError } from '../../common/errors/app-error';

/** assertTransition, with refusals as the mocks answer them (D-3): not_owner 404, not_allowed_for_actor 403, else 409 { reason, status }. */
export function transitionOrThrow(
  req: MachineRequest,
  to: RequestStatus,
  actor: MachineActor,
  now: Date,
  input: TransitionInput = {},
): void {
  try {
    assertTransition(req, to, actor, now, input);
  } catch (e) {
    if (!(e instanceof TransitionError)) throw e;
    if (e.reason === 'not_owner') throw AppError.notFound('Request');
    if (e.reason === 'not_allowed_for_actor') throw AppError.forbidden();
    throw AppError.transition(e.reason, req.status);
  }
}
```
**Test:** create `api/src/modules/requests/transitions.test.ts`:
```ts
import type { MachineRequest } from '@fixit/contracts';
import { describe, expect, it } from 'vitest';
import { AppError } from '../../common/errors/app-error';
import { transitionOrThrow } from './transitions';

const NOW = new Date('2026-11-22T04:30:00.000Z');
const req = (o: Partial<MachineRequest> = {}): MachineRequest => ({
  status: 'pending',
  customerId: 'c',
  providerUserId: 'p',
  preferredDate: '2026-11-25',
  expiresAt: new Date('2026-11-24T18:30:00.000Z'),
  ...o,
});
function refusal(fn: () => void): AppError {
  try {
    fn();
  } catch (e) {
    if (e instanceof AppError) return e;
    throw e;
  }
  throw new Error('expected an AppError');
}

describe('transitionOrThrow (D-3)', () => {
  it('allowed → no throw', () => {
    expect(() => transitionOrThrow(req(), 'accepted', { kind: 'provider', userId: 'p' }, NOW)).not.toThrow();
  });
  it('not_owner → 404', () => {
    expect(refusal(() => transitionOrThrow(req(), 'accepted', { kind: 'provider', userId: 'x' }, NOW)).status).toBe(404);
  });
  it('not_allowed_for_actor → 403', () => {
    expect(refusal(() => transitionOrThrow(req(), 'accepted', { kind: 'customer', userId: 'c' }, NOW)).status).toBe(403);
  });
  it('other reasons → 409 INVALID_TRANSITION with reason and current status', () => {
    const e = refusal(() =>
      transitionOrThrow(req({ status: 'accepted', preferredDate: '2026-11-22' }), 'cancelled', { kind: 'customer', userId: 'c' }, NOW),
    );
    expect([e.status, e.code]).toEqual([409, 'INVALID_TRANSITION']);
    expect(e.extra.details).toEqual({ reason: 'past_cancel_deadline', status: 'accepted' });
    const twice = refusal(() => transitionOrThrow(req({ status: 'accepted' }), 'accepted', { kind: 'provider', userId: 'p' }, NOW));
    expect(twice.extra.details).toEqual({ reason: 'invalid_transition', status: 'accepted' });
  });
});
```
**Verify:** `VITEST_MAX_WORKERS=1 pnpm --filter @fixit/api test:unit -- src/modules/requests/transitions.test.ts` green. `pnpm format && VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git add -A && git commit -m "feat(api): transitionOrThrow maps state-machine refusals (M18-T7)"`

---

### T8 — `request.repo.ts`: locks, sequence, machine, status write
- [x] done
**Files:** `api/src/modules/requests/request.repo.ts`, `api/test/request-repo.int.test.ts`
**Context:** ARCH §7.4 (lock + `assertTransition` + event in one transaction), §7.5 (`nextval('request_ref_seq')` → `FX-n`); D-6, D-7; MSW `applyTransition` (status, closedBy, reason, completedAt, updatedAt, event) in `web/src/mocks/lib/requests.ts`; `lockProvider` style in `providers/provider.repo.ts`.
**Do:** create `api/src/modules/requests/request.repo.ts`:
```ts
import type { Prisma } from '@prisma/client';
import { RequestRef, type MachineRequest, type RequestActor, type RequestStatus } from '@fixit/contracts';
import { isoDateOf } from './mappers';

/** Interactive-transaction client; services and policies use this alias so they never import @prisma/client. */
export type Tx = Prisma.TransactionClient;
export type RequestOwner = { customerId: string } | { providerId: string };

/** A11 (ARCH §7.4): serialises a customer's creates so the BR-33 counts can't race. */
export async function lockUser(tx: Tx, userId: string): Promise<void> {
  await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${userId} FOR UPDATE`;
}

/** Locks "my" request by ref. Another owner's, unknown or malformed ref → null (the caller answers 404, D4). */
export async function lockRequest(tx: Tx, ref: string, owner: RequestOwner): Promise<string | null> {
  if (!RequestRef.safeParse(ref).success) return null;
  const rows =
    'customerId' in owner
      ? await tx.$queryRaw<{ id: string }[]>`
          SELECT id FROM "ServiceRequest" WHERE ref = ${ref} AND "customerId" = ${owner.customerId} FOR UPDATE`
      : await tx.$queryRaw<{ id: string }[]>`
          SELECT id FROM "ServiceRequest" WHERE ref = ${ref} AND "providerId" = ${owner.providerId} FOR UPDATE`;
  return rows[0]?.id ?? null;
}

/** Expiry job: lock a known row. */
export async function lockRequestById(tx: Tx, id: string): Promise<void> {
  await tx.$queryRaw`SELECT id FROM "ServiceRequest" WHERE id = ${id} FOR UPDATE`;
}

/** The state-machine input, read after the lock so it is the committed state. */
export async function loadMachine(tx: Tx, id: string): Promise<MachineRequest> {
  const r = await tx.serviceRequest.findUniqueOrThrow({
    where: { id },
    select: {
      status: true,
      customerId: true,
      preferredDate: true,
      expiresAt: true,
      provider: { select: { userId: true } },
    },
  });
  return {
    status: r.status,
    customerId: r.customerId,
    providerUserId: r.provider.userId,
    preferredDate: isoDateOf(r.preferredDate),
    expiresAt: r.expiresAt,
  };
}

/** ARCH §7.5: FX-{nextval}. Gaps after a rollback are fine. */
export async function nextRequestRef(tx: Tx): Promise<string> {
  const [row] = await tx.$queryRaw<{ n: number }[]>`SELECT nextval('request_ref_seq')::int AS n`;
  if (row === undefined) throw new Error('request_ref_seq returned no row');
  return `FX-${String(row.n)}`;
}

export interface StatusChange {
  to: Exclude<RequestStatus, 'pending'>;
  actor: RequestActor;
  actorUserId: string | null;
  now: Date;
  reason?: string | null; // declined / cancelled
  agreedPrice?: number | null; // undefined = unchanged
}

/** Writes an already-checked transition and its history row (= mock applyTransition). Call inside the locking transaction. */
export async function applyStatus(tx: Tx, id: string, c: StatusChange): Promise<void> {
  const reason = c.reason ?? null;
  await tx.serviceRequest.update({
    where: { id },
    data: {
      status: c.to,
      updatedAt: c.now, // D-7
      ...(c.to === 'accepted' ? {} : { closedBy: c.actor }),
      ...(c.to === 'declined' || c.to === 'cancelled' ? { reason } : {}),
      ...(c.to === 'completed' ? { completedAt: c.now } : {}),
      ...(c.agreedPrice === undefined ? {} : { agreedPrice: c.agreedPrice }),
    },
  });
  await tx.requestStatusEvent.create({
    data: { requestId: id, status: c.to, actor: c.actor, actorUserId: c.actorUserId, reason, at: c.now },
  });
}
```
**Test:** create `api/test/request-repo.int.test.ts`:
```ts
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { applyStatus, loadMachine, lockRequest, nextRequestRef } from '../src/modules/requests/request.repo';
import { createTestApp, TEST_NOW, type TestHarness } from './app';
import { resetDb } from './db';
import { createListing, seedProviderCatalog } from './providers';
import { createCustomer, day, seedRequest } from './requests';

let h: TestHarness;
beforeAll(async () => {
  h = await createTestApp();
  await resetDb(h.prisma);
  await seedProviderCatalog(h.prisma);
});
afterAll(async () => {
  await h.close();
});

describe('request.repo', () => {
  it('nextRequestRef counts from FX-2062 (ARCH §7.5)', async () => {
    const refs = await h.prisma.$transaction(async (tx) => [await nextRequestRef(tx), await nextRequestRef(tx)]);
    expect(refs).toEqual(['FX-2062', 'FX-2063']);
  });
  it('lockRequest finds a request only for its own customer or provider', async () => {
    const l = await createListing(h.prisma);
    const other = await createListing(h.prisma);
    const c = await createCustomer(h.prisma);
    const r = await seedRequest(h.prisma, { customer: c, provider: l });
    const found = await h.prisma.$transaction(async (tx) => [
      await lockRequest(tx, r.ref, { customerId: c.id }),
      await lockRequest(tx, r.ref, { providerId: l.providerId }),
      await lockRequest(tx, r.ref, { customerId: l.userId }),
      await lockRequest(tx, r.ref, { providerId: other.providerId }),
      await lockRequest(tx, 'not-a-ref', { customerId: c.id }),
    ]);
    expect(found).toEqual([r.id, r.id, null, null, null]);
  });
  it('loadMachine reads the state-machine fields', async () => {
    const l = await createListing(h.prisma);
    const c = await createCustomer(h.prisma);
    const r = await seedRequest(h.prisma, { customer: c, provider: l, preferredDate: day(3) });
    const m = await h.prisma.$transaction((tx) => loadMachine(tx, r.id));
    expect(m).toMatchObject({ status: 'pending', customerId: c.id, providerUserId: l.userId, preferredDate: day(3) });
  });
  it('applyStatus writes status, closedBy, reason, timestamps and one event', async () => {
    const l = await createListing(h.prisma);
    const c = await createCustomer(h.prisma);
    const r = await seedRequest(h.prisma, { customer: c, provider: l, status: 'accepted', preferredDate: day(0) });
    await h.prisma.$transaction((tx) =>
      applyStatus(tx, r.id, { to: 'completed', actor: 'provider', actorUserId: l.userId, now: TEST_NOW, agreedPrice: 7000 }),
    );
    const row = await h.prisma.serviceRequest.findUniqueOrThrow({
      where: { id: r.id },
      include: { events: { orderBy: { at: 'asc' } } },
    });
    expect(row).toMatchObject({ status: 'completed', closedBy: 'provider', agreedPrice: 7000, reason: null });
    expect(row.completedAt?.toISOString()).toBe(TEST_NOW.toISOString());
    expect(row.updatedAt.toISOString()).toBe(TEST_NOW.toISOString());
    expect(row.events.map((e) => [e.status, e.actor, e.actorUserId])).toEqual([
      ['pending', 'customer', c.id],
      ['accepted', 'provider', l.userId],
      ['completed', 'provider', l.userId],
    ]);
  });
});
```
**Verify:** `VITEST_MAX_WORKERS=1 pnpm --filter @fixit/api test:int -- test/request-repo.int.test.ts` green. `pnpm format && VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git add -A && git commit -m "feat(api): request locks, ref sequence and status writes (M18-T8)"`

---

### T9 — `requests.policies.ts`: create and eligibility inputs
- [x] done
**Files:** `api/src/modules/requests/requests.policies.ts`, `api/test/requests-policies.int.test.ts`
**Context:** ARCH §7.1 (`*.policies.ts` gathers inputs for contracts checks), §7.4 create; contracts `CreateRequestContext` / `checkCreateRequest` and `EligibilityInput` / `evaluateEligibility`; the MSW create handler and `eligibilityFor` gather the same inputs (unknown provider → `{ userId: '', listed: false, … }`); `LISTED_WHERE` (BR-01).
**Do:** create `api/src/modules/requests/requests.policies.ts`:
```ts
import {
  Id,
  OPEN_STATUSES,
  type CreateRequestBody,
  type CreateRequestContext,
  type EligibilityInput,
  type PriceUnit,
} from '@fixit/contracts';
import { LISTED_WHERE } from '../catalog/listed.repo';
import type { Tx } from './request.repo';

export interface OfferedService {
  id: string;
  name: string;
  price: number;
  unit: PriceUnit;
}
export interface CreateInputs {
  context: CreateRequestContext;
  profileMobile: string | null;
  service: OfferedService | null; // the chosen service, if the provider offers it
}

const openRequestsOf = (db: Tx, customerId: string) =>
  db.serviceRequest.findMany({
    where: { customerId, status: { in: [...OPEN_STATUSES] } },
    select: { ref: true, providerId: true },
    orderBy: { createdAt: 'asc' },
  });

const isListed = async (db: Tx, providerId: string): Promise<boolean> =>
  (await db.providerProfile.count({ where: { id: providerId, ...LISTED_WHERE } })) > 0;

/** Inputs for checkCreateRequest, read inside the create transaction after lockUser (ARCH §7.4). */
export async function gatherCreateInputs(
  tx: Tx,
  customerId: string,
  body: CreateRequestBody,
  now: Date,
): Promise<CreateInputs> {
  const customer = await tx.user.findUniqueOrThrow({
    where: { id: customerId },
    select: { emailConfirmedAt: true, mobile: true },
  });
  const provider = await tx.providerProfile.findUnique({
    where: { id: body.providerId },
    select: {
      id: true,
      userId: true,
      paused: true,
      services: { select: { id: true, name: true, price: true, unit: true } },
      areas: { select: { townId: true } },
    },
  });
  const listed = provider !== null && (await isListed(tx, provider.id));
  const open = await openRequestsOf(tx, customerId);
  return {
    context: {
      now,
      customer: {
        id: customerId,
        emailConfirmed: customer.emailConfirmedAt !== null,
        hasMobile: customer.mobile !== null,
      },
      provider:
        provider === null
          ? { userId: '', listed: false, paused: false, serviceIds: [], townIds: [] } // = mock: unknown → provider_unavailable
          : {
              userId: provider.userId,
              listed,
              paused: provider.paused,
              serviceIds: provider.services.map((s) => s.id),
              townIds: provider.areas.map((a) => a.townId),
            },
      openTotal: open.length,
      openWithProviderRef: open.find((r) => r.providerId === body.providerId)?.ref ?? null,
      body,
    },
    profileMobile: customer.mobile,
    service: provider?.services.find((s) => s.id === body.serviceId) ?? null,
  };
}

/** Inputs for evaluateEligibility (S3.E7). A malformed or unknown provider id → provider null. */
export async function gatherEligibility(
  db: Tx,
  viewer: EligibilityInput['viewer'],
  providerId: string,
): Promise<EligibilityInput> {
  const p = Id.safeParse(providerId).success
    ? await db.providerProfile.findUnique({ where: { id: providerId }, select: { id: true, userId: true, paused: true } })
    : null;
  return {
    viewer,
    provider: p === null ? null : { ...p, listed: await isListed(db, p.id) },
    openRequests: await openRequestsOf(db, viewer.userId),
  };
}
```
**Test:** create `api/test/requests-policies.int.test.ts`:
```ts
import { CreateRequestBody } from '@fixit/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { gatherCreateInputs, gatherEligibility } from '../src/modules/requests/requests.policies';
import { createTestApp, TEST_NOW, type TestHarness } from './app';
import { resetDb } from './db';
import { createDraft, createListing, seedProviderCatalog } from './providers';
import { createBody, createCustomer, seedRequest } from './requests';

let h: TestHarness;
beforeAll(async () => {
  h = await createTestApp();
  await resetDb(h.prisma);
  await seedProviderCatalog(h.prisma);
});
afterAll(async () => {
  await h.close();
});

describe('requests.policies', () => {
  it('gathers listing, services, areas, open requests and the chosen service', async () => {
    const l = await createListing(h.prisma, { otherTownIds: ['dehiwala-mount-lavinia'] });
    const c = await createCustomer(h.prisma);
    const open = await seedRequest(h.prisma, { customer: c, provider: l });
    const body = CreateRequestBody.parse(await createBody(h.prisma, l.providerId));
    const inputs = await h.prisma.$transaction((tx) => gatherCreateInputs(tx, c.id, body, TEST_NOW));
    expect(inputs.context.provider).toMatchObject({ userId: l.userId, listed: true, paused: false });
    expect([...inputs.context.provider.townIds].sort()).toEqual(['colombo', 'dehiwala-mount-lavinia']);
    expect(inputs.context).toMatchObject({ openTotal: 1, openWithProviderRef: open.ref });
    expect(inputs.context.customer).toEqual({ id: c.id, emailConfirmed: true, hasMobile: true });
    expect(inputs.service).toMatchObject({ id: body.serviceId, name: 'Leak repair', price: 2500, unit: 'per_hour' });
    expect(inputs.profileMobile).toBe(c.mobile);
  });
  it('a draft is not listed; an unknown provider gathers as unavailable', async () => {
    const d = await createDraft(h.prisma, { step: 5 });
    const c = await createCustomer(h.prisma);
    const draftBody = CreateRequestBody.parse({ ...(await createBody(h.prisma, d.providerId)) });
    const draft = await h.prisma.$transaction((tx) => gatherCreateInputs(tx, c.id, draftBody, TEST_NOW));
    expect(draft.context.provider.listed).toBe(false);
    const unknown = await h.prisma.$transaction((tx) =>
      gatherCreateInputs(tx, c.id, { ...draftBody, providerId: 'nope' }, TEST_NOW),
    );
    expect(unknown.context.provider).toEqual({ userId: '', listed: false, paused: false, serviceIds: [], townIds: [] });
    expect(unknown.service).toBeNull();
  });
  it('gatherEligibility: malformed or unknown id → provider null; open requests listed', async () => {
    const l = await createListing(h.prisma);
    const c = await createCustomer(h.prisma);
    await seedRequest(h.prisma, { customer: c, provider: l, status: 'accepted' });
    const viewer = { userId: c.id, isAdmin: false, emailConfirmed: true };
    expect((await gatherEligibility(h.prisma, viewer, 'bad id!')).provider).toBeNull();
    expect((await gatherEligibility(h.prisma, viewer, 'unknown')).provider).toBeNull();
    const e = await gatherEligibility(h.prisma, viewer, l.providerId);
    expect(e.provider).toEqual({ id: l.providerId, userId: l.userId, paused: false, listed: true });
    expect(e.openRequests).toHaveLength(1);
  });
});
```
**Verify:** `VITEST_MAX_WORKERS=1 pnpm --filter @fixit/api test:int -- test/requests-policies.int.test.ts` green. `pnpm format && VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git add -A && git commit -m "feat(api): gather create and eligibility inputs for contracts checks (M18-T9)"`

---

### T10 — `RequestViewsService`
- [x] done
**Files:** `api/src/modules/requests/request-views.service.ts`
**Context:** ARCH §7.4 ("respond(…, toProviderView(await this.records.load(id), now))"), D4 (other owner → 404); T6 mappers. Views are always read after commit.
**Do:** create `api/src/modules/requests/request-views.service.ts`:
```ts
import { Injectable } from '@nestjs/common';
import { RequestRef, type CustomerRequestView, type ProviderRequestView } from '@fixit/contracts';
import { AppError } from '../../common/errors/app-error';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { REQUEST_SELECT, toCustomerViewOf, toProviderViewOf } from './mappers';

/** Loads committed rows and projects them with contracts (privacy exists once, D18). */
@Injectable()
export class RequestViewsService {
  constructor(private readonly prisma: PrismaService) {}

  async customer(id: string, now: Date): Promise<CustomerRequestView> {
    return toCustomerViewOf(await this.byId(id), now);
  }

  async provider(id: string, now: Date): Promise<ProviderRequestView> {
    return toProviderViewOf(await this.byId(id), now);
  }

  /** S13/S15: another customer's, unknown or malformed ref → 404. */
  async customerByRef(ref: string, customerId: string, now: Date): Promise<CustomerRequestView> {
    const row = RequestRef.safeParse(ref).success
      ? await this.prisma.serviceRequest.findFirst({ where: { ref, customerId }, select: REQUEST_SELECT })
      : null;
    if (row === null) throw AppError.notFound('Request');
    return toCustomerViewOf(row, now);
  }

  /** S22: another provider's, unknown or malformed ref → 404. */
  async providerByRef(ref: string, providerId: string, now: Date): Promise<ProviderRequestView> {
    const row = RequestRef.safeParse(ref).success
      ? await this.prisma.serviceRequest.findFirst({ where: { ref, providerId }, select: REQUEST_SELECT })
      : null;
    if (row === null) throw AppError.notFound('Request');
    return toProviderViewOf(row, now);
  }

  private byId(id: string) {
    return this.prisma.serviceRequest.findUniqueOrThrow({ where: { id }, select: REQUEST_SELECT });
  }
}
```
   If lint asks for an explicit return type on `byId`, leave it inferred and instead inline the call in `customer`/`provider` (smallest change).
**Test:** none here (no logic beyond the mapper; exercised by T27–T32 over HTTP).
**Verify:** `pnpm --filter @fixit/api typecheck && pnpm --filter @fixit/api lint` green. `pnpm format && VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git add -A && git commit -m "feat(api): request views service (M18-T10)"`

---

### T11 — `RequestMailer`
- [x] done
**Files:** `api/src/modules/requests/request-mailer.service.ts`
**Context:** ARCH §7.8 / D8 (after commit, never fails the request); D-9; T4 notifications; T6 `MAIL_SELECT` / `toMailFacts`.
**Do:** create `api/src/modules/requests/request-mailer.service.ts`:
```ts
import { Injectable, Logger } from '@nestjs/common';
import type { RequestMailFacts } from '../../infra/mail/templates/requests';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { MAIL_SELECT, toMailFacts } from './mappers';

/** Request emails after commit (D-9). Loading or sending problems are logged; nothing here ever throws. */
@Injectable()
export class RequestMailer {
  private readonly logger = new Logger('RequestMailer');

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  created(id: string): Promise<void> {
    return this.send(id, (f) => this.notifications.newRequest(f));
  }
  accepted(id: string): Promise<void> {
    return this.send(id, (f) => this.notifications.requestAccepted(f));
  }
  declined(id: string): Promise<void> {
    return this.send(id, (f) => this.notifications.requestDeclined(f));
  }
  cancelledByCustomer(id: string): Promise<void> {
    return this.send(id, (f) => this.notifications.requestCancelledByCustomer(f));
  }
  expired(id: string): Promise<void> {
    return this.send(id, (f) => this.notifications.requestExpired(f));
  }
  completed(id: string): Promise<void> {
    return this.send(id, (f) => this.notifications.requestCompleted(f));
  }

  private async send(id: string, deliver: (f: RequestMailFacts) => Promise<void>): Promise<void> {
    try {
      const row = await this.prisma.serviceRequest.findUniqueOrThrow({ where: { id }, select: MAIL_SELECT });
      await deliver(toMailFacts(row));
    } catch (e) {
      this.logger.error(`request mail for ${id} failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
}
```
**Test:** none here (thin; AC8 behaviour is tested over HTTP in T34, mail content in T3/T4).
**Verify:** `pnpm --filter @fixit/api typecheck && pnpm --filter @fixit/api lint` green. `pnpm format && VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git add -A && git commit -m "feat(api): request mailer sends after commit (M18-T11)"`

---

### T12 — Matrix harness: shared HTTP helper and a `requests` matrix file
- [x] done
**Files:** `api/test/matrix-http.ts`, `api/test/authz-matrix.int.test.ts`, `api/test/authz-matrix-requests.int.test.ts`
**Context:** ARCH §9.3 (matrix + privacy probe); D-11 (throttle 300/min per IP in `app.module.ts`); existing `fill`/`send` in `authz-matrix.int.test.ts`.
**Do:**
1. Create `api/test/matrix-http.ts`:
```ts
import type { Server } from 'node:http';
import type { EndpointDef } from '@fixit/contracts';
import request, { type Test } from 'supertest';
import { PERSONA_ROLES, type Persona } from './matrix';
import type { MatrixCall } from './matrix-fixtures';
import { bearer, signAccessToken } from './tokens';
import type { MatrixWorld } from './world';

export function fill(path: string, params: Record<string, string> = {}): string {
  return path.replace(/:([A-Za-z]+)/g, (_m, name: string) => {
    const v = params[name];
    if (v === undefined) throw new Error(`matrix fixture is missing param :${name} for ${path}`);
    return encodeURIComponent(v);
  });
}

/** One matrix call as `persona` (ARCH §9.3). */
export function sendMatrixCall(
  server: Server,
  ep: EndpointDef,
  call: MatrixCall,
  persona: Persona,
  w: MatrixWorld,
): Test {
  const url = `/api${fill(ep.path, call.params)}`;
  const agent = request(server);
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
  if (call.headers) req.set(call.headers);
  if (call.query) req.query(call.query);
  if (call.upload) {
    for (const [name, value] of Object.entries(call.fields ?? {})) req.field(name, value);
    return req.attach(call.upload.field, call.upload.buffer, {
      filename: call.upload.filename,
      contentType: call.upload.contentType,
    });
  }
  return call.body === undefined ? req : req.send(call.body as object);
}
```
2. In `authz-matrix.int.test.ts`:
   - Delete the local `function fill(…)` and `function send(…)` definitions.
   - Replace the imports `import request, { type Test } from 'supertest';`, `import { expectedFor, PERSONA_ROLES, PERSONAS, type Persona } from './matrix';` and `import { bearer, signAccessToken } from './tokens';` with:
```ts
import { expectedFor, PERSONAS } from './matrix';
import { sendMatrixCall } from './matrix-http';
```
     and change `import { matrixFixtures, type MatrixCall } from './matrix-fixtures';` to `import { matrixFixtures } from './matrix-fixtures';`. Keep the `type MatrixWorld` import only if the file still uses it (`privateStrings` does).
   - In the `for (const ep of …)` loop, as the **first** statement add:
```ts
  if (ep.domain === 'requests') continue; // D-11: authz-matrix-requests.int.test.ts
```
   - Replace `const res = await send(ep, await fixture(world), persona, world);` with `const res = await sendMatrixCall(h.server, ep, await fixture(world), persona, world);`.
3. Create `api/test/authz-matrix-requests.int.test.ts`:
```ts
import { ENDPOINTS, type EndpointDef, type EndpointId } from '@fixit/contracts';
import { afterAll, describe, expect, it } from 'vitest';
import { RouteAuditService } from '../src/common/boot/route-audit.service';
import { StorageService } from '../src/infra/storage/storage.service';
import { createTestApp } from './app';
import { resetDb } from './db';
import { expectedFor, PERSONAS } from './matrix';
import { matrixFixtures } from './matrix-fixtures';
import { sendMatrixCall } from './matrix-http';
import { createMatrixWorld } from './world';

// D-11: the requests rows get their own app (and throttle budget). Top-level await as in authz-matrix.int.test.ts.
const h = await createTestApp();
await resetDb(h.prisma);
const world = await createMatrixWorld(h.prisma, h.app.get(StorageService));
const routed = new Set(h.app.get(RouteAuditService).routedEndpointIds());
afterAll(async () => {
  await h.close();
});

/** Privacy probe (ARCH §9.3, PRODUCT §6.3): no account email and no user id ever appears in a request response. */
const secrets = ['@matrix.test', ...Object.values(world.users).map((u) => u.id)];
const endpoints = (Object.values(ENDPOINTS) as EndpointDef[]).filter((ep) => ep.domain === 'requests');

it('covers the 11 §3.4 endpoints', () => {
  expect(endpoints).toHaveLength(11);
});

for (const ep of endpoints) {
  const fixture = matrixFixtures[ep.id as EndpointId];
  if (!routed.has(ep.id) || fixture === undefined) {
    it.todo(`${ep.method} ${ep.path} (${ep.id}) — no API route yet`);
    continue;
  }
  describe(`${ep.method} ${ep.path}`, () => {
    for (const persona of PERSONAS)
      it(persona, async () => {
        const res = await sendMatrixCall(h.server, ep, await fixture(world), persona, world);
        const exp = expectedFor(ep, persona);
        expect(exp.accepts(res.status), `${persona} got ${String(res.status)}, expected ${exp.label}`).toBe(true);
        if (res.status < 300)
          for (const secret of secrets)
            expect(res.text, `${ep.id} leaks "${secret}" to ${persona}`).not.toContain(secret);
      });
  });
}
```
**Test:** the two matrix files.
**Verify:** `VITEST_MAX_WORKERS=1 pnpm --filter @fixit/api test:int -- test/authz-matrix.int.test.ts test/authz-matrix-requests.int.test.ts` → the first file has the same passing rows as before (no `requests` todos any more); the second has 1 passing test and 11 todos. `pnpm format && VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git add -A && git commit -m "test(api): requests authorization matrix in its own file (M18-T12)"`

---

### T13 — Matrix world: `mintRequest`
- [x] done
**Files:** `api/test/world.ts`
**Context:** ARCH §9.3 personas (customer owns R1 with L1); transition rows consume a request per call (like `mintService`). `TEST_NOW` = 2026-11-22 10:00 Colombo, so preferred date 2026-11-25 is in the window and 2026-11-22 is "today" (completion allowed).
**Do:**
1. In the `MatrixWorld` interface, after `mintDocument`, add:
```ts
  /** A fresh request customer → L1 per call (M18 transition rows). Pending ones expire 25 Nov 00:00 Colombo. */
  mintRequest: (status: 'pending' | 'accepted', preferredDate?: string) => Promise<string>;
```
2. In `createMatrixWorld`, just before the final `return {`, add:
```ts
  let mintRefSeq = 8000; // FX-8001…: never clashes with request_ref_seq (2062+) or R1 (FX-0901)
```
3. In the returned object, after `mintDocument: …,`, add:
```ts
    mintRequest: async (status, preferredDate = '2026-11-25') => {
      mintRefSeq += 1;
      const ref = `FX-${String(mintRefSeq)}`;
      const createdAt = new Date('2026-11-22T03:30:00.000Z'); // 1 h before TEST_NOW
      await prisma.serviceRequest.create({
        data: {
          ref,
          customerId: ID.customer,
          providerId: 'm-l1',
          serviceId: 'm-l1-s1',
          serviceName: 'Leak repair',
          servicePrice: 2500,
          serviceUnit: 'per_hour',
          preferredDate: new Date(`${preferredDate}T00:00:00.000Z`),
          slot: 'morning',
          townId: 'colombo',
          addressLine1: '12 Matrix Lane',
          description: 'Matrix request for a transition row.',
          customerMobile: '+94771234567',
          status,
          expiresAt: new Date('2026-11-24T18:30:00.000Z'),
          createdAt,
          updatedAt: createdAt,
          events: {
            create: [
              { status: 'pending' as const, actor: 'customer' as const, actorUserId: ID.customer, at: createdAt },
              ...(status === 'accepted'
                ? [{ status: 'accepted' as const, actor: 'provider' as const, actorUserId: ID.provider, at: createdAt }]
                : []),
            ],
          },
        },
      });
      return ref;
    },
```
**Test:** used by T15–T24 rows.
**Verify:** `pnpm --filter @fixit/api typecheck && pnpm --filter @fixit/api lint` green. `pnpm format && VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git commit -am "test(api): matrix world mints requests (M18-T13)"`

---

### T14 — `GET /me/request-eligibility/:providerId` and the requests module
- [x] done
**Files:** `api/src/modules/requests/customer-requests.service.ts`, `api/src/modules/requests/customer-requests.controller.ts`, `api/src/modules/requests/requests.module.ts`, `api/src/app.module.ts`, `api/test/matrix-fixtures.ts`
**Context:** ARCH §3.4 row 1 (U, self), F-14, S3.E7; contracts `evaluateEligibility` (= mock `eligibilityFor`); `AuthUser.emailConfirmed`; matrix expectations: anon/suspended 401, admin 403, the four user personas 200.
**Do:**
1. Create `api/src/modules/requests/customer-requests.service.ts`:
```ts
import { Injectable } from '@nestjs/common';
import { evaluateEligibility, type Eligibility } from '@fixit/contracts';
import type { AuthUser } from '../../common/auth/auth-user';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { gatherEligibility } from './requests.policies';

/** ARCH §3.4 customer routes. "My" ids always come from the token (D3). */
@Injectable()
export class CustomerRequestsService {
  constructor(private readonly prisma: PrismaService) {}

  /** F-14 / S3.E7: the same evaluation order as the mock. */
  async eligibility(user: AuthUser, providerId: string): Promise<Eligibility> {
    const viewer = { userId: user.id, isAdmin: user.roles.includes('admin'), emailConfirmed: user.emailConfirmed };
    return evaluateEligibility(await gatherEligibility(this.prisma, viewer, providerId));
  }
}
```
2. Create `api/src/modules/requests/customer-requests.controller.ts`:
```ts
import { Controller, Get, Param } from '@nestjs/common';
import { Eligibility } from '@fixit/contracts';
import type { AuthUser } from '../../common/auth/auth-user';
import { CurrentUser } from '../../common/decorators/current-user';
import { Roles } from '../../common/decorators/roles';
import { respond } from '../../common/http/respond';
import { CustomerRequestsService } from './customer-requests.service';

/** ARCH §3.4 customer rows: /me/request-eligibility/:providerId and /me/requests… */
@Controller('me')
export class CustomerRequestsController {
  constructor(private readonly requests: CustomerRequestsService) {}

  @Roles('user')
  @Get('request-eligibility/:providerId')
  async eligibility(@CurrentUser() user: AuthUser, @Param('providerId') providerId: string): Promise<Eligibility> {
    return respond(Eligibility, await this.requests.eligibility(user, providerId));
  }
}
```
3. Create `api/src/modules/requests/requests.module.ts`:
```ts
import { Module } from '@nestjs/common';
import { NotificationsModule } from '../notifications/notifications.module';
import { CustomerRequestsController } from './customer-requests.controller';
import { CustomerRequestsService } from './customer-requests.service';
import { RequestMailer } from './request-mailer.service';
import { RequestViewsService } from './request-views.service';

/** ARCH §3.4 (D-1). Later tasks add the provider controller and the expiry job. */
@Module({
  imports: [NotificationsModule],
  controllers: [CustomerRequestsController],
  providers: [CustomerRequestsService, RequestViewsService, RequestMailer],
})
export class RequestsModule {}
```
4. In `api/src/app.module.ts`, add `import { RequestsModule } from './modules/requests/requests.module';` and add `RequestsModule,` after `ProvidersModule,` in `imports`.
5. In `api/test/matrix-fixtures.ts`, add at the end of `matrixFixtures` (before the closing `};`):
```ts
  requests_eligibility: (w) => ({ params: { providerId: w.listings.otherProvider } }),
```
**Test:** matrix row (7 personas).
**Verify:** `VITEST_MAX_WORKERS=1 pnpm --filter @fixit/api test:int -- test/authz-matrix-requests.int.test.ts` → `GET /me/request-eligibility/:providerId` passes for all 7 personas; 10 todos remain. The main matrix file's guard tests still pass. `pnpm format && VITEST_MAX_WORKERS=1 pnpm verify` green (the boot-time route audit accepts the route).
**Commit:** `git add -A && git commit -m "feat(api): GET /me/request-eligibility/:providerId (M18-T14)"`

---

### T15 — `POST /me/requests`
- [x] done
**Files:** `api/src/modules/requests/customer-requests.service.ts`, `api/src/modules/requests/customer-requests.controller.ts`, `api/test/matrix-fixtures.ts`
**Context:** ARCH §3.4 row 2 (U; `checkCreateRequest`), §7.2 (plain `CreateRequestBody`, decision 004), §7.4 create pattern, §7.5; A11, BR-16/23/31/33/34; D-6, D-7, D-12; MSW create handler (`web/src/mocks/handlers/requests.ts`).
**Do:**
1. In `customer-requests.service.ts`:
   - Replace the contracts import with:
```ts
import {
  checkCreateRequest,
  evaluateEligibility,
  expiresAt as requestExpiry,
  type CreateRequestBody,
  type CustomerRequestView,
  type Eligibility,
} from '@fixit/contracts';
```
   - Add these imports:
```ts
import { AppError } from '../../common/errors/app-error';
import { Clock } from '../../infra/clock/clock';
import { toDateColumn } from './mappers';
import { lockUser, nextRequestRef } from './request.repo';
import { RequestMailer } from './request-mailer.service';
import { RequestViewsService } from './request-views.service';
```
     and change the policies import to `import { gatherCreateInputs, gatherEligibility } from './requests.policies';`.
   - Replace the constructor with:
```ts
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: Clock,
    private readonly views: RequestViewsService,
    private readonly mailer: RequestMailer,
  ) {}
```
   - Add the method:
```ts
  /** A11 (ARCH §7.4): lock the customer row, check, number, insert + pending event; email the provider after commit. */
  async create(user: AuthUser, body: CreateRequestBody): Promise<CustomerRequestView> {
    const now = this.clock.now();
    const id = await this.prisma.$transaction(async (tx) => {
      await lockUser(tx, user.id); // BR-33 counts can't race (D-6)
      const inputs = await gatherCreateInputs(tx, user.id, body, now);
      const check = checkCreateRequest(inputs.context);
      if (!check.ok) throw AppError.rule(check.rule, check.ref === undefined ? {} : { ref: check.ref });
      const service = inputs.service;
      const mobile = inputs.profileMobile ?? body.mobile;
      // Unreachable after checkCreateRequest (service_not_offered, mobile_missing); narrows the types.
      if (service === null || mobile === undefined)
        throw new AppError(500, 'INTERNAL', 'Create check passed without a service or a mobile');
      if (inputs.profileMobile === null)
        await tx.user.update({ where: { id: user.id }, data: { mobile, updatedAt: now } }); // BR-23 (D-12)
      const created = await tx.serviceRequest.create({
        data: {
          ref: await nextRequestRef(tx),
          customerId: user.id,
          providerId: body.providerId,
          serviceId: service.id,
          serviceName: service.name,
          servicePrice: service.price,
          serviceUnit: service.unit,
          preferredDate: toDateColumn(body.preferredDate),
          slot: body.slot,
          townId: body.townId,
          addressLine1: body.addressLine1,
          addressLine2: body.addressLine2 ?? null,
          description: body.description,
          customerMobile: mobile,
          status: 'pending',
          expiresAt: requestExpiry(now, body.preferredDate), // BR-31
          createdAt: now,
          updatedAt: now,
          events: { create: { status: 'pending', actor: 'customer', actorUserId: user.id, at: now } },
        },
        select: { id: true },
      });
      return created.id;
    });
    await this.mailer.created(id);
    return this.views.customer(id, now);
  }
```
2. In `customer-requests.controller.ts`:
   - Change the Nest import to `import { Controller, Get, HttpCode, Param, Post } from '@nestjs/common';`, the contracts import to `import { CreateRequestBody, CustomerRequestView, Eligibility } from '@fixit/contracts';`, and add `import { ZBody } from '../../common/decorators/zod';`.
   - Add the route:
```ts
  @Roles('user')
  @Post('requests')
  @HttpCode(200)
  async create(
    @CurrentUser() user: AuthUser,
    @ZBody(CreateRequestBody) body: CreateRequestBody,
  ): Promise<CustomerRequestView> {
    return respond(CustomerRequestView, await this.requests.create(user, body));
  }
```
3. In `matrix-fixtures.ts`, add:
```ts
  requests_create: () => ({
    body: {
      providerId: 'm-l2',
      serviceId: 'm-l2-s1',
      preferredDate: '2026-11-25',
      slot: 'morning',
      townId: 'colombo',
      addressLine1: '12 Matrix Lane',
      description: 'Matrix request: the kitchen tap is leaking.',
    },
  }),
```
**Test:** matrix row; behaviour in T27/T28.
**Verify:** `VITEST_MAX_WORKERS=1 pnpm --filter @fixit/api test:int -- test/authz-matrix-requests.int.test.ts` → `POST /me/requests` passes for all 7 personas (customer/otherCustomer/provider/otherProvider get 200 or a 422 rule; none leaks an email). `pnpm format && VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git add -A && git commit -m "feat(api): POST /me/requests under a customer lock (M18-T15)"`

---

### T16 — `GET /me/requests`
- [x] done
**Files:** `api/src/modules/requests/customer-requests.service.ts`, `api/src/modules/requests/customer-requests.controller.ts`, `api/test/matrix-fixtures.ts`
**Context:** ARCH §3.4 row 3 (customerId = me); F-12, S14; D-8; contracts `RequestListQuery`, `MyRequestList`, `statusesOf`, `groupOf`, `PAGE_SIZE.myRequests`; MSW `myRequestList`.
**Do:**
1. In `customer-requests.service.ts`: add `groupOf`, `PAGE_SIZE`, `statusesOf`, `type MyRequestList`, `type RequestCounts`, `type RequestListQuery` to the contracts import, `REQUEST_SELECT` and `toCustomerViewOf` to the `./mappers` import, and the method:
```ts
  /** F-12 / S14: own rows only, newest update first, counts per group, 20 per page (= mock). */
  async list(user: AuthUser, q: RequestListQuery): Promise<MyRequestList> {
    const now = this.clock.now();
    const pageSize = PAGE_SIZE.myRequests;
    const where = { customerId: user.id, status: { in: [...statusesOf(q.status)] } };
    const [groups, total, rows] = await this.prisma.$transaction([
      this.prisma.serviceRequest.groupBy({
        by: ['status'],
        where: { customerId: user.id },
        _count: { _all: true },
        orderBy: { status: 'asc' },
      }),
      this.prisma.serviceRequest.count({ where }),
      this.prisma.serviceRequest.findMany({
        where,
        orderBy: [{ updatedAt: 'desc' }, { ref: 'desc' }],
        skip: (q.page - 1) * pageSize,
        take: pageSize,
        select: REQUEST_SELECT,
      }),
    ]);
    const counts: RequestCounts = { all: 0, open: 0, completed: 0, closed: 0 };
    for (const g of groups) {
      counts.all += g._count._all;
      counts[groupOf(g.status)] += g._count._all;
    }
    return {
      items: rows.map((r) => toCustomerViewOf(r, now)),
      page: q.page,
      pageSize,
      total,
      totalPages: Math.ceil(total / pageSize),
      counts,
    };
  }
```
   If TypeScript says `g._count` may be `true`/`undefined`, write `const n = typeof g._count === 'object' ? g._count._all : 0;` and use `n` (smallest change that compiles).
2. In the controller: add `MyRequestList`, `RequestListQuery` to the contracts import, `ZQuery` to the zod import, and the route:
```ts
  @Roles('user')
  @Get('requests')
  async list(
    @CurrentUser() user: AuthUser,
    @ZQuery(RequestListQuery) q: RequestListQuery,
  ): Promise<MyRequestList> {
    return respond(MyRequestList, await this.requests.list(user, q));
  }
```
3. In `matrix-fixtures.ts`, add:
```ts
  requests_list: () => ({ query: { status: 'all', page: '1' } }),
```
**Test:** matrix row; behaviour in T29.
**Verify:** `VITEST_MAX_WORKERS=1 pnpm --filter @fixit/api test:int -- test/authz-matrix-requests.int.test.ts` → `GET /me/requests` passes for all 7 personas. `pnpm format && VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git add -A && git commit -m "feat(api): GET /me/requests with group counts (M18-T16)"`

---

### T17 — `GET /me/requests/:ref`
- [ ] done
**Files:** `api/src/modules/requests/customer-requests.service.ts`, `api/src/modules/requests/customer-requests.controller.ts`, `api/test/matrix-fixtures.ts`
**Context:** ARCH §3.4 row 4 (customerId = me else 404); S13, S15; D4; T10 `customerByRef`. Matrix: otherCustomer, provider, otherProvider → 404; admin 403.
**Do:**
1. Service method:
```ts
  /** S13 / S15: another customer's ref → 404. */
  get(user: AuthUser, ref: string): Promise<CustomerRequestView> {
    return this.views.customerByRef(ref, user.id, this.clock.now());
  }
```
2. Controller route:
```ts
  @Roles('user')
  @Get('requests/:ref')
  async get(@CurrentUser() user: AuthUser, @Param('ref') ref: string): Promise<CustomerRequestView> {
    return respond(CustomerRequestView, await this.requests.get(user, ref));
  }
```
3. Matrix row:
```ts
  requests_get: (w) => ({ params: { ref: w.r1.ref } }),
```
**Test:** matrix row; behaviour in T29, T32.
**Verify:** matrix file → `GET /me/requests/:ref`: customer 200, otherCustomer/provider/otherProvider 404, admin 403, anon/suspended 401. `pnpm format && VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git add -A && git commit -m "feat(api): GET /me/requests/:ref (M18-T17)"`

---

### T18 — `POST /me/requests/:ref/cancel`
- [ ] done
**Files:** `api/src/modules/requests/customer-requests.service.ts`, `api/src/modules/requests/customer-requests.controller.ts`, `api/test/matrix-fixtures.ts`
**Context:** ARCH §3.4 row 5; A12, F-13, BR-30; state machine (pending any time before expiry; accepted until `cancelDeadline`); D-3, D-6; MSW cancel handler (reason → `reason`, `closedBy: 'customer'`, event with the reason).
**Do:**
1. Service: add `type CancelBody` to the contracts import; extend the repo import to `import { applyStatus, loadMachine, lockRequest, lockUser, nextRequestRef } from './request.repo';`; add `import { transitionOrThrow } from './transitions';`; add the method:
```ts
  /** A12 (BR-30): lock "my" request, state machine, cancel + event; email the provider after commit. */
  async cancel(user: AuthUser, ref: string, body: CancelBody): Promise<CustomerRequestView> {
    const now = this.clock.now();
    const id = await this.prisma.$transaction(async (tx) => {
      const found = await lockRequest(tx, ref, { customerId: user.id });
      if (found === null) throw AppError.notFound('Request'); // other customer → 404 (D4)
      const machine = await loadMachine(tx, found);
      transitionOrThrow(machine, 'cancelled', { kind: 'customer', userId: user.id }, now, { reason: body.reason });
      await applyStatus(tx, found, {
        to: 'cancelled',
        actor: 'customer',
        actorUserId: user.id,
        now,
        reason: body.reason ?? null,
      });
      return found;
    });
    await this.mailer.cancelledByCustomer(id);
    return this.views.customer(id, now);
  }
```
2. Controller: add `CancelBody` to the contracts import and the route:
```ts
  @Roles('user')
  @Post('requests/:ref/cancel')
  @HttpCode(200)
  async cancel(
    @CurrentUser() user: AuthUser,
    @Param('ref') ref: string,
    @ZBody(CancelBody) body: CancelBody,
  ): Promise<CustomerRequestView> {
    return respond(CustomerRequestView, await this.requests.cancel(user, ref, body));
  }
```
3. Matrix row:
```ts
  requests_cancel: async (w) => ({ params: { ref: await w.mintRequest('pending') }, body: { reason: 'Plans changed.' } }),
```
**Test:** matrix row; behaviour in T29.
**Verify:** matrix file → `POST /me/requests/:ref/cancel`: customer 200, other user personas 404, admin 403, anon/suspended 401. `pnpm format && VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git add -A && git commit -m "feat(api): POST /me/requests/:ref/cancel (M18-T18)"`

---

### T19 — `GET /me/provider/requests` and the provider controller
- [ ] done
**Files:** `api/src/modules/requests/provider-requests.service.ts`, `api/src/modules/requests/provider-requests.controller.ts`, `api/src/modules/requests/requests.module.ts`, `api/test/matrix-fixtures.ts`
**Context:** ARCH §3.4 row 6 (P; providerId = mine); F-17, S20, S21; D-8; contracts `ProviderRequestListQuery`, `ProviderRequestList`, `InboxCounts`, `matchesInboxSearch`, `compareInbox`, `PAGE_SIZE.providerRequests`; `requireProviderId` (`providers/own-provider.service.ts`); MSW `inboxList`. Matrix: customer/otherCustomer → 403 (no listing), provider/otherProvider 200.
**Do:**
1. Create `api/src/modules/requests/provider-requests.service.ts`:
```ts
import { Injectable } from '@nestjs/common';
import {
  compareInbox,
  matchesInboxSearch,
  PAGE_SIZE,
  type InboxCounts,
  type ProviderRequestList,
  type ProviderRequestListQuery,
} from '@fixit/contracts';
import type { AuthUser } from '../../common/auth/auth-user';
import { Clock } from '../../infra/clock/clock';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { requireProviderId } from '../providers/own-provider.service';
import { REQUEST_SELECT, toProviderViewOf } from './mappers';

/** ARCH §3.4 provider routes. The provider id comes from the token (D3); RolesGuard already required a listing. */
@Injectable()
export class ProviderRequestsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: Clock,
  ) {}

  /** S20/S21 (D-8): search what the provider may see, counts after search, S21 order, 20 per page (= mock inboxList). */
  async list(user: AuthUser, q: ProviderRequestListQuery): Promise<ProviderRequestList> {
    const providerId = requireProviderId(user);
    const now = this.clock.now();
    const rows = await this.prisma.serviceRequest.findMany({
      where: { providerId },
      select: {
        id: true,
        ref: true,
        status: true,
        createdAt: true,
        expiresAt: true,
        customer: { select: { fullName: true } },
      },
    });
    const mine = rows
      .map((r) => ({
        id: r.id,
        ref: r.ref,
        status: r.status,
        createdAt: r.createdAt.toISOString(),
        expiresAt: r.expiresAt.toISOString(),
        customerFullName: r.customer.fullName,
      }))
      .filter((r) => matchesInboxSearch(q.q, r));
    const counts: InboxCounts = {
      all: mine.length,
      pending: 0,
      accepted: 0,
      completed: 0,
      declined: 0,
      cancelled: 0,
      expired: 0,
    };
    for (const r of mine) counts[r.status] += 1;
    const filtered = (q.status === 'all' ? mine : mine.filter((r) => r.status === q.status)).sort(
      compareInbox(q.status),
    );
    const pageSize = PAGE_SIZE.providerRequests;
    const pageIds = filtered.slice((q.page - 1) * pageSize, q.page * pageSize).map((r) => r.id);
    const full = await this.prisma.serviceRequest.findMany({
      where: { id: { in: pageIds } },
      select: REQUEST_SELECT,
    });
    const byId = new Map(full.map((r) => [r.id, r]));
    const items = pageIds.flatMap((id) => {
      const r = byId.get(id);
      return r === undefined ? [] : [toProviderViewOf(r, now)];
    });
    return { items, page: q.page, pageSize, total: filtered.length, totalPages: Math.ceil(filtered.length / pageSize), counts };
  }
}
```
2. Create `api/src/modules/requests/provider-requests.controller.ts`:
```ts
import { Controller, Get } from '@nestjs/common';
import { ProviderRequestList, ProviderRequestListQuery } from '@fixit/contracts';
import type { AuthUser } from '../../common/auth/auth-user';
import { CurrentUser } from '../../common/decorators/current-user';
import { Roles } from '../../common/decorators/roles';
import { ZQuery } from '../../common/decorators/zod';
import { respond } from '../../common/http/respond';
import { ProviderRequestsService } from './provider-requests.service';

/** ARCH §3.4 provider rows under /me/provider/requests. */
@Controller('me/provider/requests')
export class ProviderRequestsController {
  constructor(private readonly requests: ProviderRequestsService) {}

  @Roles('provider')
  @Get()
  async list(
    @CurrentUser() user: AuthUser,
    @ZQuery(ProviderRequestListQuery) q: ProviderRequestListQuery,
  ): Promise<ProviderRequestList> {
    return respond(ProviderRequestList, await this.requests.list(user, q));
  }
}
```
3. In `requests.module.ts`, import both and set `controllers: [CustomerRequestsController, ProviderRequestsController]`, `providers: [CustomerRequestsService, ProviderRequestsService, RequestViewsService, RequestMailer]`.
4. Matrix row:
```ts
  requests_inbox_list: () => ({ query: { status: 'all', q: '', page: '1' } }),
```
**Test:** matrix row; behaviour in T30, T32.
**Verify:** matrix file → `GET /me/provider/requests`: provider/otherProvider 200, customer/otherCustomer/admin 403, anon/suspended 401. `pnpm format && VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git add -A && git commit -m "feat(api): GET /me/provider/requests inbox (M18-T19)"`

---

### T20 — `GET /me/provider/requests/:ref`
- [ ] done
**Files:** `api/src/modules/requests/provider-requests.service.ts`, `api/src/modules/requests/provider-requests.controller.ts`, `api/test/matrix-fixtures.ts`
**Context:** ARCH §3.4 row 7 (providerId = mine else 404); S22; T10 `providerByRef`.
**Do:**
1. Service: add `type ProviderRequestView` to the contracts import, `import { RequestViewsService } from './request-views.service';`, add `private readonly views: RequestViewsService,` as the constructor's third parameter, and the method:
```ts
  /** S22: another provider's ref → 404. */
  get(user: AuthUser, ref: string): Promise<ProviderRequestView> {
    return this.views.providerByRef(ref, requireProviderId(user), this.clock.now());
  }
```
2. Controller: change the Nest import to `import { Controller, Get, Param } from '@nestjs/common';`, add `ProviderRequestView` to the contracts import, and the route:
```ts
  @Roles('provider')
  @Get(':ref')
  async get(@CurrentUser() user: AuthUser, @Param('ref') ref: string): Promise<ProviderRequestView> {
    return respond(ProviderRequestView, await this.requests.get(user, ref));
  }
```
3. Matrix row:
```ts
  requests_inbox_get: (w) => ({ params: { ref: w.r1.ref } }),
```
**Test:** matrix row; behaviour in T30, T32.
**Verify:** matrix file → `GET /me/provider/requests/:ref`: provider 200, otherProvider 404, customer/otherCustomer/admin 403. `pnpm format && VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git add -A && git commit -m "feat(api): GET /me/provider/requests/:ref (M18-T20)"`

---

### T21 — `POST /me/provider/requests/:ref/accept`
- [ ] done
**Files:** `api/src/modules/requests/provider-requests.service.ts`, `api/src/modules/requests/provider-requests.controller.ts`, `api/test/matrix-fixtures.ts`
**Context:** ARCH §3.4 row 8, §7.4 (this is the documented pattern); A13, F-18, F-27, BR-12; D-3, D-6; MSW accept (no sweep first; `agreedPrice = body.agreedPrice ?? null`).
**Do:**
1. Service: add `type AcceptBody` to the contracts import; add
```ts
import { AppError } from '../../common/errors/app-error';
import { applyStatus, loadMachine, lockRequest } from './request.repo';
import { RequestMailer } from './request-mailer.service';
import { transitionOrThrow } from './transitions';
```
   add `private readonly mailer: RequestMailer,` as the constructor's fourth parameter, and:
```ts
  /** A13: lock, state machine (a lapsed pending → 409 expired), accept + event; email the customer after commit. */
  async accept(user: AuthUser, ref: string, body: AcceptBody): Promise<ProviderRequestView> {
    const providerId = requireProviderId(user);
    const now = this.clock.now();
    const id = await this.prisma.$transaction(async (tx) => {
      const found = await lockRequest(tx, ref, { providerId });
      if (found === null) throw AppError.notFound('Request'); // another provider's → 404 (D4)
      transitionOrThrow(await loadMachine(tx, found), 'accepted', { kind: 'provider', userId: user.id }, now);
      await applyStatus(tx, found, {
        to: 'accepted',
        actor: 'provider',
        actorUserId: user.id,
        now,
        agreedPrice: body.agreedPrice ?? null,
      });
      return found;
    });
    await this.mailer.accepted(id);
    return this.views.provider(id, now);
  }
```
2. Controller: Nest import becomes `import { Controller, Get, HttpCode, Param, Post } from '@nestjs/common';`, add `AcceptBody` to the contracts import and `ZBody` to the zod import, and the route:
```ts
  @Roles('provider')
  @Post(':ref/accept')
  @HttpCode(200)
  async accept(
    @CurrentUser() user: AuthUser,
    @Param('ref') ref: string,
    @ZBody(AcceptBody) body: AcceptBody,
  ): Promise<ProviderRequestView> {
    return respond(ProviderRequestView, await this.requests.accept(user, ref, body));
  }
```
3. Matrix row:
```ts
  requests_accept: async (w) => ({ params: { ref: await w.mintRequest('pending') }, body: { agreedPrice: 6500 } }),
```
**Test:** matrix row; behaviour in T28 (double accept), T30.
**Verify:** matrix file → `POST …/accept`: provider 200, otherProvider 404, customer/otherCustomer/admin 403, anon/suspended 401. `pnpm format && VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git add -A && git commit -m "feat(api): accept a request under a row lock (M18-T21)"`

---

### T22 — `POST /me/provider/requests/:ref/decline`
- [ ] done
**Files:** `api/src/modules/requests/provider-requests.service.ts`, `api/src/modules/requests/provider-requests.controller.ts`, `api/test/matrix-fixtures.ts`
**Context:** ARCH §3.4 row 9; A14, F-18; MSW decline (reason on the request and the event, `closedBy: 'provider'`).
**Do:**
1. Service: add `type DeclineBody` to the contracts import and:
```ts
  /** A14: decline with an optional reason (shown to the customer); email the customer after commit. */
  async decline(user: AuthUser, ref: string, body: DeclineBody): Promise<ProviderRequestView> {
    const providerId = requireProviderId(user);
    const now = this.clock.now();
    const id = await this.prisma.$transaction(async (tx) => {
      const found = await lockRequest(tx, ref, { providerId });
      if (found === null) throw AppError.notFound('Request');
      transitionOrThrow(await loadMachine(tx, found), 'declined', { kind: 'provider', userId: user.id }, now);
      await applyStatus(tx, found, {
        to: 'declined',
        actor: 'provider',
        actorUserId: user.id,
        now,
        reason: body.reason ?? null,
      });
      return found;
    });
    await this.mailer.declined(id);
    return this.views.provider(id, now);
  }
```
2. Controller: add `DeclineBody` to the contracts import and:
```ts
  @Roles('provider')
  @Post(':ref/decline')
  @HttpCode(200)
  async decline(
    @CurrentUser() user: AuthUser,
    @Param('ref') ref: string,
    @ZBody(DeclineBody) body: DeclineBody,
  ): Promise<ProviderRequestView> {
    return respond(ProviderRequestView, await this.requests.decline(user, ref, body));
  }
```
3. Matrix row:
```ts
  requests_decline: async (w) => ({ params: { ref: await w.mintRequest('pending') }, body: { reason: 'Fully booked.' } }),
```
**Test:** matrix row; behaviour in T30, T32.
**Verify:** matrix file → `POST …/decline` rows as in T21. `pnpm format && VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git add -A && git commit -m "feat(api): decline a request (M18-T22)"`

---

### T23 — `POST /me/provider/requests/:ref/complete`
- [ ] done
**Files:** `api/src/modules/requests/provider-requests.service.ts`, `api/src/modules/requests/provider-requests.controller.ts`, `api/test/matrix-fixtures.ts`
**Context:** ARCH §3.4 row 10; A16, F-19, BR-32 (state machine `before_preferred_date`); MSW complete (`agreedPrice` omitted = unchanged, M10 D-11; `completedAt`, `closedBy: 'provider'`).
**Do:**
1. Service: add `type CompleteBody` to the contracts import and:
```ts
  /** A16 (BR-32): on/after the preferred date; agreed price omitted = unchanged; email the review link after commit. */
  async complete(user: AuthUser, ref: string, body: CompleteBody): Promise<ProviderRequestView> {
    const providerId = requireProviderId(user);
    const now = this.clock.now();
    const id = await this.prisma.$transaction(async (tx) => {
      const found = await lockRequest(tx, ref, { providerId });
      if (found === null) throw AppError.notFound('Request');
      transitionOrThrow(await loadMachine(tx, found), 'completed', { kind: 'provider', userId: user.id }, now);
      await applyStatus(tx, found, {
        to: 'completed',
        actor: 'provider',
        actorUserId: user.id,
        now,
        ...(body.agreedPrice === undefined ? {} : { agreedPrice: body.agreedPrice }),
      });
      return found;
    });
    await this.mailer.completed(id);
    return this.views.provider(id, now);
  }
```
2. Controller: add `CompleteBody` to the contracts import and:
```ts
  @Roles('provider')
  @Post(':ref/complete')
  @HttpCode(200)
  async complete(
    @CurrentUser() user: AuthUser,
    @Param('ref') ref: string,
    @ZBody(CompleteBody) body: CompleteBody,
  ): Promise<ProviderRequestView> {
    return respond(ProviderRequestView, await this.requests.complete(user, ref, body));
  }
```
3. Matrix row (preferred date = TEST_NOW's Colombo day, so completion is allowed):
```ts
  requests_complete: async (w) => ({ params: { ref: await w.mintRequest('accepted', '2026-11-22') }, body: {} }),
```
**Test:** matrix row; behaviour in T31.
**Verify:** matrix file → `POST …/complete` rows as in T21. `pnpm format && VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git add -A && git commit -m "feat(api): mark a request completed (M18-T23)"`

---

### T24 — `PUT /me/provider/requests/:ref/agreed-price`
- [ ] done
**Files:** `api/src/modules/requests/provider-requests.service.ts`, `api/src/modules/requests/provider-requests.controller.ts`, `api/test/matrix-fixtures.ts`
**Context:** ARCH §3.4 row 11 (status accepted); A15, F-19, BR-12 (no email, no event); D-3 (not Accepted → 409 `invalid_transition`); MSW agreed-price handler.
**Do:**
1. Service: add `type AgreedPriceBody` to the contracts import and:
```ts
  /** A15: only while Accepted (else 409 invalid_transition, = mock). No history row, no email. */
  async setAgreedPrice(user: AuthUser, ref: string, body: AgreedPriceBody): Promise<ProviderRequestView> {
    const providerId = requireProviderId(user);
    const now = this.clock.now();
    const id = await this.prisma.$transaction(async (tx) => {
      const found = await lockRequest(tx, ref, { providerId });
      if (found === null) throw AppError.notFound('Request');
      const machine = await loadMachine(tx, found);
      if (machine.status !== 'accepted') throw AppError.transition('invalid_transition', machine.status);
      await tx.serviceRequest.update({ where: { id: found }, data: { agreedPrice: body.agreedPrice, updatedAt: now } });
      return found;
    });
    return this.views.provider(id, now);
  }
```
2. Controller: Nest import adds `Put`; add `AgreedPriceBody` to the contracts import and:
```ts
  @Roles('provider')
  @Put(':ref/agreed-price')
  async setAgreedPrice(
    @CurrentUser() user: AuthUser,
    @Param('ref') ref: string,
    @ZBody(AgreedPriceBody) body: AgreedPriceBody,
  ): Promise<ProviderRequestView> {
    return respond(ProviderRequestView, await this.requests.setAgreedPrice(user, ref, body));
  }
```
3. Matrix row:
```ts
  requests_agreed_price: async (w) => ({ params: { ref: await w.mintRequest('accepted') }, body: { agreedPrice: 7000 } }),
```
**Test:** matrix row; behaviour in T30.
**Verify:** `VITEST_MAX_WORKERS=1 pnpm --filter @fixit/api test:int -- test/authz-matrix-requests.int.test.ts` → all 11 endpoints × 7 personas pass, no todos, no leak. `pnpm format && VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git add -A && git commit -m "feat(api): set the agreed price while accepted (M18-T24)"`

---

### T25 — `ExpiryJob.run(now)`
- [ ] done
**Files:** `api/src/modules/requests/expiry.job.ts`, `api/src/modules/requests/requests.module.ts`
**Context:** ARCH §7.4 expiry bullet (≤ 200/run, transaction + lock + `assertTransition(system → expired)` + event, emails after commit, idempotent), §3.4 last row; F-25, A17, BR-31; D-10; MSW `expireDue` (event reason null, `closedBy: 'system'`).
**Do:**
1. Create `api/src/modules/requests/expiry.job.ts`:
```ts
import { Injectable, Logger } from '@nestjs/common';
import { assertTransition } from '@fixit/contracts';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { applyStatus, loadMachine, lockRequestById } from './request.repo';
import { RequestMailer } from './request-mailer.service';

export const EXPIRY_BATCH = 200;
export interface ExpiryRunResult {
  expired: number;
  refreshTokensDeleted: number;
}

/** F-25 / A17 (ARCH §7.4, D7, D-10). Tests call run(now) directly; ExpiryScheduler calls it every minute. */
@Injectable()
export class ExpiryJob {
  private readonly logger = new Logger('ExpiryJob');

  constructor(
    private readonly prisma: PrismaService,
    private readonly mailer: RequestMailer,
  ) {}

  async run(now: Date): Promise<ExpiryRunResult> {
    const due = await this.prisma.serviceRequest.findMany({
      where: { status: 'pending', expiresAt: { lte: now } },
      select: { id: true },
      orderBy: [{ expiresAt: 'asc' }, { id: 'asc' }],
      take: EXPIRY_BATCH,
    });
    const expired: string[] = [];
    for (const { id } of due) {
      try {
        if (await this.expireOne(id, now)) expired.push(id);
      } catch (e) {
        this.logger.error(`expiring ${id} failed: ${e instanceof Error ? e.message : String(e)}`); // next row still runs
      }
    }
    for (const id of expired) await this.mailer.expired(id); // after commit; never throws (D8)
    const tokens = await this.prisma.refreshToken.deleteMany({ where: { expiresAt: { lte: now } } });
    return { expired: expired.length, refreshTokensDeleted: tokens.count };
  }

  /** One row, one transaction. Idempotent: the lock plus the status re-check make a second run a no-op. */
  private expireOne(id: string, now: Date): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      await lockRequestById(tx, id);
      const machine = await loadMachine(tx, id);
      if (machine.status !== 'pending') return false; // a person or another run got there first
      assertTransition(machine, 'expired', { kind: 'system' }, now);
      await applyStatus(tx, id, { to: 'expired', actor: 'system', actorUserId: null, now });
      return true;
    });
  }
}
```
2. In `requests.module.ts`: import `ExpiryJob`, add it to `providers`, and add `exports: [ExpiryJob],`.
**Test:** in T33 (needs Postgres + FakeClock).
**Verify:** `pnpm --filter @fixit/api typecheck && pnpm --filter @fixit/api lint` green. `pnpm format && VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git add -A && git commit -m "feat(api): expiry job for lapsed pending requests (M18-T25)"`

---

### T26 — `ExpiryScheduler` every minute, only when `ENABLE_JOBS`
- [ ] done
**Files:** `api/src/modules/requests/expiry.scheduler.ts`, `api/src/modules/requests/expiry.scheduler.test.ts`, `api/src/modules/requests/jobs.module.ts`, `api/src/app.module.ts`, `api/test/jobs.int.test.ts`
**Context:** ARCH §7.4 (`@Cron('* * * * *')`), §7.10 / §10.3 `ENABLE_JOBS` (true in dev/prod, false in tests); D-10; `Clock`.
**Do:**
1. Create `api/src/modules/requests/expiry.scheduler.ts`:
```ts
import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { Clock } from '../../infra/clock/clock';
import { ExpiryJob } from './expiry.job';

/** Runs the expiry sweep every minute (D7). Registered only when ENABLE_JOBS=true (JobsModule). */
@Injectable()
export class ExpiryScheduler {
  private readonly logger = new Logger('ExpiryScheduler');
  private running = false;

  constructor(
    private readonly job: ExpiryJob,
    private readonly clock: Clock,
  ) {}

  @Cron(CronExpression.EVERY_MINUTE, { name: 'request-expiry' })
  async tick(): Promise<void> {
    if (this.running) return; // the previous run is still going; skip this minute
    this.running = true;
    try {
      const r = await this.job.run(this.clock.now());
      if (r.expired > 0) this.logger.log(`expired ${String(r.expired)} request(s)`);
    } catch (e) {
      this.logger.error(`expiry run failed: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      this.running = false;
    }
  }
}
```
2. Create `api/src/modules/requests/jobs.module.ts`:
```ts
import { Module } from '@nestjs/common';
import { ExpiryScheduler } from './expiry.scheduler';
import { RequestsModule } from './requests.module';

/** In-process cron jobs (D7). AppModule imports this only when ENABLE_JOBS=true. */
@Module({ imports: [RequestsModule], providers: [ExpiryScheduler] })
export class JobsModule {}
```
3. In `api/src/app.module.ts`: add `import { ScheduleModule } from '@nestjs/schedule';` and `import { JobsModule } from './modules/requests/jobs.module';`; at the end of the `imports` array (after `RequestsModule,`) add:
```ts
        ...(env.ENABLE_JOBS ? [ScheduleModule.forRoot(), JobsModule] : []), // tests: ENABLE_JOBS=false, call ExpiryJob.run directly
```
**Test:** create `api/src/modules/requests/expiry.scheduler.test.ts`:
```ts
import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../infra/clock/clock';
import type { ExpiryJob, ExpiryRunResult } from './expiry.job';
import { ExpiryScheduler } from './expiry.scheduler';

class SlowJob {
  readonly calls: Date[] = [];
  private finish: (() => void) | null = null;
  run(now: Date): Promise<ExpiryRunResult> {
    this.calls.push(now);
    return new Promise((resolve) => {
      this.finish = () => {
        resolve({ expired: 0, refreshTokensDeleted: 0 });
      };
    });
  }
  release(): void {
    this.finish?.();
  }
}

describe('ExpiryScheduler (D-10)', () => {
  it('runs the job with the clock time and never overlaps itself', async () => {
    const job = new SlowJob();
    const clock = new FakeClock(new Date('2026-11-22T04:30:00.000Z'));
    // Only run() is called by the scheduler, so the fake stands in for the DI class.
    const s = new ExpiryScheduler(job as unknown as ExpiryJob, clock);
    const first = s.tick();
    await s.tick(); // still running → skipped
    expect(job.calls).toEqual([new Date('2026-11-22T04:30:00.000Z')]);
    job.release();
    await first;
    clock.advance(60_000);
    const second = s.tick();
    job.release();
    await second;
    expect(job.calls).toHaveLength(2);
    expect(job.calls[1]?.toISOString()).toBe('2026-11-22T04:31:00.000Z');
  });
});
```
**Do step 4:** create `api/test/jobs.int.test.ts` (boots the real AppModule with jobs on, so a wiring mistake fails `pnpm verify`):
```ts
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ExpiryScheduler } from '../src/modules/requests/expiry.scheduler';
import { createTestApp, type TestHarness } from './app';

let h: TestHarness;
beforeAll(async () => {
  h = await createTestApp({ env: { ENABLE_JOBS: 'true' } });
});
afterAll(async () => {
  await h.close(); // stops the cron
});

describe('ENABLE_JOBS=true (D-10)', () => {
  it('registers the expiry scheduler', () => {
    expect(h.app.get(ExpiryScheduler)).toBeInstanceOf(ExpiryScheduler);
  });
});
```
**Verify:** `VITEST_MAX_WORKERS=1 pnpm --filter @fixit/api test:unit -- src/modules/requests/expiry.scheduler.test.ts` green; `VITEST_MAX_WORKERS=1 pnpm --filter @fixit/api test:int -- test/jobs.int.test.ts` green (a boot error here: **STOP** with a blocker). `pnpm format && VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git add -A && git commit -m "feat(api): run the expiry job every minute when jobs are enabled (M18-T26)"`

---

### T27 — Integration: create and eligibility
- [ ] done
**Files:** `api/test/requests-create.int.test.ts`
**Context:** A11, BR-16/23/31/33/34; milestone AC3 (API side), AC6 (`own_listing`, `town_not_served`, date window per D-4); S3.E7 order; SPEC §8.6 new-request subject; decision 004.
**Do:** create `api/test/requests-create.int.test.ts`:
```ts
import { CustomerRequestView, Eligibility, ErrorEnvelope, expiresAt } from '@fixit/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mailDay } from '../src/infra/mail/templates/requests';
import { createTestApp, TEST_NOW, type TestHarness } from './app';
import { resetDb } from './db';
import { createDraft, createListing, seedProviderCatalog, type Persona } from './providers';
import { createBody, createCustomer, day, seedRequest, TODAY } from './requests';

let h: TestHarness;
beforeAll(async () => {
  h = await createTestApp();
  await resetDb(h.prisma);
  await seedProviderCatalog(h.prisma);
});
afterAll(async () => {
  await h.close();
});

type Auth = { Authorization: string };
const post = (auth: Auth, body: Record<string, unknown>) =>
  request(h.server).post('/api/me/requests').set(auth).send(body);
const ruleOf = (body: unknown) => ErrorEnvelope.parse(body).error.details?.rule;

describe('POST /me/requests (A11)', () => {
  it('creates Pending FX-2062 with snapshot, deadline and history; saves the mobile; emails the provider (AC3)', async () => {
    const l = await createListing(h.prisma, { businessName: 'Bell & Sons Plumbing' });
    const c = await createCustomer(h.prisma, { mobile: null });
    h.mail.clear();
    const res = await post(
      c.auth,
      await createBody(h.prisma, l.providerId, { mobile: '077 123 4567', addressLine2: '' }),
    ).expect(200);
    const v = CustomerRequestView.parse(res.body);
    expect(v.ref).toBe('FX-2062'); // first nextval after resetDb (ARCH §7.5)
    expect(v).toMatchObject({
      status: 'pending',
      preferredDate: day(3),
      slot: 'morning',
      agreedPrice: null,
      addressLine2: null,
      customerMobile: '+94771234567',
      canCancel: true,
      review: null,
    });
    expect(v.town.id).toBe('colombo');
    expect(v.service).toEqual({ name: 'Leak repair', price: 2500, unit: 'per_hour' });
    expect(v.expiresAt).toBe(expiresAt(TEST_NOW, day(3)).toISOString()); // BR-31
    expect(v.history).toEqual([
      { status: 'pending', at: TEST_NOW.toISOString(), actor: 'customer', actorName: null, reason: null },
    ]);
    expect(v.provider).toMatchObject({ id: l.providerId, businessName: 'Bell & Sons Plumbing', listed: true, mobile: null });
    expect((await h.prisma.user.findUniqueOrThrow({ where: { id: c.id } })).mobile).toBe('+94771234567'); // BR-23
    expect(h.mail.outbox).toHaveLength(1);
    const mail = h.mail.outbox[0];
    expect(mail?.to).toBe(l.email);
    expect(mail?.subject).toBe(`New request FX-2062: Leak repair on ${mailDay(day(3))}`);
    expect(mail?.text).toContain('Olivia M.');
    expect(mail?.text).not.toContain('42 Galle Road'); // pending: no address for the provider (§6.3)
    expect(mail?.text).toContain('http://localhost:5173/dashboard/requests/FX-2062');
  });

  it('own listing → 422 own_listing (AC6, BR-16)', async () => {
    const l = await createListing(h.prisma);
    const res = await post(l.auth, await createBody(h.prisma, l.providerId)).expect(422);
    expect(ruleOf(res.body)).toBe('own_listing');
  });

  it('town not served → 422 town_not_served (AC6)', async () => {
    const l = await createListing(h.prisma);
    const c = await createCustomer(h.prisma);
    const res = await post(c.auth, await createBody(h.prisma, l.providerId, { townId: 'dehiwala-mount-lavinia' })).expect(422);
    expect(ruleOf(res.body)).toBe('town_not_served');
  });

  it("another listing's service → 422 service_not_offered", async () => {
    const l = await createListing(h.prisma);
    const other = await createListing(h.prisma);
    const c = await createCustomer(h.prisma);
    const foreign = await createBody(h.prisma, other.providerId);
    const res = await post(c.auth, await createBody(h.prisma, l.providerId, { serviceId: foreign.serviceId })).expect(422);
    expect(ruleOf(res.body)).toBe('service_not_offered');
  });

  it('paused → provider_paused; draft or unknown → provider_unavailable', async () => {
    const c = await createCustomer(h.prisma);
    const paused = await createListing(h.prisma);
    await h.prisma.providerProfile.update({ where: { id: paused.providerId }, data: { paused: true } });
    expect(ruleOf((await post(c.auth, await createBody(h.prisma, paused.providerId)).expect(422)).body)).toBe('provider_paused');
    const draft = await createDraft(h.prisma, { step: 5 });
    expect(ruleOf((await post(c.auth, await createBody(h.prisma, draft.providerId)).expect(422)).body)).toBe('provider_unavailable');
    const unknown = { ...(await createBody(h.prisma, paused.providerId)), providerId: 'nope' };
    expect(ruleOf((await post(c.auth, unknown).expect(422)).body)).toBe('provider_unavailable');
  });

  it('unconfirmed email → email_unconfirmed; no mobile anywhere → mobile_missing', async () => {
    const l = await createListing(h.prisma);
    const unconfirmed = await createCustomer(h.prisma, { confirmed: false });
    expect(ruleOf((await post(unconfirmed.auth, await createBody(h.prisma, l.providerId)).expect(422)).body)).toBe('email_unconfirmed');
    const noMobile = await createCustomer(h.prisma, { mobile: null });
    expect(ruleOf((await post(noMobile.auth, await createBody(h.prisma, l.providerId)).expect(422)).body)).toBe('mobile_missing');
  });

  it('BR-33: an open request with this provider → open_with_provider + ref; 5 open → open_limit_reached', async () => {
    const c = await createCustomer(h.prisma);
    const listings: Persona[] = [];
    for (let i = 0; i < 6; i++) listings.push(await createListing(h.prisma));
    const [first, ...rest] = listings;
    if (first === undefined) throw new Error('no listing');
    const open = await seedRequest(h.prisma, { customer: c, provider: first });
    const again = await post(c.auth, await createBody(h.prisma, first.providerId)).expect(422);
    expect(ErrorEnvelope.parse(again.body).error.details).toEqual({ rule: 'open_with_provider', ref: open.ref });
    for (const l of rest.slice(0, 4)) await seedRequest(h.prisma, { customer: c, provider: l, status: 'accepted' });
    const sixth = rest[4];
    if (sixth === undefined) throw new Error('no sixth listing');
    expect(ruleOf((await post(c.auth, await createBody(h.prisma, sixth.providerId)).expect(422)).body)).toBe('open_limit_reached');
  });

  it('date tomorrow−1 or past +60 → 422 date_out_of_window (AC6 via decision 004, D-4); malformed → 400', async () => {
    const l = await createListing(h.prisma);
    const c = await createCustomer(h.prisma);
    for (const preferredDate of [TODAY, day(61)])
      expect(ruleOf((await post(c.auth, await createBody(h.prisma, l.providerId, { preferredDate })).expect(422)).body)).toBe(
        'date_out_of_window',
      );
    const bad = await post(c.auth, await createBody(h.prisma, l.providerId, { preferredDate: '2026-13-01' })).expect(400);
    expect(ErrorEnvelope.parse(bad.body).error.fieldErrors?.preferredDate).toBeDefined();
    const empty = await post(c.auth, await createBody(h.prisma, l.providerId, { preferredDate: '' })).expect(400);
    expect(ErrorEnvelope.parse(empty.body).error.fieldErrors?.preferredDate).toEqual(['Choose a date.']);
  });

  it('body errors use the SPEC copy (400)', async () => {
    const l = await createListing(h.prisma);
    const c = await createCustomer(h.prisma);
    const res = await post(c.auth, { providerId: l.providerId, serviceId: '', description: 'too short' }).expect(400);
    const fe = ErrorEnvelope.parse(res.body).error.fieldErrors;
    expect(fe?.serviceId).toEqual(['Choose a service.']);
    expect(fe?.description).toEqual(['Describe the job in at least 20 characters.']);
  });
});

describe('GET /me/request-eligibility/:providerId (F-14, S3.E7)', () => {
  const eligibility = async (auth: Auth, providerId: string) =>
    Eligibility.parse(
      (await request(h.server).get(`/api/me/request-eligibility/${providerId}`).set(auth).expect(200)).body,
    );

  it('ok · own_listing · provider_paused · provider_unavailable · email_unconfirmed', async () => {
    const l = await createListing(h.prisma);
    const c = await createCustomer(h.prisma);
    expect(await eligibility(c.auth, l.providerId)).toEqual({ state: 'ok' });
    expect(await eligibility(l.auth, l.providerId)).toEqual({ state: 'own_listing' });
    expect(await eligibility(c.auth, 'nope')).toEqual({ state: 'provider_unavailable' });
    const unconfirmed = await createCustomer(h.prisma, { confirmed: false });
    expect(await eligibility(unconfirmed.auth, l.providerId)).toEqual({ state: 'email_unconfirmed' });
    await h.prisma.providerProfile.update({ where: { id: l.providerId }, data: { paused: true } });
    expect(await eligibility(c.auth, l.providerId)).toEqual({ state: 'provider_paused' });
  });

  it('open_with_provider carries the ref; 5 open → open_limit_reached', async () => {
    const c = await createCustomer(h.prisma);
    const target = await createListing(h.prisma);
    const open = await seedRequest(h.prisma, { customer: c, provider: target });
    expect(await eligibility(c.auth, target.providerId)).toEqual({ state: 'open_with_provider', ref: open.ref });
    for (let i = 0; i < 4; i++) await seedRequest(h.prisma, { customer: c, provider: await createListing(h.prisma) });
    expect(await eligibility(c.auth, (await createListing(h.prisma)).providerId)).toEqual({ state: 'open_limit_reached' });
  });
});
```
**Verify:** `VITEST_MAX_WORKERS=1 pnpm --filter @fixit/api test:int -- test/requests-create.int.test.ts` green. If a test fails because the API disagrees with the MSW handler for the same input, **STOP** with a blocker (don't change the expectation). `pnpm format && VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git add -A && git commit -m "test(api): create request and eligibility rules (M18-T27)"`

---

### T28 — Integration: concurrency (AC4)
- [ ] done
**Files:** `api/test/requests-concurrency.int.test.ts`
**Context:** milestone AC4; ARCH §7.4 (customer row lock on create; request row lock on transitions), D6; D-6. The two creates must target **different** providers (the same provider would fail `open_with_provider` first).
**Do:** create `api/test/requests-concurrency.int.test.ts`:
```ts
import { ErrorEnvelope } from '@fixit/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestApp, type TestHarness } from './app';
import { resetDb } from './db';
import { createListing, seedProviderCatalog } from './providers';
import { createBody, createCustomer, seedRequest } from './requests';

let h: TestHarness;
beforeAll(async () => {
  h = await createTestApp();
  await resetDb(h.prisma);
  await seedProviderCatalog(h.prisma);
});
afterAll(async () => {
  await h.close();
});

describe('races (AC4)', () => {
  it('two simultaneous creates at 4 open → exactly one 200, the other 422 open_limit_reached', async () => {
    const c = await createCustomer(h.prisma);
    for (let i = 0; i < 4; i++) await seedRequest(h.prisma, { customer: c, provider: await createListing(h.prisma) });
    const a = await createListing(h.prisma);
    const b = await createListing(h.prisma);
    const [bodyA, bodyB] = [await createBody(h.prisma, a.providerId), await createBody(h.prisma, b.providerId)];
    const [r1, r2] = await Promise.all([
      request(h.server).post('/api/me/requests').set(c.auth).send(bodyA),
      request(h.server).post('/api/me/requests').set(c.auth).send(bodyB),
    ]);
    expect([r1.status, r2.status].sort()).toEqual([200, 422]);
    const loser = r1.status === 422 ? r1 : r2;
    expect(ErrorEnvelope.parse(loser.body).error.details?.rule).toBe('open_limit_reached');
    expect(await h.prisma.serviceRequest.count({ where: { customerId: c.id, status: { in: ['pending', 'accepted'] } } })).toBe(5);
  });

  it('two simultaneous accepts → one 200, one 409 INVALID_TRANSITION; one event, one email', async () => {
    const l = await createListing(h.prisma);
    const c = await createCustomer(h.prisma);
    const r = await seedRequest(h.prisma, { customer: c, provider: l });
    h.mail.clear();
    const accept = () => request(h.server).post(`/api/me/provider/requests/${r.ref}/accept`).set(l.auth).send({});
    const [a1, a2] = await Promise.all([accept(), accept()]);
    expect([a1.status, a2.status].sort()).toEqual([200, 409]);
    const loser = a1.status === 409 ? a1 : a2;
    const err = ErrorEnvelope.parse(loser.body).error;
    expect(err.code).toBe('INVALID_TRANSITION');
    expect(err.details).toEqual({ reason: 'invalid_transition', status: 'accepted' });
    expect(await h.prisma.requestStatusEvent.count({ where: { requestId: r.id, status: 'accepted' } })).toBe(1);
    expect(h.mail.outbox.filter((m) => m.to === c.email)).toHaveLength(1);
  });
});
```
**Verify:** run the file 3 times: `for i in 1 2 3; do VITEST_MAX_WORKERS=1 pnpm --filter @fixit/api test:int -- test/requests-concurrency.int.test.ts || break; done` → green every time. A flaky result means the lock is missing or taken after the read: re-check T8/T15/T21 against D-6; if still flaky, **STOP** with a blocker. `pnpm format && VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git add -A && git commit -m "test(api): concurrent create and double accept (M18-T28)"`

---

### T29 — Integration: my requests, detail, cancel
- [ ] done
**Files:** `api/test/requests-customer.int.test.ts`
**Context:** F-12, F-13, A12, BR-30; S14 (counts, groups, 20 per page, newest update first), S15; milestone AC6 (`past_cancel_deadline` at 00:00 Colombo on the preferred date); D-3, D-5; SPEC §8.6 `{Olivia M.} cancelled request {ref}`.
**Do:** create `api/test/requests-customer.int.test.ts`:
```ts
import { cancelDeadline, CustomerRequestView, ErrorEnvelope, MyRequestList } from '@fixit/contracts';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createTestApp, TEST_NOW, type TestHarness } from './app';
import { resetDb } from './db';
import { createListing, seedProviderCatalog } from './providers';
import { createCustomer, day, hoursBefore, seedRequest } from './requests';

let h: TestHarness;
beforeAll(async () => {
  h = await createTestApp();
  await resetDb(h.prisma);
  await seedProviderCatalog(h.prisma);
});
afterEach(() => {
  h.clock.set(TEST_NOW);
});
afterAll(async () => {
  await h.close();
});

type Auth = { Authorization: string };
const list = async (auth: Auth, query: Record<string, string> = {}) =>
  MyRequestList.parse((await request(h.server).get('/api/me/requests').query(query).set(auth).expect(200)).body);
const cancel = (auth: Auth, ref: string, body: object = {}) =>
  request(h.server).post(`/api/me/requests/${ref}/cancel`).set(auth).send(body);

describe('GET /me/requests (F-12, S14)', () => {
  it('own rows only, newest update first, counts per group, 20 per page', async () => {
    const l = await createListing(h.prisma);
    const c = await createCustomer(h.prisma);
    const other = await createCustomer(h.prisma);
    for (let i = 0; i < 21; i++)
      await seedRequest(h.prisma, { customer: c, provider: l, status: 'declined', createdAt: hoursBefore(10 + i) });
    await seedRequest(h.prisma, { customer: c, provider: l, status: 'pending' });
    await seedRequest(h.prisma, { customer: c, provider: l, status: 'accepted' });
    await seedRequest(h.prisma, { customer: c, provider: l, status: 'completed', preferredDate: day(0) });
    const foreign = await seedRequest(h.prisma, { customer: other, provider: l });
    const all = await list(c.auth);
    expect(all.counts).toEqual({ all: 24, open: 2, completed: 1, closed: 21 });
    expect([all.total, all.totalPages, all.pageSize, all.items.length]).toEqual([24, 2, 20, 20]);
    const updated = all.items.map((v) => v.updatedAt);
    expect(updated).toEqual([...updated].sort().reverse());
    expect(all.items.map((v) => v.ref)).not.toContain(foreign.ref);
    const closedPage2 = await list(c.auth, { status: 'closed', page: '2' });
    expect([closedPage2.total, closedPage2.items.length]).toEqual([21, 1]);
    expect((await list(c.auth, { status: 'open' })).items.map((v) => v.status).sort()).toEqual(['accepted', 'pending']);
    expect((await list(c.auth, { status: 'bogus' })).total).toBe(24); // invalid → default (all)
  });
  it('a customer with no requests gets an empty first page', async () => {
    const c = await createCustomer(h.prisma);
    expect(await list(c.auth)).toMatchObject({ items: [], total: 0, totalPages: 0, counts: { all: 0, open: 0, completed: 0, closed: 0 } });
  });
});

describe('GET /me/requests/:ref (S15)', () => {
  it("another customer's, unknown or malformed ref → 404", async () => {
    const l = await createListing(h.prisma);
    const c = await createCustomer(h.prisma);
    const other = await createCustomer(h.prisma);
    const r = await seedRequest(h.prisma, { customer: c, provider: l });
    await request(h.server).get(`/api/me/requests/${r.ref}`).set(c.auth).expect(200);
    await request(h.server).get(`/api/me/requests/${r.ref}`).set(other.auth).expect(404);
    await request(h.server).get('/api/me/requests/FX-99999').set(c.auth).expect(404);
    await request(h.server).get('/api/me/requests/nope').set(c.auth).expect(404);
  });
});

describe('POST /me/requests/:ref/cancel (A12, BR-30)', () => {
  it('pending → cancelled by you with the reason; the provider is emailed', async () => {
    const l = await createListing(h.prisma, { businessName: 'Bell & Sons Plumbing' });
    const c = await createCustomer(h.prisma, { fullName: 'Olivia Martinez' });
    const r = await seedRequest(h.prisma, { customer: c, provider: l });
    h.mail.clear();
    const v = CustomerRequestView.parse((await cancel(c.auth, r.ref, { reason: 'Plans changed.' }).expect(200)).body);
    expect(v).toMatchObject({ status: 'cancelled', closedBy: 'customer', reason: 'Plans changed.', canCancel: false });
    expect(v.provider.mobile).toBeNull();
    expect(v.history.at(-1)).toEqual({
      status: 'cancelled',
      at: TEST_NOW.toISOString(),
      actor: 'customer',
      actorName: null,
      reason: 'Plans changed.',
    });
    expect(h.mail.outbox).toHaveLength(1);
    expect(h.mail.outbox[0]).toMatchObject({ to: l.email, subject: `Olivia M. cancelled request ${r.ref}` });
    expect(h.mail.outbox[0]?.text).toContain('Their reason: Plans changed.');
  });

  it('accepted: allowed until 23:59 the day before; at 00:00 Colombo on the preferred date → 409 past_cancel_deadline (AC6)', async () => {
    const l = await createListing(h.prisma);
    const c = await createCustomer(h.prisma);
    const early = await seedRequest(h.prisma, { customer: c, provider: l, status: 'accepted', preferredDate: day(2) });
    const late = await seedRequest(h.prisma, { customer: c, provider: l, status: 'accepted', preferredDate: day(2) });
    const deadline = cancelDeadline(day(2)); // 00:00 Colombo on the preferred date
    h.clock.set(new Date(deadline.getTime() - 60_000));
    await cancel(c.auth, early.ref).expect(200);
    h.clock.set(deadline);
    const res = await cancel(c.auth, late.ref).expect(409);
    const err = ErrorEnvelope.parse(res.body).error;
    expect(err.code).toBe('INVALID_TRANSITION');
    expect(err.details).toEqual({ reason: 'past_cancel_deadline', status: 'accepted' });
    expect((await h.prisma.serviceRequest.findUniqueOrThrow({ where: { id: late.id } })).status).toBe('accepted');
  });

  it('final → 409 final_status; lapsed pending → 409 expired and canCancel false (D-5); other customer → 404', async () => {
    const l = await createListing(h.prisma);
    const c = await createCustomer(h.prisma);
    const other = await createCustomer(h.prisma);
    const done = await seedRequest(h.prisma, { customer: c, provider: l, status: 'completed', preferredDate: day(0) });
    expect(ErrorEnvelope.parse((await cancel(c.auth, done.ref).expect(409)).body).error.details?.reason).toBe('final_status');
    const lapsed = await seedRequest(h.prisma, { customer: c, provider: l, createdAt: hoursBefore(80), preferredDate: day(10) });
    expect(ErrorEnvelope.parse((await cancel(c.auth, lapsed.ref).expect(409)).body).error.details?.reason).toBe('expired');
    const view = CustomerRequestView.parse((await request(h.server).get(`/api/me/requests/${lapsed.ref}`).set(c.auth).expect(200)).body);
    expect([view.status, view.canCancel]).toEqual(['pending', false]); // flips to expired at the next sweep
    const pending = await seedRequest(h.prisma, { customer: c, provider: l });
    await cancel(other.auth, pending.ref).expect(404);
  });

  it('a reason over 500 characters → 400 with the SPEC message', async () => {
    const l = await createListing(h.prisma);
    const c = await createCustomer(h.prisma);
    const r = await seedRequest(h.prisma, { customer: c, provider: l });
    const res = await cancel(c.auth, r.ref, { reason: 'x'.repeat(501) }).expect(400);
    expect(ErrorEnvelope.parse(res.body).error.fieldErrors?.reason).toEqual(['Keep the reason under 500 characters.']);
  });
});
```
**Verify:** `VITEST_MAX_WORKERS=1 pnpm --filter @fixit/api test:int -- test/requests-customer.int.test.ts` green. `pnpm format && VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git add -A && git commit -m "test(api): my requests, detail and cancel (M18-T29)"`

---

### T30 — Integration: provider inbox, accept, decline, agreed price
- [ ] done
**Files:** `api/test/requests-provider.int.test.ts`
**Context:** F-17, F-18, F-19, F-27, A13–A15; S21 (Pending tab most urgent first, search by name/ref, counts after search); M10 D-3 (search sees only what the provider sees); milestone AC3 (accept with LKR 6,500 → email with phone and price, S15 shows mobile + price, S22 full contact), AC7 (tiles and sidebar badge); `Me.provider.pendingRequestCount` (`account/me.service.ts`), dashboard (decision 010 §12).
**Do:** create `api/test/requests-provider.int.test.ts`:
```ts
import {
  CustomerRequestView,
  ErrorEnvelope,
  Me,
  ProviderDashboard,
  ProviderRequestList,
  ProviderRequestView,
} from '@fixit/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestApp, type TestHarness } from './app';
import { resetDb } from './db';
import { createListing, seedProviderCatalog, type Persona } from './providers';
import {
  createCustomer,
  day,
  hoursBefore,
  PRIVATE_ADDRESS_1,
  PRIVATE_ADDRESS_2,
  seedRequest,
} from './requests';

let h: TestHarness;
beforeAll(async () => {
  h = await createTestApp();
  await resetDb(h.prisma);
  await seedProviderCatalog(h.prisma);
});
afterAll(async () => {
  await h.close();
});

const inbox = async (l: Persona, query: Record<string, string> = {}) =>
  ProviderRequestList.parse(
    (await request(h.server).get('/api/me/provider/requests').query(query).set(l.auth).expect(200)).body,
  );
const act = (l: Persona, ref: string, action: 'accept' | 'decline', body: object = {}) =>
  request(h.server).post(`/api/me/provider/requests/${ref}/${action}`).set(l.auth).send(body);
const price = (l: Persona, ref: string, body: object) =>
  request(h.server).put(`/api/me/provider/requests/${ref}/agreed-price`).set(l.auth).send(body);

describe('GET /me/provider/requests (S21, D-8)', () => {
  it('Pending tab most urgent first; search sees only what the provider sees; counts after search', async () => {
    const l = await createListing(h.prisma);
    const olivia = await createCustomer(h.prisma, { fullName: 'Olivia Martinez' });
    const ama = await createCustomer(h.prisma, { fullName: 'Ama Perera' });
    const later = await seedRequest(h.prisma, { customer: olivia, provider: l, preferredDate: day(10), createdAt: hoursBefore(2) });
    const sooner = await seedRequest(h.prisma, { customer: ama, provider: l, preferredDate: day(2) });
    const accepted = await seedRequest(h.prisma, { customer: olivia, provider: l, status: 'accepted' });
    expect((await inbox(l, { status: 'pending' })).items.map((v) => v.ref)).toEqual([sooner.ref, later.ref]);
    const all = await inbox(l);
    expect(all.counts).toMatchObject({ all: 3, pending: 2, accepted: 1 });
    const byFullName = await inbox(l, { q: 'Martinez' }); // a pending row shows only "Olivia M."
    expect(byFullName.items.map((v) => v.ref)).toEqual([accepted.ref]);
    expect(byFullName.counts.all).toBe(1);
    expect((await inbox(l, { q: 'olivia m' })).items.map((v) => v.ref).sort()).toEqual([accepted.ref, later.ref].sort());
    expect((await inbox(l, { q: sooner.ref })).items.map((v) => v.ref)).toEqual([sooner.ref]);
  });
  it("another provider's ref → 404 on the detail", async () => {
    const l = await createListing(h.prisma);
    const other = await createListing(h.prisma);
    const r = await seedRequest(h.prisma, { customer: await createCustomer(h.prisma), provider: l });
    await request(h.server).get(`/api/me/provider/requests/${r.ref}`).set(l.auth).expect(200);
    await request(h.server).get(`/api/me/provider/requests/${r.ref}`).set(other.auth).expect(404);
  });
});

describe('accept (A13, AC3)', () => {
  it('accept with LKR 6,500 → contact both ways; the customer is emailed with phone and price', async () => {
    const l = await createListing(h.prisma, { businessName: 'Bell & Sons Plumbing', mobile: '+94771112233' });
    const c = await createCustomer(h.prisma, { fullName: 'Olivia Martinez' });
    const r = await seedRequest(h.prisma, { customer: c, provider: l });
    h.mail.clear();
    const v = ProviderRequestView.parse((await act(l, r.ref, 'accept', { agreedPrice: 6500 }).expect(200)).body);
    expect(v).toMatchObject({ status: 'accepted', agreedPrice: 6500, closedBy: null });
    expect(v.customer).toEqual({
      revealed: true,
      displayName: 'Olivia M.',
      fullName: 'Olivia Martinez',
      mobile: c.mobile,
      addressLine1: PRIVATE_ADDRESS_1,
      addressLine2: PRIVATE_ADDRESS_2,
    });
    expect(v.history.map((e) => [e.status, e.actor])).toEqual([
      ['pending', 'customer'],
      ['accepted', 'provider'],
    ]);
    expect(h.mail.outbox).toHaveLength(1);
    const mail = h.mail.outbox[0];
    expect(mail).toMatchObject({ to: c.email, subject: `Bell & Sons Plumbing accepted your request ${r.ref}` });
    expect(mail?.text).toContain('+94 77 111 2233');
    expect(mail?.text).toContain('LKR 6,500');
    const s15 = CustomerRequestView.parse((await request(h.server).get(`/api/me/requests/${r.ref}`).set(c.auth).expect(200)).body);
    expect([s15.provider.mobile, s15.agreedPrice]).toEqual(['+94771112233', 6500]);
  });

  it('another provider → 404; a lapsed pending → 409 expired; price 6.5 → 400 SPEC copy', async () => {
    const l = await createListing(h.prisma);
    const other = await createListing(h.prisma);
    const c = await createCustomer(h.prisma);
    const r = await seedRequest(h.prisma, { customer: c, provider: l });
    await act(other, r.ref, 'accept').expect(404);
    const bad = await act(l, r.ref, 'accept', { agreedPrice: 6.5 }).expect(400);
    expect(ErrorEnvelope.parse(bad.body).error.fieldErrors?.agreedPrice).toEqual(['Enter a whole amount in rupees, like 6500.']);
    const lapsed = await seedRequest(h.prisma, { customer: c, provider: l, createdAt: hoursBefore(80), preferredDate: day(10) });
    expect(ErrorEnvelope.parse((await act(l, lapsed.ref, 'accept').expect(409)).body).error.details).toEqual({
      reason: 'expired',
      status: 'pending',
    });
  });

  it('the New requests tile and the sidebar badge count drop after accepting (AC7)', async () => {
    const l = await createListing(h.prisma);
    const c = await createCustomer(h.prisma);
    const r = await seedRequest(h.prisma, { customer: c, provider: l });
    const counts = async () => {
      const me = Me.parse((await request(h.server).get('/api/auth/me').set(l.auth).expect(200)).body);
      const d = ProviderDashboard.parse((await request(h.server).get('/api/me/provider/dashboard').set(l.auth).expect(200)).body);
      return [me.provider?.pendingRequestCount, d.stats.pending, d.stats.accepted];
    };
    expect(await counts()).toEqual([1, 1, 0]);
    await act(l, r.ref, 'accept').expect(200);
    expect(await counts()).toEqual([0, 0, 1]);
  });
});

describe('decline (A14)', () => {
  it('declines with a reason the customer sees; contact stays hidden; the customer is emailed', async () => {
    const l = await createListing(h.prisma, { businessName: 'Bell & Sons Plumbing' });
    const c = await createCustomer(h.prisma);
    const r = await seedRequest(h.prisma, { customer: c, provider: l });
    h.mail.clear();
    const v = ProviderRequestView.parse((await act(l, r.ref, 'decline', { reason: 'Fully booked that week.' }).expect(200)).body);
    expect(v).toMatchObject({ status: 'declined', closedBy: 'provider', reason: 'Fully booked that week.' });
    expect(v.customer.revealed).toBe(false);
    expect(h.mail.outbox[0]).toMatchObject({ to: c.email, subject: `Bell & Sons Plumbing declined your request ${r.ref}` });
    expect(h.mail.outbox[0]?.text).toContain('Their reason: Fully booked that week.');
    const s15 = CustomerRequestView.parse((await request(h.server).get(`/api/me/requests/${r.ref}`).set(c.auth).expect(200)).body);
    expect([s15.status, s15.reason]).toEqual(['declined', 'Fully booked that week.']);
    await act(l, r.ref, 'decline').expect(409); // final now
  });
});

describe('PUT …/agreed-price (A15)', () => {
  it('sets and clears while accepted, the customer sees it, no email; pending → 409 invalid_transition', async () => {
    const l = await createListing(h.prisma);
    const c = await createCustomer(h.prisma);
    const r = await seedRequest(h.prisma, { customer: c, provider: l, status: 'accepted' });
    h.mail.clear();
    expect(ProviderRequestView.parse((await price(l, r.ref, { agreedPrice: 7000 }).expect(200)).body).agreedPrice).toBe(7000);
    const s15 = CustomerRequestView.parse((await request(h.server).get(`/api/me/requests/${r.ref}`).set(c.auth).expect(200)).body);
    expect(s15.agreedPrice).toBe(7000);
    expect(ProviderRequestView.parse((await price(l, r.ref, { agreedPrice: null }).expect(200)).body).agreedPrice).toBeNull();
    expect(h.mail.outbox).toHaveLength(0);
    expect(await h.prisma.requestStatusEvent.count({ where: { requestId: r.id } })).toBe(2); // no history row
    const p = await seedRequest(h.prisma, { customer: c, provider: l });
    expect(ErrorEnvelope.parse((await price(l, p.ref, { agreedPrice: 7000 }).expect(409)).body).error.details).toEqual({
      reason: 'invalid_transition',
      status: 'pending',
    });
  });
});
```
**Verify:** `VITEST_MAX_WORKERS=1 pnpm --filter @fixit/api test:int -- test/requests-provider.int.test.ts` green. `pnpm format && VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git add -A && git commit -m "test(api): provider inbox, accept, decline and agreed price (M18-T30)"`

---

### T31 — Integration: complete
- [ ] done
**Files:** `api/test/requests-complete.int.test.ts`
**Context:** A16, F-19, BR-32; milestone AC6 (`before_preferred_date`), AC7 (review link email `{APP_ORIGIN}/requests/{ref}/review`); contracts `reviewDeadline` (30 days); M10 D-11 (omitted price = unchanged).
**Do:** create `api/test/requests-complete.int.test.ts`:
```ts
import { CustomerRequestView, ErrorEnvelope, ProviderRequestView, reviewDeadline } from '@fixit/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestApp, TEST_NOW, type TestHarness } from './app';
import { resetDb } from './db';
import { createListing, seedProviderCatalog, type Persona } from './providers';
import { createCustomer, day, seedRequest } from './requests';

let h: TestHarness;
beforeAll(async () => {
  h = await createTestApp();
  await resetDb(h.prisma);
  await seedProviderCatalog(h.prisma);
});
afterAll(async () => {
  await h.close();
});

const complete = (l: Persona, ref: string, body: object = {}) =>
  request(h.server).post(`/api/me/provider/requests/${ref}/complete`).set(l.auth).send(body);

describe('POST …/complete (A16, BR-32)', () => {
  it('before the preferred date → 409 before_preferred_date (AC6)', async () => {
    const l = await createListing(h.prisma);
    const r = await seedRequest(h.prisma, { customer: await createCustomer(h.prisma), provider: l, status: 'accepted', preferredDate: day(1) });
    const res = await complete(l, r.ref).expect(409);
    expect(ErrorEnvelope.parse(res.body).error.details).toEqual({ reason: 'before_preferred_date', status: 'accepted' });
  });

  it('on the preferred date: completed with the final price; the customer gets the review link (AC7)', async () => {
    const l = await createListing(h.prisma, { businessName: 'Bell & Sons Plumbing' });
    const c = await createCustomer(h.prisma);
    const r = await seedRequest(h.prisma, { customer: c, provider: l, status: 'accepted', preferredDate: day(0), agreedPrice: 6000 });
    h.mail.clear();
    const v = ProviderRequestView.parse((await complete(l, r.ref, { agreedPrice: 6500 }).expect(200)).body);
    expect(v).toMatchObject({
      status: 'completed',
      closedBy: 'provider',
      agreedPrice: 6500,
      completedAt: TEST_NOW.toISOString(),
      canComplete: false,
      reviewDeadline: reviewDeadline(TEST_NOW).toISOString(),
    });
    expect(v.customer.revealed).toBe(true);
    expect(h.mail.outbox).toHaveLength(1);
    expect(h.mail.outbox[0]).toMatchObject({ to: c.email, subject: 'How did Bell & Sons Plumbing do? Leave a review' });
    expect(h.mail.outbox[0]?.text).toContain(`http://localhost:5173/requests/${r.ref}/review`);
    const s15 = CustomerRequestView.parse((await request(h.server).get(`/api/me/requests/${r.ref}`).set(c.auth).expect(200)).body);
    expect(s15.review).toMatchObject({ eligible: true, deadline: reviewDeadline(TEST_NOW).toISOString(), own: null });
  });

  it('an omitted price keeps the agreed price; a pending request → 409 invalid_transition', async () => {
    const l = await createListing(h.prisma);
    const c = await createCustomer(h.prisma);
    const r = await seedRequest(h.prisma, { customer: c, provider: l, status: 'accepted', preferredDate: day(0), agreedPrice: 6000 });
    expect(ProviderRequestView.parse((await complete(l, r.ref).expect(200)).body).agreedPrice).toBe(6000);
    const p = await seedRequest(h.prisma, { customer: c, provider: l, preferredDate: day(3) });
    expect(ErrorEnvelope.parse((await complete(l, p.ref).expect(409)).body).error.details?.reason).toBe('invalid_transition');
  });
});
```
**Verify:** `VITEST_MAX_WORKERS=1 pnpm --filter @fixit/api test:int -- test/requests-complete.int.test.ts` green. `pnpm format && VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git add -A && git commit -m "test(api): complete a request and email the review link (M18-T31)"`

---

### T32 — Integration: privacy probe on every view (AC1)
- [ ] done
**Files:** `api/test/requests-privacy.int.test.ts`
**Context:** milestone AC1 (no customer mobile/address/full name in a pending/declined/cancelled/expired `ProviderRequestView`; no provider mobile in a pending `CustomerRequestView`); PRODUCT §6.3 (emails never shown to the other party); D18; distinct mobiles from T5.
**Do:** create `api/test/requests-privacy.int.test.ts`:
```ts
import { ProviderRequestList, type RequestStatus } from '@fixit/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestApp, type TestHarness } from './app';
import { resetDb } from './db';
import { createListing, seedProviderCatalog, type Persona } from './providers';
import {
  createCustomer,
  day,
  nextMobile,
  PRIVATE_ADDRESS_1,
  PRIVATE_ADDRESS_2,
  seedRequest,
  type Customer,
} from './requests';

const STATUSES: readonly RequestStatus[] = ['pending', 'accepted', 'declined', 'cancelled', 'expired', 'completed'];
const HIDDEN: readonly RequestStatus[] = ['pending', 'declined', 'cancelled', 'expired'];

let h: TestHarness;
let l: Persona;
let providerMobile: string;
let c: Customer;
const refs = new Map<RequestStatus, string>();

beforeAll(async () => {
  h = await createTestApp();
  await resetDb(h.prisma);
  await seedProviderCatalog(h.prisma);
  providerMobile = nextMobile();
  l = await createListing(h.prisma, { mobile: providerMobile });
  c = await createCustomer(h.prisma, { fullName: 'Priya Ranasinghe' });
  for (const status of STATUSES) {
    const r = await seedRequest(h.prisma, { customer: c, provider: l, status, preferredDate: status === 'completed' ? day(0) : day(3) });
    refs.set(status, r.ref);
  }
});
afterAll(async () => {
  await h.close();
});

const customerSecrets = (): string[] => [c.mobile, PRIVATE_ADDRESS_1, PRIVATE_ADDRESS_2, 'Ranasinghe', c.email];
const refOf = (s: RequestStatus): string => {
  const ref = refs.get(s);
  if (ref === undefined) throw new Error(`no ${s} request`);
  return ref;
};

describe('ProviderRequestView privacy (AC1, §6.3)', () => {
  for (const status of STATUSES)
    it(`detail, ${status}`, async () => {
      const res = await request(h.server).get(`/api/me/provider/requests/${refOf(status)}`).set(l.auth).expect(200);
      expect(res.text).not.toContain(c.email); // emails are never shown to the other party
      if (HIDDEN.includes(status)) for (const s of customerSecrets()) expect(res.text, `${status} leaks ${s}`).not.toContain(s);
      else {
        expect(res.text).toContain(c.mobile);
        expect(res.text).toContain('Priya Ranasinghe');
      }
    });

  it('inbox list: hidden rows carry no contact', async () => {
    const list = ProviderRequestList.parse((await request(h.server).get('/api/me/provider/requests').set(l.auth).expect(200)).body);
    expect(list.items).toHaveLength(STATUSES.length);
    for (const item of list.items)
      if (HIDDEN.includes(item.status))
        for (const s of customerSecrets()) expect(JSON.stringify(item), `${item.status} row leaks ${s}`).not.toContain(s);
  });

  it('a decline response is already private', async () => {
    const r = await seedRequest(h.prisma, { customer: c, provider: l });
    const res = await request(h.server).post(`/api/me/provider/requests/${r.ref}/decline`).set(l.auth).send({}).expect(200);
    for (const s of customerSecrets()) expect(res.text).not.toContain(s);
  });

  it('search by full name finds no hidden row', async () => {
    const list = ProviderRequestList.parse(
      (await request(h.server).get('/api/me/provider/requests').query({ q: 'Ranasinghe' }).set(l.auth).expect(200)).body,
    );
    expect(list.items.map((v) => v.status).sort()).toEqual(['accepted', 'completed']);
  });
});

describe('CustomerRequestView privacy (AC1, §6.3)', () => {
  for (const status of STATUSES)
    it(`detail, ${status}`, async () => {
      const res = await request(h.server).get(`/api/me/requests/${refOf(status)}`).set(c.auth).expect(200);
      expect(res.text).not.toContain(l.email);
      if (HIDDEN.includes(status)) expect(res.text, `${status} leaks the provider mobile`).not.toContain(providerMobile);
      else expect(res.text).toContain(providerMobile);
    });

  it('list: only accepted/completed rows carry the provider mobile', async () => {
    const res = await request(h.server).get('/api/me/requests').set(c.auth).expect(200);
    const body = res.body as { items: { status: RequestStatus; provider: { mobile: string | null } }[] };
    for (const item of body.items)
      expect(item.provider.mobile).toBe(HIDDEN.includes(item.status) ? null : providerMobile);
  });
});
```
   The `as` cast in the last test only reads two fields after a 200; if lint objects, parse with `MyRequestList.parse(res.body)` instead (import it from `@fixit/contracts`).
**Verify:** `VITEST_MAX_WORKERS=1 pnpm --filter @fixit/api test:int -- test/requests-privacy.int.test.ts` green. `pnpm format && VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git add -A && git commit -m "test(api): privacy probe on request views (M18-T32)"`

---

### T33 — Integration: expiry job (AC5)
- [ ] done
**Files:** `api/test/requests-expiry.int.test.ts`
**Context:** milestone AC5; ARCH §7.4 (≤ 200/run, idempotent, refresh-token cleanup), §9.2 (FakeClock, `ENABLE_JOBS=false`); D-10; SPEC §8.6 `Request {ref} expired` to both.
**Do:** create `api/test/requests-expiry.int.test.ts`:
```ts
import { randomUUID } from 'node:crypto';
import { CustomerRequestView, ProviderRequestView } from '@fixit/contracts';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { EXPIRY_BATCH, ExpiryJob } from '../src/modules/requests/expiry.job';
import { ExpiryScheduler } from '../src/modules/requests/expiry.scheduler';
import { createTestApp, TEST_NOW, type TestHarness } from './app';
import { resetDb } from './db';
import { createListing, seedProviderCatalog } from './providers';
import { createCustomer, day, hoursBefore, seedRequest } from './requests';

let h: TestHarness;
let job: ExpiryJob;
beforeAll(async () => {
  h = await createTestApp();
  await resetDb(h.prisma);
  await seedProviderCatalog(h.prisma);
  job = h.app.get(ExpiryJob);
});
afterEach(() => {
  h.clock.set(TEST_NOW);
});
afterAll(async () => {
  await h.close();
});

describe('ExpiryJob.run (AC5, A17)', () => {
  it('ENABLE_JOBS=false: no scheduler in tests (ARCH §9.2)', () => {
    expect(() => h.app.get(ExpiryScheduler)).toThrow();
  });

  it('expires a due pending request with a system event, emails both; a second run changes nothing', async () => {
    const l = await createListing(h.prisma);
    const c = await createCustomer(h.prisma);
    const due = await seedRequest(h.prisma, { customer: c, provider: l, preferredDate: day(3) });
    const notDue = await seedRequest(h.prisma, { customer: c, provider: l, preferredDate: day(20), createdAt: TEST_NOW });
    const accepted = await seedRequest(h.prisma, { customer: c, provider: l, status: 'accepted' });
    const at = (await h.prisma.serviceRequest.findUniqueOrThrow({ where: { id: due.id } })).expiresAt;
    h.clock.set(at);
    h.mail.clear();
    expect((await job.run(h.clock.now())).expired).toBe(1);
    const row = await h.prisma.serviceRequest.findUniqueOrThrow({
      where: { id: due.id },
      include: { events: { orderBy: { at: 'asc' } } },
    });
    expect(row).toMatchObject({ status: 'expired', closedBy: 'system', reason: null });
    expect(row.updatedAt.toISOString()).toBe(at.toISOString());
    expect(row.events.at(-1)).toMatchObject({ status: 'expired', actor: 'system', actorUserId: null });
    expect(h.mail.outbox.map((m) => [m.to, m.subject])).toEqual([
      [c.email, `Request ${due.ref} expired`],
      [l.email, `Request ${due.ref} expired`],
    ]);
    const statuses = await h.prisma.serviceRequest.findMany({
      where: { id: { in: [notDue.id, accepted.id] } },
      select: { status: true },
      orderBy: { ref: 'asc' },
    });
    expect(statuses.map((s) => s.status)).toEqual(['pending', 'accepted']);

    h.mail.clear();
    expect((await job.run(h.clock.now())).expired).toBe(0);
    expect(h.mail.outbox).toHaveLength(0);
    expect(await h.prisma.requestStatusEvent.count({ where: { requestId: due.id } })).toBe(2);

    const s15 = CustomerRequestView.parse((await request(h.server).get(`/api/me/requests/${due.ref}`).set(c.auth).expect(200)).body);
    expect([s15.status, s15.canCancel, s15.provider.mobile]).toEqual(['expired', false, null]);
    const s22 = ProviderRequestView.parse(
      (await request(h.server).get(`/api/me/provider/requests/${due.ref}`).set(l.auth).expect(200)).body,
    );
    expect([s22.status, s22.customer.revealed]).toEqual(['expired', false]);
  });

  it('1 ms before expiresAt nothing happens', async () => {
    const l = await createListing(h.prisma);
    const r = await seedRequest(h.prisma, { customer: await createCustomer(h.prisma), provider: l, preferredDate: day(3) });
    const at = (await h.prisma.serviceRequest.findUniqueOrThrow({ where: { id: r.id } })).expiresAt;
    h.clock.set(new Date(at.getTime() - 1));
    await job.run(h.clock.now());
    expect((await h.prisma.serviceRequest.findUniqueOrThrow({ where: { id: r.id } })).status).toBe('pending');
  });

  it(`expires at most ${String(EXPIRY_BATCH)} per run`, async () => {
    const l = await createListing(h.prisma);
    const c = await createCustomer(h.prisma);
    await h.prisma.serviceRequest.updateMany({ where: { status: 'pending' }, data: { status: 'cancelled' } }); // only the batch below is due
    await h.prisma.serviceRequest.createMany({
      data: Array.from({ length: EXPIRY_BATCH + 1 }, (_, i) => ({
        ref: `FX-${String(50_000 + i)}`,
        customerId: c.id,
        providerId: l.providerId,
        serviceName: 'Leak repair',
        servicePrice: 2500,
        serviceUnit: 'per_hour' as const,
        preferredDate: new Date(`${day(3)}T00:00:00.000Z`),
        slot: 'morning' as const,
        townId: 'colombo',
        addressLine1: '42 Private Lane',
        description: 'Batch request for the expiry limit.',
        customerMobile: c.mobile,
        status: 'pending' as const,
        expiresAt: hoursBefore(1),
        createdAt: hoursBefore(73),
        updatedAt: hoursBefore(73),
      })),
    });
    expect((await job.run(TEST_NOW)).expired).toBe(EXPIRY_BATCH);
    expect((await job.run(TEST_NOW)).expired).toBe(1);
  });

  it('deletes refresh tokens past their expiry and keeps live ones', async () => {
    const c = await createCustomer(h.prisma);
    const token = (expiresAt: Date) => ({ userId: c.id, familyId: randomUUID(), tokenHash: randomUUID(), expiresAt });
    await h.prisma.refreshToken.createMany({ data: [token(hoursBefore(1)), token(new Date(TEST_NOW.getTime() + 3_600_000))] });
    const r = await job.run(TEST_NOW);
    expect(r.refreshTokensDeleted).toBeGreaterThanOrEqual(1);
    expect(await h.prisma.refreshToken.count({ where: { userId: c.id } })).toBe(1);
  });
});
```
**Verify:** `VITEST_MAX_WORKERS=1 pnpm --filter @fixit/api test:int -- test/requests-expiry.int.test.ts` green. `pnpm format && VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git add -A && git commit -m "test(api): expiry job runs, emails and is idempotent (M18-T33)"`

---

### T34 — Integration: email failures never fail a request (AC8)
- [ ] done
**Files:** `api/test/requests-mail-failure.int.test.ts`
**Context:** milestone AC8; ARCH D8, §7.8; D-9; `NotificationsService.safeSend` logs `"<event> email failed: …"` with Nest `Logger`.
**Do:** create `api/test/requests-mail-failure.int.test.ts`:
```ts
import { Logger } from '@nestjs/common';
import { CustomerRequestView } from '@fixit/contracts';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { ExpiryJob } from '../src/modules/requests/expiry.job';
import { createTestApp, TEST_NOW, type TestHarness } from './app';
import { resetDb } from './db';
import { createListing, seedProviderCatalog } from './providers';
import { createBody, createCustomer, hoursBefore, day, seedRequest } from './requests';

let h: TestHarness;
beforeAll(async () => {
  h = await createTestApp();
  await resetDb(h.prisma);
  await seedProviderCatalog(h.prisma);
});
afterEach(() => {
  vi.restoreAllMocks();
});
afterAll(async () => {
  await h.close();
});

describe('mail failures (AC8, D8)', () => {
  it('create and accept succeed and log when the transport throws', async () => {
    const send = vi.spyOn(h.mail, 'send').mockRejectedValue(new Error('smtp down'));
    const logged = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const l = await createListing(h.prisma);
    const c = await createCustomer(h.prisma);
    const v = CustomerRequestView.parse(
      (await request(h.server).post('/api/me/requests').set(c.auth).send(await createBody(h.prisma, l.providerId)).expect(200)).body,
    );
    await request(h.server).post(`/api/me/provider/requests/${v.ref}/accept`).set(l.auth).send({}).expect(200);
    expect(send).toHaveBeenCalledTimes(2);
    expect((await h.prisma.serviceRequest.findUniqueOrThrow({ where: { ref: v.ref } })).status).toBe('accepted');
    const messages = logged.mock.calls.map((args) => String(args[0]));
    expect(messages.some((m) => m.includes('request_new email failed: smtp down'))).toBe(true);
    expect(messages.some((m) => m.includes('request_accepted email failed: smtp down'))).toBe(true);
  });

  it('the expiry job still expires when the transport throws', async () => {
    vi.spyOn(h.mail, 'send').mockRejectedValue(new Error('smtp down'));
    vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const l = await createListing(h.prisma);
    const r = await seedRequest(h.prisma, { customer: await createCustomer(h.prisma), provider: l, createdAt: hoursBefore(80), preferredDate: day(10) });
    expect((await h.app.get(ExpiryJob).run(TEST_NOW)).expired).toBeGreaterThanOrEqual(1);
    expect((await h.prisma.serviceRequest.findUniqueOrThrow({ where: { id: r.id } })).status).toBe('expired');
  });
});
```
**Verify:** `VITEST_MAX_WORKERS=1 pnpm --filter @fixit/api test:int -- test/requests-mail-failure.int.test.ts` green. `pnpm format && VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git add -A && git commit -m "test(api): request emails never fail the request (M18-T34)"`

---

### T35 — Web: `requests` leaves the default mock domains
- [ ] done
**Files:** `.env.example` (and your untracked `apps/web/.env.local`)
**Context:** milestone header (`reviews,admin`); `docs/milestones/M00-index.md` "Mock domains over time"; ARCH §4.4, D23. MSW `requests` handlers stay registered for web tests.
**Do:**
1. In `.env.example`, replace these two lines:
```
# Phase C: each backend milestone removes its domain (docs/milestones/M00-index.md). After M17: auth, catalog and providers are real.
VITE_MOCK_DOMAINS=requests,reviews,admin
```
   with:
```
# Phase C: each backend milestone removes its domain (docs/milestones/M00-index.md). After M18: auth, catalog, providers and requests are real.
VITE_MOCK_DOMAINS=reviews,admin
```
   If the comment line differs from the one above, change only the `VITE_MOCK_DOMAINS=` line and update the "After M1x" sentence in place.
2. In `apps/web/.env.local` (untracked, do not commit), set `VITE_MOCK_DOMAINS=reviews,admin`.
**Verify:** `grep -n VITE_MOCK_DOMAINS .env.example apps/web/.env.local` → both `reviews,admin`. `git status --short` shows only `.env.example`. `VITEST_MAX_WORKERS=1 pnpm verify` green.
**Commit:** `git commit -am "chore(web): requests domain is real by default (M18-T35)"`

---

### T36 — M18 acceptance checks
- [ ] done
**Files:** none (results go in your final report; a human records the manual ones in the M18 review)
**Context:** `docs/milestones/M18-requests-api.md` acceptance criteria; M07 AC4, M08, M09 (except posting the review), M10 acceptance criteria; decisions 004 and 011.
**Do:** run every check; mark each ✅/❌ with the evidence in your report.
1. **AC1:** `VITEST_MAX_WORKERS=1 pnpm --filter @fixit/api test:int -- test/authz-matrix-requests.int.test.ts test/requests-privacy.int.test.ts` → 11 endpoints × 7 personas pass (other customer/provider 404, admin 403, no email or user id in any 2xx body); every privacy case passes. The main matrix file still passes.
2. **AC3 (API part):** `requests-create.int.test.ts` "creates Pending FX-2062 …" and `requests-provider.int.test.ts` "accept with LKR 6,500 …" pass.
3. **AC4:** `requests-concurrency.int.test.ts` passes 3 runs in a row.
4. **AC5 (API part):** `requests-expiry.int.test.ts` passes.
5. **AC6:** `requests-customer.int.test.ts` "… past_cancel_deadline (AC6)", `requests-complete.int.test.ts` "before the preferred date …", `requests-create.int.test.ts` `own_listing`, `town_not_served`, and the date test (422 `date_out_of_window` per decision 004 / 011 §4) pass.
6. **AC7 (API part):** `requests-complete.int.test.ts` "on the preferred date …" and `requests-provider.int.test.ts` "… tile and the sidebar badge …" pass.
7. **AC8:** `requests-mail-failure.int.test.ts` passes.
8. Other new tests: `requests.test.ts` (templates), `notifications.service.test.ts`, `mappers.test.ts`, `transitions.test.ts`, `expiry.scheduler.test.ts`, `jobs.int.test.ts`, `request-repo.int.test.ts`, `requests-policies.int.test.ts` pass.
9. `pnpm format && VITEST_MAX_WORKERS=1 pnpm verify` green; `git log --oneline m18-start..` shows one commit per task T1–T35.
10. **Manual checks for the human** (write them in the report as "needs human", with these exact steps):
   - `pnpm db:reset && pnpm dev` with `apps/web/.env.local` from T35. In DevTools → Network, `/api/me/requests…`, `/api/me/request-eligibility/…` and `/api/me/provider/requests…` must **not** be served by the service worker; `POST /api/me/requests/:ref/review` must be (mocked `reviews`, D-13).
   - **AC3** at 1440px: as Olivia, `/providers/p01/request` → fill and send → S13 shows `FX-2062` (or the next sequence value) and `Reply by …`; Mailpit (http://localhost:8025) has `New request FX-2062: …` to Marcus. Switch to Marcus (dev panel) → `/dashboard/requests/FX-2062` → Accept with `6500` → toast; S22 shows Olivia's full name, address and mobile; Mailpit has `Bell & Sons Plumbing accepted your request FX-2062` to Olivia with `+94 …` and `LKR 6,500`. Switch to Olivia → `/requests/FX-2062` shows Marcus's mobile with `Call`/`Copy` and the agreed price.
   - **AC5 in the UI:** create another request as Olivia (to another provider), then `docker compose exec postgres psql -U fixit fixit -c "update \"ServiceRequest\" set \"expiresAt\" = now() + interval '30 seconds' where ref = '<its ref>'"`; within 2 minutes reload `/requests/<ref>` → Expired panel (`… didn't reply in time.`) and, as its provider, `/dashboard/requests/<ref>` → Expired copy with `Olivia M.`; Mailpit has two `Request <ref> expired` mails.
   - **AC7 in the UI:** as Marcus, the seeded accepted-today request on `/dashboard/requests/<ref>` → `Mark as completed` → toast `Job marked completed.`; Mailpit has `How did Bell & Sons Plumbing do? Leave a review` with `http://localhost:5173/requests/<ref>/review`. After each accept/decline/complete the New requests tile and the sidebar badge change without a reload.
   - **AC2:** at 1440px and 390px walk **M07 AC4** (Request Service states: own listing, open request → `View your request`, 5 open → disabled, paused provider), **M08 AC1–AC8** (form, errors, `Sending…` → S13, mobile input + `/account`, blocked states, `{Business} can't take requests right now` only via a real paused provider — the DevPanel forcing only affects mocked endpoints, so check AC6/forced 500 with `pnpm dev:mock`), **M09 AC1–AC6 and AC8** (list, tabs, cancel dialog → `Request cancelled.`, accepted panel with `Call`/`Copy`, accepted-today `It's too late to cancel online…`, declined/cancelled/expired panels; AC7 review posting stays mocked) and **M10 AC1–AC9** (dashboard, accept/decline dialogs and row flash, inbox tabs/search/pagination, S22 actions and agreed price, closed-state copy, 390px layouts, access). Forced 409/500 states (M10 AC8) are DevPanel-only: check them with `pnpm dev:mock`. No horizontal scroll at 390px on `/requests`, `/requests/<ref>`, `/dashboard`, `/dashboard/requests`, `/dashboard/requests/<ref>`.
   - **Jobs:** the API log shows no `ExpiryScheduler` errors over a few minutes of `pnpm dev`.
**Verify:** all automated items ✅; manual items listed for the human.
**Commit:** none (no file changes). If any automated item fails, fix it in a new commit `fix(api): … (M18-T36)` with a test that failed before the fix, or **STOP** with a blocker.

## Checkpoints
- After T11: "Human (optional): read `mappers.ts`, `request.repo.ts`, `requests.policies.ts` and `transitions.ts` against ARCH §7.4, D18 and decision 011 before routes are wired."
- After T24: "Human: `VITEST_MAX_WORKERS=1 pnpm --filter @fixit/api test:int -- test/authz-matrix-requests.int.test.ts` — read the 77 rows (11 endpoints × 7 personas)."
- After T26: "Human: `pnpm db:reset && pnpm --filter @fixit/api dev`; watch the log for a minute (no scheduler errors). In psql, `select ref, status, \"expiresAt\" from \"ServiceRequest\" where status='pending' order by \"expiresAt\" limit 3;` — a seeded pending whose deadline passes flips to `expired` within a minute."
- After T35: "Human: `pnpm db:reset && pnpm dev`, run the T36 manual list at 1440 and 390; compare S12–S15 and S20–S22 with the M07–M10 screenshots in `reference/screens/`."

## Blockers
(executor writes here; leave empty)

## Nice-to-haves (not tasks)
- An index on `RefreshToken.expiresAt` for the cleanup delete (fine at v1 volumes).
- Raise the default throttle in the test env (env var) instead of splitting matrix files per domain; M19/M20 rows will need the same split otherwise.
- Push the provider inbox search into SQL (display-name match via a stored `displayName` column) when providers have thousands of requests.
- A one-shot expiry run at API boot, so a restart right after a deadline doesn't wait up to a minute.
- Teach the MSW handlers the API's "no sweep on read" (D-5) behaviour, or vice versa, so mixed mode and the real API show expiry at the same moment.
