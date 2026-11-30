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
    expect(rateKeys(RATE_LIMITS.resendConfirmation, { ...s, userId: null })[0]?.key).toBe(
      'resend:ip:10.0.0.1',
    );
  });
  it('emailOf normalises and tolerates junk', () => {
    expect(emailOf({ email: '  Ama@X.Test ' })).toBe('ama@x.test');
    expect(emailOf({ email: 5 })).toBe('');
    expect(emailOf(undefined)).toBe('');
  });
});
