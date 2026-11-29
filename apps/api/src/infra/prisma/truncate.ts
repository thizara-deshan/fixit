import type { PrismaClient } from '@prisma/client';

export const REF_SEQ_START = 2062;

/** Empties every app table and restarts request_ref_seq (ARCH §9.2). Used by the dev seed and the test harness. */
export async function truncateAll(prisma: PrismaClient): Promise<void> {
  const rows = await prisma.$queryRaw<{ tablename: string }[]>`
    SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`;
  if (rows.length > 0) {
    const list = rows.map((r) => `"public"."${r.tablename}"`).join(', ');
    await prisma.$executeRawUnsafe(`TRUNCATE TABLE ${list} RESTART IDENTITY CASCADE`); // names come from pg_tables
  }
  await prisma.$executeRawUnsafe(`ALTER SEQUENCE request_ref_seq RESTART WITH ${String(REF_SEQ_START)}`);
}
