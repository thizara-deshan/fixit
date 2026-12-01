import type { Prisma } from '@prisma/client';
import type { ReverificationReason } from '@fixit/contracts';

type Db = Prisma.TransactionClient;

/** The next submission attempt number (1 for the first). Call after lockProvider. */
export async function nextAttempt(tx: Db, providerId: string): Promise<number> {
  const last = await tx.verificationSubmission.findFirst({
    where: { providerId },
    orderBy: { attempt: 'desc' },
    select: { attempt: true },
  });
  return (last?.attempt ?? 0) + 1;
}

/** BR-21 / SPEC §8.5 step 4 (D-13). Only for a verified listing (decision 006 — the caller checks). */
export async function requeueForReverification(
  tx: Db,
  providerId: string,
  reason: ReverificationReason,
  now: Date,
): Promise<void> {
  const attempt = await nextAttempt(tx, providerId);
  const approved = await tx.verificationSubmission.findFirst({
    where: { providerId, status: 'approved' },
    orderBy: { attempt: 'desc' },
    select: {
      documents: {
        select: { type: true, storageKey: true, fileName: true, mimeType: true, sizeBytes: true },
      },
    },
  });
  const submission = await tx.verificationSubmission.create({
    data: { providerId, attempt, trigger: reason, status: 'pending_review', submittedAt: now },
    select: { id: true },
  });
  const copies = approved?.documents ?? [];
  if (copies.length > 0)
    await tx.verificationDocument.createMany({
      data: copies.map((d) => ({ ...d, providerId, submissionId: submission.id, createdAt: now })),
    });
  await tx.providerProfile.update({
    where: { id: providerId },
    data: { verificationStatus: 'pending_review', verifiedAt: null, reverificationReason: reason },
  });
}
