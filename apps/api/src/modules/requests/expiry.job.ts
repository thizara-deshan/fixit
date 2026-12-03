import { Injectable, Logger } from '@nestjs/common';
import { assertTransition } from '@fixit/contracts';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { applyStatus, loadMachine, lockRequestById } from './request.repo';
import { RequestMailer } from './request-mailer.service';

export const EXPIRY_BATCH = 200;
export interface ExpiryRunResult {
  expired: number;
  refreshTokensDeleted: number;
}

/** F-25 / A17 (ARCH §7.4, D7, D-10). Tests call run(now) directly; ExpiryScheduler calls it every minute. */
@Injectable()
export class ExpiryJob {
  private readonly logger = new Logger('ExpiryJob');

  constructor(
    private readonly prisma: PrismaService,
    private readonly mailer: RequestMailer,
  ) {}

  async run(now: Date): Promise<ExpiryRunResult> {
    const due = await this.prisma.serviceRequest.findMany({
      where: { status: 'pending', expiresAt: { lte: now } },
      select: { id: true },
      orderBy: [{ expiresAt: 'asc' }, { id: 'asc' }],
      take: EXPIRY_BATCH,
    });
    const expired: string[] = [];
    for (const { id } of due) {
      try {
        if (await this.expireOne(id, now)) expired.push(id);
      } catch (e) {
        this.logger.error(`expiring ${id} failed: ${e instanceof Error ? e.message : String(e)}`); // next row still runs
      }
    }
    for (const id of expired) await this.mailer.expired(id); // after commit; never throws (D8)
    const tokens = await this.prisma.refreshToken.deleteMany({ where: { expiresAt: { lte: now } } });
    return { expired: expired.length, refreshTokensDeleted: tokens.count };
  }

  /** One row, one transaction. Idempotent: the lock plus the status re-check make a second run a no-op. */
  private expireOne(id: string, now: Date): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      await lockRequestById(tx, id);
      const machine = await loadMachine(tx, id);
      if (machine.status !== 'pending') return false; // a person or another run got there first
      assertTransition(machine, 'expired', { kind: 'system' }, now);
      await applyStatus(tx, id, { to: 'expired', actor: 'system', actorUserId: null, now });
      return true;
    });
  }
}
