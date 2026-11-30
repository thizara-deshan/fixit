import type { Prisma } from '@prisma/client';
import { AUTH_TOKEN_TTL_MS, type EmailTokenType } from '@fixit/contracts';
import { randomToken, sha256 } from '../../infra/crypto/tokens';

type Db = Prisma.TransactionClient;

/** Stores the SHA-256 of a fresh token; returns the raw token for the email link. */
export async function issueEmailToken(
  db: Db,
  userId: string,
  type: EmailTokenType,
  now: Date,
): Promise<string> {
  const raw = randomToken();
  await db.authToken.create({
    data: {
      userId,
      type,
      tokenHash: sha256(raw),
      expiresAt: new Date(now.getTime() + AUTH_TOKEN_TTL_MS[type]),
    },
  });
  return raw;
}

export function findEmailToken(db: Db, raw: string, type: EmailTokenType) {
  return db.authToken.findFirst({
    where: { tokenHash: sha256(raw), type },
    select: {
      id: true,
      userId: true,
      expiresAt: true,
      usedAt: true,
      user: { select: { emailConfirmedAt: true } },
    },
  });
}

export const isUsable = (t: { usedAt: Date | null; expiresAt: Date }, now: Date): boolean =>
  t.usedAt === null && t.expiresAt.getTime() > now.getTime();
