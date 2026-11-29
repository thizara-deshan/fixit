import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { AuditAction, AuditTargetType } from '@fixit/contracts';
import { Clock } from '../clock/clock';

export interface AuditEntry {
  adminId: string;
  action: AuditAction;
  targetType: AuditTargetType;
  targetId: string;
  reason?: string | null;
  data?: Prisma.InputJsonValue;
}

@Injectable()
export class AuditService {
  constructor(private readonly clock: Clock) {}

  /** Always call with the `tx` of the admin mutation's $transaction, so the row commits or rolls back with it. */
  async record(tx: Prisma.TransactionClient, e: AuditEntry): Promise<void> {
    await tx.auditLog.create({
      data: {
        adminId: e.adminId,
        action: e.action,
        targetType: e.targetType,
        targetId: e.targetId,
        reason: e.reason ?? null,
        ...(e.data === undefined ? {} : { data: e.data }),
        at: this.clock.now(),
      },
    });
  }
}
