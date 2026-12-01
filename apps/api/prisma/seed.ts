import { resolve } from 'node:path';
import { PrismaClient } from '@prisma/client';
import { LocalStorageService } from '../src/infra/storage/local.storage';
import { seedDocumentFiles } from './seed-files';
import { assertSeedAllowed } from './seed-guard';
import { seedWorld } from './seed-world';

async function main(): Promise<void> {
  assertSeedAllowed(process.env.NODE_ENV);
  const prisma = new PrismaClient();
  try {
    const summary = await seedWorld(prisma, new Date());
    console.log(`Seeded ${JSON.stringify(summary)}`);
    if ((process.env.STORAGE_DRIVER ?? 'local') === 'local') {
      const dir = resolve(process.env.STORAGE_LOCAL_DIR ?? './var/storage');
      const files = await seedDocumentFiles(prisma, new LocalStorageService(dir));
      console.log(`Wrote ${String(files)} placeholder document files to ${dir}`);
    }
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
