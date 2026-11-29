import { $Enums } from '@prisma/client';
import {
  AccountStatus,
  AuditAction,
  CategoryIcon,
  DocumentType,
  PriceUnit,
  RequestActor,
  RequestStatus,
  ReverificationReason,
  ReviewVisibility,
  SubmissionStatus,
  SubmissionTrigger,
  TimeSlot,
  VerificationStatus,
} from '@fixit/contracts';
import { describe, expect, it } from 'vitest';
import { fromPrismaIcon, toPrismaIcon } from './enum-map';

const SAME: [string, readonly string[], readonly string[]][] = [
  ['AccountStatus', Object.values($Enums.AccountStatus), AccountStatus.options],
  ['PriceUnit', Object.values($Enums.PriceUnit), PriceUnit.options],
  ['TimeSlot', Object.values($Enums.TimeSlot), TimeSlot.options],
  ['RequestStatus', Object.values($Enums.RequestStatus), RequestStatus.options],
  ['RequestActor', Object.values($Enums.RequestActor), RequestActor.options],
  ['VerificationStatus', Object.values($Enums.VerificationStatus), VerificationStatus.options],
  ['SubmissionStatus', Object.values($Enums.SubmissionStatus), SubmissionStatus.options],
  ['SubmissionTrigger', Object.values($Enums.SubmissionTrigger), SubmissionTrigger.options],
  ['DocumentType', Object.values($Enums.DocumentType), DocumentType.options],
  ['ReviewVisibility', Object.values($Enums.ReviewVisibility), ReviewVisibility.options],
  ['ReverificationReason', Object.values($Enums.ReverificationReason), ReverificationReason.options],
  ['AuditAction', Object.values($Enums.AuditAction), AuditAction.options],
];

describe('Prisma enums = contracts enums (ARCH §2.2)', () => {
  it.each(SAME)('%s', (_name, prismaValues, contractValues) => {
    expect(prismaValues).toEqual([...contractValues]);
  });
  it('CategoryIcon maps kebab ↔ snake both ways', () => {
    expect(CategoryIcon.options.map(toPrismaIcon)).toEqual(Object.values($Enums.CategoryIcon));
    for (const icon of CategoryIcon.options) expect(fromPrismaIcon(toPrismaIcon(icon))).toBe(icon);
  });
  it('has no Prisma enum without a check (AuthTokenType is API-only)', () => {
    expect(Object.keys($Enums).sort()).toEqual(
      [...SAME.map(([name]) => name), 'CategoryIcon', 'AuthTokenType'].sort(),
    );
  });
});
