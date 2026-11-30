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
