import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { Clock } from '../../infra/clock/clock';
import { ExpiryJob } from './expiry.job';

/** Runs the expiry sweep every minute (D7). Registered only when ENABLE_JOBS=true (JobsModule). */
@Injectable()
export class ExpiryScheduler {
  private readonly logger = new Logger('ExpiryScheduler');
  private running = false;

  constructor(
    private readonly job: ExpiryJob,
    private readonly clock: Clock,
  ) {}

  @Cron(CronExpression.EVERY_MINUTE, { name: 'request-expiry' })
  async tick(): Promise<void> {
    if (this.running) return; // the previous run is still going; skip this minute
    this.running = true;
    try {
      const r = await this.job.run(this.clock.now());
      if (r.expired > 0) this.logger.log(`expired ${String(r.expired)} request(s)`);
    } catch (e) {
      this.logger.error(`expiry run failed: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      this.running = false;
    }
  }
}
