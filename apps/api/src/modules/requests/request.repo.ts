import type { Prisma } from '@prisma/client';
import { RequestRef, type MachineRequest, type RequestActor, type RequestStatus } from '@fixit/contracts';
import { isoDateOf } from './mappers';

/** Interactive-transaction client; services and policies use this alias so they never import @prisma/client. */
export type Tx = Prisma.TransactionClient;
export type RequestOwner = { customerId: string } | { providerId: string };

/** A11 (ARCH §7.4): serialises a customer's creates so the BR-33 counts can't race. */
export async function lockUser(tx: Tx, userId: string): Promise<void> {
  await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${userId} FOR UPDATE`;
}

/** Locks "my" request by ref. Another owner's, unknown or malformed ref → null (the caller answers 404, D4). */
export async function lockRequest(tx: Tx, ref: string, owner: RequestOwner): Promise<string | null> {
  if (!RequestRef.safeParse(ref).success) return null;
  const rows =
    'customerId' in owner
      ? await tx.$queryRaw<{ id: string }[]>`
          SELECT id FROM "ServiceRequest" WHERE ref = ${ref} AND "customerId" = ${owner.customerId} FOR UPDATE`
      : await tx.$queryRaw<{ id: string }[]>`
          SELECT id FROM "ServiceRequest" WHERE ref = ${ref} AND "providerId" = ${owner.providerId} FOR UPDATE`;
  return rows[0]?.id ?? null;
}

/** Expiry job: lock a known row. */
export async function lockRequestById(tx: Tx, id: string): Promise<void> {
  await tx.$queryRaw`SELECT id FROM "ServiceRequest" WHERE id = ${id} FOR UPDATE`;
}

/** The state-machine input, read after the lock so it is the committed state. */
export async function loadMachine(tx: Tx, id: string): Promise<MachineRequest> {
  const r = await tx.serviceRequest.findUniqueOrThrow({
    where: { id },
    select: {
      status: true,
      customerId: true,
      preferredDate: true,
      expiresAt: true,
      provider: { select: { userId: true } },
    },
  });
  return {
    status: r.status,
    customerId: r.customerId,
    providerUserId: r.provider.userId,
    preferredDate: isoDateOf(r.preferredDate),
    expiresAt: r.expiresAt,
  };
}

/** ARCH §7.5: FX-{nextval}. Gaps after a rollback are fine. */
export async function nextRequestRef(tx: Tx): Promise<string> {
  const [row] = await tx.$queryRaw<{ n: number }[]>`SELECT nextval('request_ref_seq')::int AS n`;
  if (row === undefined) throw new Error('request_ref_seq returned no row');
  return `FX-${String(row.n)}`;
}

export interface StatusChange {
  to: Exclude<RequestStatus, 'pending'>;
  actor: RequestActor;
  actorUserId: string | null;
  now: Date;
  reason?: string | null; // declined / cancelled
  agreedPrice?: number | null; // undefined = unchanged
}

/** Writes an already-checked transition and its history row (= mock applyTransition). Call inside the locking transaction. */
export async function applyStatus(tx: Tx, id: string, c: StatusChange): Promise<void> {
  const reason = c.reason ?? null;
  await tx.serviceRequest.update({
    where: { id },
    data: {
      status: c.to,
      updatedAt: c.now, // D-7
      ...(c.to === 'accepted' ? {} : { closedBy: c.actor }),
      ...(c.to === 'declined' || c.to === 'cancelled' ? { reason } : {}),
      ...(c.to === 'completed' ? { completedAt: c.now } : {}),
      ...(c.agreedPrice === undefined ? {} : { agreedPrice: c.agreedPrice }),
    },
  });
  await tx.requestStatusEvent.create({
    data: { requestId: id, status: c.to, actor: c.actor, actorUserId: c.actorUserId, reason, at: c.now },
  });
}
