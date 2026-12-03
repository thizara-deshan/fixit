import type { PrismaClient, RequestStatus } from '@prisma/client';
import { addDays, colomboToday, expiresAt as expiryFor } from '@fixit/contracts';
import { TEST_NOW } from './app';
import { createUser } from './auth-helpers';
import { authAs } from './providers';

/** 2026-11-22: the Colombo day of TEST_NOW. */
export const TODAY = colomboToday(TEST_NOW);
export const day = (n: number): string => addDays(TODAY, n);
const HOUR = 3_600_000;
export const hoursBefore = (h: number): Date => new Date(TEST_NOW.getTime() - h * HOUR);

let mobileSeq = 0;
/** A different valid E.164 mobile on every call (+9477xxxxxxx). */
export function nextMobile(): string {
  mobileSeq += 1;
  return `+9477${String(1_000_000 + mobileSeq).slice(-7)}`;
}

export interface Customer {
  id: string;
  email: string;
  fullName: string;
  mobile: string; // '' when created without one
  auth: { Authorization: string };
}
export async function createCustomer(
  prisma: PrismaClient,
  o: { fullName?: string; mobile?: string | null; confirmed?: boolean } = {},
): Promise<Customer> {
  const mobile = o.mobile === undefined ? nextMobile() : o.mobile;
  const u = await createUser(prisma, {
    fullName: o.fullName ?? 'Olivia Martinez',
    mobile,
    ...(o.confirmed === undefined ? {} : { confirmed: o.confirmed }),
  });
  return { id: u.id, email: u.email, fullName: u.fullName, mobile: u.mobile ?? '', auth: authAs(u.id) };
}

export const PRIVATE_ADDRESS_1 = '42 Private Lane, Colombo 05';
export const PRIVATE_ADDRESS_2 = 'Flat 3B';

export interface SeedRequestOptions {
  customer: { id: string; mobile: string };
  provider: { providerId: string; userId: string };
  status?: RequestStatus;
  preferredDate?: string; // default day(3)
  createdAt?: Date; // default 1 h before TEST_NOW
  agreedPrice?: number | null;
  reason?: string | null;
}
let refSeq = 7000;
/** A request row with a consistent history (pending → …), like the fixtures. Limits are not checked. */
export async function seedRequest(
  prisma: PrismaClient,
  o: SeedRequestOptions,
): Promise<{ id: string; ref: string }> {
  refSeq += 1;
  const status = o.status ?? 'pending';
  const createdAt = o.createdAt ?? hoursBefore(1);
  const preferredDate = o.preferredDate ?? day(3);
  const later = new Date(createdAt.getTime() + HOUR / 2);
  type Step = {
    status: RequestStatus;
    actor: 'customer' | 'provider' | 'system';
    actorUserId: string | null;
    at: Date;
  };
  const steps: Step[] = [{ status: 'pending', actor: 'customer', actorUserId: o.customer.id, at: createdAt }];
  if (status === 'accepted' || status === 'completed')
    steps.push({ status: 'accepted', actor: 'provider', actorUserId: o.provider.userId, at: later });
  if (status === 'completed')
    steps.push({
      status: 'completed',
      actor: 'provider',
      actorUserId: o.provider.userId,
      at: new Date(later.getTime() + HOUR),
    });
  if (status === 'declined')
    steps.push({ status, actor: 'provider', actorUserId: o.provider.userId, at: later });
  if (status === 'cancelled')
    steps.push({ status, actor: 'customer', actorUserId: o.customer.id, at: later });
  if (status === 'expired') steps.push({ status, actor: 'system', actorUserId: null, at: later });
  const last = steps[steps.length - 1] ?? steps[0];
  const closed = status !== 'pending' && status !== 'accepted';
  const row = await prisma.serviceRequest.create({
    data: {
      ref: `FX-${String(refSeq)}`,
      customerId: o.customer.id,
      providerId: o.provider.providerId,
      serviceName: 'Leak repair',
      servicePrice: 2500,
      serviceUnit: 'per_hour',
      preferredDate: new Date(`${preferredDate}T00:00:00.000Z`),
      slot: 'morning',
      townId: 'colombo',
      addressLine1: PRIVATE_ADDRESS_1,
      addressLine2: PRIVATE_ADDRESS_2,
      description: 'Kitchen tap is leaking under the sink.',
      customerMobile: o.customer.mobile,
      agreedPrice: o.agreedPrice ?? null,
      status,
      reason: o.reason ?? null,
      closedBy: closed ? (last?.actor ?? null) : null,
      expiresAt: expiryFor(createdAt, preferredDate),
      completedAt: status === 'completed' ? (last?.at ?? null) : null,
      createdAt,
      updatedAt: last?.at ?? createdAt,
      events: {
        create: steps.map((s) => ({
          status: s.status,
          actor: s.actor,
          actorUserId: s.actorUserId,
          reason: s.status === status ? (o.reason ?? null) : null,
          at: s.at,
        })),
      },
    },
    select: { id: true, ref: true },
  });
  return row;
}

/** A valid POST /me/requests body for the listing's first service. */
export async function createBody(
  prisma: PrismaClient,
  providerId: string,
  o: Record<string, unknown> = {},
): Promise<Record<string, unknown>> {
  const s = await prisma.service.findFirstOrThrow({ where: { providerId }, select: { id: true } });
  return {
    providerId,
    serviceId: s.id,
    preferredDate: day(3),
    slot: 'morning',
    townId: 'colombo',
    addressLine1: '42 Galle Road, Colombo 03',
    description: 'Kitchen tap is leaking under the sink.',
    ...o,
  };
}
