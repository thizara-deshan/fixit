import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { PrismaClient } from '@prisma/client';
import { TEST_DATABASE_URL } from './env';

/** Once per `int` run: empty fixit_test and apply every migration (D-4). */
export default async function setup(): Promise<void> {
  if (!TEST_DATABASE_URL.endsWith('/fixit_test')) throw new Error('Refusing to reset a non-test database');
  const prisma = new PrismaClient({ datasourceUrl: TEST_DATABASE_URL });
  try {
    await prisma.$executeRawUnsafe('DROP SCHEMA IF EXISTS public CASCADE');
    await prisma.$executeRawUnsafe('CREATE SCHEMA public');
  } catch (e) {
    throw new Error(`Cannot reach ${TEST_DATABASE_URL}. Run \`pnpm db:test:up\` first.\n${String(e)}`);
  } finally {
    await prisma.$disconnect();
  }
  execFileSync('pnpm', ['exec', 'prisma', 'migrate', 'deploy'], {
    cwd: fileURLToPath(new URL('..', import.meta.url)),
    env: { ...process.env, DATABASE_URL: TEST_DATABASE_URL },
    stdio: 'inherit',
  });
}
