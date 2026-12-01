import {
  Id,
  OPEN_STATUSES,
  type CreateRequestBody,
  type CreateRequestContext,
  type EligibilityInput,
  type PriceUnit,
} from '@fixit/contracts';
import { LISTED_WHERE } from '../catalog/listed.repo';
import type { Tx } from './request.repo';

export interface OfferedService {
  id: string;
  name: string;
  price: number;
  unit: PriceUnit;
}
export interface CreateInputs {
  context: CreateRequestContext;
  profileMobile: string | null;
  service: OfferedService | null; // the chosen service, if the provider offers it
}

const openRequestsOf = (db: Tx, customerId: string) =>
  db.serviceRequest.findMany({
    where: { customerId, status: { in: [...OPEN_STATUSES] } },
    select: { ref: true, providerId: true },
    orderBy: { createdAt: 'asc' },
  });

const isListed = async (db: Tx, providerId: string): Promise<boolean> =>
  (await db.providerProfile.count({ where: { id: providerId, ...LISTED_WHERE } })) > 0;

/** Inputs for checkCreateRequest, read inside the create transaction after lockUser (ARCH §7.4). */
export async function gatherCreateInputs(
  tx: Tx,
  customerId: string,
  body: CreateRequestBody,
  now: Date,
): Promise<CreateInputs> {
  const customer = await tx.user.findUniqueOrThrow({
    where: { id: customerId },
    select: { emailConfirmedAt: true, mobile: true },
  });
  const provider = await tx.providerProfile.findUnique({
    where: { id: body.providerId },
    select: {
      id: true,
      userId: true,
      paused: true,
      services: { select: { id: true, name: true, price: true, unit: true } },
      areas: { select: { townId: true } },
    },
  });
  const listed = provider !== null && (await isListed(tx, provider.id));
  const open = await openRequestsOf(tx, customerId);
  return {
    context: {
      now,
      customer: {
        id: customerId,
        emailConfirmed: customer.emailConfirmedAt !== null,
        hasMobile: customer.mobile !== null,
      },
      provider:
        provider === null
          ? { userId: '', listed: false, paused: false, serviceIds: [], townIds: [] } // = mock: unknown → provider_unavailable
          : {
              userId: provider.userId,
              listed,
              paused: provider.paused,
              serviceIds: provider.services.map((s) => s.id),
              townIds: provider.areas.map((a) => a.townId),
            },
      openTotal: open.length,
      openWithProviderRef: open.find((r) => r.providerId === body.providerId)?.ref ?? null,
      body,
    },
    profileMobile: customer.mobile,
    service: provider?.services.find((s) => s.id === body.serviceId) ?? null,
  };
}

/** Inputs for evaluateEligibility (S3.E7). A malformed or unknown provider id → provider null. */
export async function gatherEligibility(
  db: Tx,
  viewer: EligibilityInput['viewer'],
  providerId: string,
): Promise<EligibilityInput> {
  const p = Id.safeParse(providerId).success
    ? await db.providerProfile.findUnique({
        where: { id: providerId },
        select: { id: true, userId: true, paused: true },
      })
    : null;
  return {
    viewer,
    provider: p === null ? null : { ...p, listed: await isListed(db, p.id) },
    openRequests: await openRequestsOf(db, viewer.userId),
  };
}
