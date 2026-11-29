import type { PrismaClient } from '@prisma/client';
import { truncateAll } from '../src/infra/prisma/truncate';

/** Call in each int file's beforeAll (ARCH §9.2). */
export const resetDb = (prisma: PrismaClient): Promise<void> => truncateAll(prisma);
