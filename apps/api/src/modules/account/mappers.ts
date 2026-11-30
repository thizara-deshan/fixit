import type { Prisma } from '@prisma/client';
import { deriveRoles, displayNameOf, type AuthMethod, type Me } from '@fixit/contracts';

/** Everything Me needs from User + ProviderProfile. passwordHash/googleSub only derive authMethods. */
export const ME_SELECT = {
  id: true,
  fullName: true,
  email: true,
  emailConfirmedAt: true,
  mobile: true,
  passwordHash: true,
  googleSub: true,
  isAdmin: true,
  provider: {
    select: {
      id: true,
      businessName: true,
      onboardingStep: true,
      onboardingComplete: true,
      verificationStatus: true,
      reverificationReason: true,
      paused: true,
    },
  },
} satisfies Prisma.UserSelect;
export type MeRow = Prisma.UserGetPayload<{ select: typeof ME_SELECT }>;

export interface MeCounts {
  openRequestCount: number; // BR-33 hint: pending + accepted as customer
  pendingRequestCount: number; // as provider
  rejectionReason: string | null; // latest rejected submission
}

export function toMe(row: MeRow, c: MeCounts): Me {
  const authMethods: AuthMethod[] = [];
  if (row.passwordHash !== null) authMethods.push('password');
  if (row.googleSub !== null) authMethods.push('google');
  const p = row.provider;
  return {
    id: row.id,
    fullName: row.fullName,
    displayName: displayNameOf(row.fullName),
    email: row.email,
    emailConfirmed: row.emailConfirmedAt !== null,
    mobile: row.mobile,
    authMethods,
    roles: deriveRoles({ isAdmin: row.isAdmin, providerPublished: p?.onboardingComplete ?? false }),
    openRequestCount: c.openRequestCount,
    provider:
      p === null
        ? null
        : {
            id: p.id,
            businessName: p.businessName,
            onboarding: { complete: p.onboardingComplete, step: p.onboardingStep },
            verificationStatus: p.verificationStatus,
            reverificationReason: p.reverificationReason,
            rejectionReason: p.verificationStatus === 'rejected' ? c.rejectionReason : null,
            paused: p.paused,
            pendingRequestCount: c.pendingRequestCount,
          },
  };
}
