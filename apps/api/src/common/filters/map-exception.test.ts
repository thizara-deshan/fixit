import { BadRequestException, NotFoundException, PayloadTooLargeException } from '@nestjs/common';
import { ThrottlerException } from '@nestjs/throttler';
import { Prisma } from '@prisma/client';
import { TransitionError } from '@fixit/contracts';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { AppError } from '../errors/app-error';
import { mapException } from './map-exception';

const prismaError = (code: string) =>
  new Prisma.PrismaClientKnownRequestError('x', { code, clientVersion: 'test' });
const zodError = (() => {
  const r = z.string().safeParse(1);
  if (r.success) throw new Error('unreachable');
  return r.error;
})();
const summary = (e: unknown) => {
  const m = mapException(e);
  return [m.status, m.code, m.log];
};

describe('mapException (ARCH §7.3)', () => {
  it('AppError passes through with its extras', () => {
    const m = mapException(AppError.rule('own_listing'));
    expect([m.status, m.code, m.extra.details?.rule]).toEqual([422, 'RULE_VIOLATION', 'own_listing']);
  });
  it.each([
    ['not_owner', 404, 'NOT_FOUND'],
    ['not_allowed_for_actor', 403, 'FORBIDDEN'],
    ['final_status', 409, 'INVALID_TRANSITION'],
    ['past_cancel_deadline', 409, 'INVALID_TRANSITION'],
  ] as const)('TransitionError %s → %i', (reason, status, code) => {
    expect(summary(new TransitionError(reason))).toEqual([status, code, 'none']);
  });
  it('INVALID_TRANSITION carries details.reason', () => {
    expect(mapException(new TransitionError('expired')).extra).toEqual({ details: { reason: 'expired' } });
  });
  it('ZodError → 500 INTERNAL, logged as a contract violation', () => {
    expect(summary(zodError)).toEqual([500, 'INTERNAL', 'contract']);
  });
  it('Prisma P2002 → 409 CONFLICT, P2025 → 404, others → 500', () => {
    expect(summary(prismaError('P2002'))).toEqual([409, 'CONFLICT', 'none']);
    expect(summary(prismaError('P2025'))).toEqual([404, 'NOT_FOUND', 'none']);
    expect(summary(prismaError('P1001'))).toEqual([500, 'INTERNAL', 'error']);
  });
  it('HttpExceptions keep their status', () => {
    expect(summary(new NotFoundException())).toEqual([404, 'NOT_FOUND', 'none']);
    expect(summary(new ThrottlerException())).toEqual([429, 'RATE_LIMITED', 'none']);
    expect(summary(new PayloadTooLargeException())).toEqual([413, 'PAYLOAD_TOO_LARGE', 'none']);
    expect(summary(new BadRequestException())).toEqual([400, 'VALIDATION_FAILED', 'none']);
  });
  it('anything else → 500 INTERNAL, logged', () => {
    expect(summary(new Error('boom'))).toEqual([500, 'INTERNAL', 'error']);
    expect(summary('a string')).toEqual([500, 'INTERNAL', 'error']);
  });
});
