import type { Prisma } from '@prisma/client';
import type { Review } from '@fixit/contracts';
import { REVIEW_SELECT, toPublicReview } from '../catalog/mappers';

/** What POST …/review answers: the public review + the request it belongs to. No author id/email is selected (D-6). */
export const OWN_REVIEW_SELECT = {
  ...REVIEW_SELECT,
  providerId: true,
  visibility: true,
  request: { select: { ref: true, serviceName: true } },
} satisfies Prisma.ReviewSelect;
export type OwnReviewRow = Prisma.ReviewGetPayload<{ select: typeof OWN_REVIEW_SELECT }>;

export function toReview(r: OwnReviewRow): Review {
  return {
    ...toPublicReview(r),
    requestRef: r.request.ref,
    serviceName: r.request.serviceName,
    providerId: r.providerId,
    visibility: r.visibility,
  };
}
