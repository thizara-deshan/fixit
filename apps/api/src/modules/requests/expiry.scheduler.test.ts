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
