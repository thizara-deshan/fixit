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
