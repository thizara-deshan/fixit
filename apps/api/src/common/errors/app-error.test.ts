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
    expect(AppError.transition('expired', 'pending').extra.details).toEqual({
      reason: 'expired',
      status: 'pending',
    });
  });
});

describe('auth factories (M15)', () => {
  it('invalidCredentials → 401 UNAUTHENTICATED with rule', () => {
    const e = AppError.invalidCredentials();
    expect([e.status, e.code, e.extra.details?.rule]).toEqual([
      401,
      'UNAUTHENTICATED',
      'invalid_credentials',
    ]);
  });
  it('rateLimited → 429 RATE_LIMITED', () => {
    const e = AppError.rateLimited();
    expect([e.status, e.code]).toEqual([429, 'RATE_LIMITED']);
  });
});
