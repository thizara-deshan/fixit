import type { Prisma } from '@prisma/client';
import {
  DocumentType,
  isVerificationEditable,
  type DocumentMeta,
  type OwnProvider,
  type Service,
  type VerificationState,
  type VerificationStatus,
} from '@fixit/contracts';
import { fromPrismaIcon } from '../../infra/prisma/enum-map';
import { SERVICES_ORDER } from './provider.repo';

export const SERVICE_SELECT = {
  id: true,
  name: true,
  price: true,
  unit: true,
} satisfies Prisma.ServiceSelect;
export type ServiceRow = Prisma.ServiceGetPayload<{ select: typeof SERVICE_SELECT }>;
export const toService = (s: ServiceRow): Service => ({
  id: s.id,
  name: s.name,
  price: s.price,
  unit: s.unit,
});

export const photoUrlOf = (photoKey: string): string => `/api/files/photos/${photoKey}`;

export const OWN_SELECT = {
  id: true,
  businessName: true,
  bio: true,
  yearsExperience: true,
  photoKey: true,
  onboardingStep: true,
  onboardingComplete: true,
  publishedAt: true,
  verificationStatus: true,
  verifiedAt: true,
  reverificationReason: true,
  paused: true,
  startingPrice: true,
  startingUnit: true,
  user: { select: { fullName: true } },
  category: { select: { id: true, name: true, icon: true } },
  services: { select: SERVICE_SELECT, orderBy: SERVICES_ORDER },
  areas: { select: { isBase: true, town: { select: { id: true, name: true } } } },
  submissions: {
    where: { status: 'rejected' as const },
    orderBy: { attempt: 'desc' as const },
    take: 1,
    select: { rejectionReason: true },
  },
} satisfies Prisma.ProviderProfileSelect;
export type OwnRow = Prisma.ProviderProfileGetPayload<{ select: typeof OWN_SELECT }>;

/** GET /me/provider and every own-listing write response (S19, S23–S26). */
export function toOwnProvider(r: OwnRow): OwnProvider {
  const base = r.areas.find((a) => a.isBase);
  return {
    id: r.id,
    ownerName: r.user.fullName,
    businessName: r.businessName,
    bio: r.bio,
    yearsExperience: r.yearsExperience,
    category: r.category
      ? { id: r.category.id, name: r.category.name, icon: fromPrismaIcon(r.category.icon) }
      : null,
    services: r.services.map(toService),
    baseTown: base ? { id: base.town.id, name: base.town.name } : null,
    otherTowns: r.areas
      .filter((a) => !a.isBase)
      .map((a) => ({ id: a.town.id, name: a.town.name }))
      .sort((a, b) => a.name.localeCompare(b.name)),
    photoUrl: r.photoKey === null ? null : photoUrlOf(r.photoKey),
    onboarding: { complete: r.onboardingComplete, step: r.onboardingStep },
    publishedAt: r.publishedAt?.toISOString() ?? null,
    verificationStatus: r.verificationStatus,
    verifiedAt: r.verifiedAt?.toISOString() ?? null,
    reverificationReason: r.reverificationReason,
    rejectionReason: r.verificationStatus === 'rejected' ? (r.submissions[0]?.rejectionReason ?? null) : null,
    paused: r.paused,
    startingPrice:
      r.startingPrice !== null && r.startingUnit !== null
        ? { amount: r.startingPrice, unit: r.startingUnit }
        : null,
  };
}

export const DOC_SELECT = {
  id: true,
  type: true,
  fileName: true,
  mimeType: true,
  sizeBytes: true,
  createdAt: true,
} satisfies Prisma.VerificationDocumentSelect;
export type DocRow = Prisma.VerificationDocumentGetPayload<{ select: typeof DOC_SELECT }>;

export const toDocumentMeta = (d: DocRow): DocumentMeta => ({
  id: d.id,
  type: d.type,
  fileName: d.fileName,
  mimeType: d.mimeType,
  sizeBytes: d.sizeBytes,
  url: `/api/files/documents/${d.id}`,
  createdAt: d.createdAt.toISOString(),
});

const slot = (t: DocumentType): number => DocumentType.options.indexOf(t);

/** S26: `docs` are the staged rows while editable, else the latest submission's (the caller picks). */
export function toVerificationState(
  p: { verificationStatus: VerificationStatus; verifiedAt: Date | null; rejectionReason: string | null },
  docs: readonly DocRow[],
): VerificationState {
  return {
    status: p.verificationStatus,
    editable: isVerificationEditable(p.verificationStatus),
    verifiedAt: p.verifiedAt?.toISOString() ?? null,
    rejectionReason: p.verificationStatus === 'rejected' ? p.rejectionReason : null,
    documents: [...docs].sort((a, b) => slot(a.type) - slot(b.type)).map(toDocumentMeta),
  };
}
