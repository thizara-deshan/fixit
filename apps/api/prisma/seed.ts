import { PrismaClient } from '@prisma/client';
import { assertSeedAllowed } from './seed-guard';
import { seedWorld } from './seed-world';

async function main(): Promise<void> {
  assertSeedAllowed(process.env.NODE_ENV);
  const prisma = new PrismaClient();
  try {
    const summary = await seedWorld(prisma, new Date());
    console.log(`Seeded ${JSON.stringify(summary)}`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
