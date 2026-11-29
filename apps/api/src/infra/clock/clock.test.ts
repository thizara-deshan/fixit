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
