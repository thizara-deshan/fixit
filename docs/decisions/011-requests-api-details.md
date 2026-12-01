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
