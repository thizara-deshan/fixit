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
