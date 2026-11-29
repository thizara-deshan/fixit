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
