import { describe, expect, it } from 'vitest';
import type { PrismaService } from '../../infra/prisma/prisma.service';
import { HealthService } from './health.service';

const fake = (ok: boolean) =>
  ({
    $queryRaw: () => (ok ? Promise.resolve([{ '?column?': 1 }]) : Promise.reject(new Error('down'))),
  }) as unknown as PrismaService;

describe('HealthService', () => {
  it('reports db:true when SELECT 1 works', async () => {
    expect(await new HealthService(fake(true)).check()).toEqual({ ok: true, db: true });
  });
  it('reports db:false instead of throwing when the database is down', async () => {
    expect(await new HealthService(fake(false)).check()).toEqual({ ok: true, db: false });
  });
});
