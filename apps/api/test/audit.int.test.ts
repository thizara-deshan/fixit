import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AuditService } from '../src/infra/audit/audit.service';
import { createTestApp, TEST_NOW, type TestHarness } from './app';
import { resetDb } from './db';

let h: TestHarness;
beforeAll(async () => {
  h = await createTestApp();
  await resetDb(h.prisma);
});
afterAll(async () => {
  await h.close();
});

describe('AuditService.record', () => {
  it('writes inside the transaction with the clock time', async () => {
    const audit = h.app.get(AuditService);
    await h.prisma.$transaction(async (tx) => {
      await audit.record(tx, {
        adminId: 'u-admin',
        action: 'user_suspend',
        targetType: 'user',
        targetId: 'u-1',
        reason: 'Spam reports',
      });
    });
    const rows = await h.prisma.auditLog.findMany();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      action: 'user_suspend',
      targetId: 'u-1',
      reason: 'Spam reports',
      at: TEST_NOW,
    });
  });
  it('rolls back with the transaction', async () => {
    const audit = h.app.get(AuditService);
    await expect(
      h.prisma.$transaction(async (tx) => {
        await audit.record(tx, {
          adminId: 'u-admin',
          action: 'review_hide',
          targetType: 'review',
          targetId: 'v-1',
        });
        throw new Error('mutation failed');
      }),
    ).rejects.toThrow('mutation failed');
    expect(await h.prisma.auditLog.count({ where: { targetId: 'v-1' } })).toBe(0);
  });
});
