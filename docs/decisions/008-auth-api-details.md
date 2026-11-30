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
