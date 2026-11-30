import { Injectable } from '@nestjs/common';
import { Clock } from '../../infra/clock/clock';

interface Window {
  count: number;
  resetAt: number;
}
const SWEEP_AT = 10_000; // entries; expired windows are dropped once the map grows past this

/** D-1: fixed windows per key, in memory (single API instance, ARCH §10.2). */
@Injectable()
export class RateLimiter {
  private readonly windows = new Map<string, Window>();

  constructor(private readonly clock: Clock) {}

  /** Counts one hit; true while the count is within `limit` for the current window. */
  hit(key: string, limit: number, windowMs: number): boolean {
    const now = this.clock.now().getTime();
    if (this.windows.size > SWEEP_AT) this.sweep(now);
    const w = this.windows.get(key);
    if (w === undefined || now >= w.resetAt) {
      this.windows.set(key, { count: 1, resetAt: now + windowMs });
      return limit >= 1;
    }
    w.count += 1;
    return w.count <= limit;
  }

  /** Tests only: forget every window. */
  reset(): void {
    this.windows.clear();
  }

  private sweep(now: number): void {
    for (const [key, w] of this.windows) if (now >= w.resetAt) this.windows.delete(key);
  }
}
