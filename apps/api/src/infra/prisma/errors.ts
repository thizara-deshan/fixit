import { Prisma } from '@prisma/client';

/** 'P2002', 'P2025', … for Prisma known request errors; null for anything else. Keeps Prisma out of common/. */
export function prismaErrorCode(e: unknown): string | null {
  return e instanceof Prisma.PrismaClientKnownRequestError ? e.code : null;
}
