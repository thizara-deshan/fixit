import { HttpException } from '@nestjs/common';
import { TransitionError, type ErrorCode } from '@fixit/contracts';
import { ZodError } from 'zod';
import { prismaErrorCode } from '../../infra/prisma/errors';
import { AppError, type AppErrorExtra } from '../errors/app-error';

export type LogLevel = 'none' | 'error' | 'contract';
export interface MappedError {
  status: number;
  code: ErrorCode;
  message: string;
  extra: AppErrorExtra;
  log: LogLevel;
}

const CODE_BY_STATUS: Readonly<Partial<Record<number, ErrorCode>>> = {
  400: 'VALIDATION_FAILED',
  401: 'UNAUTHENTICATED',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  409: 'CONFLICT',
  413: 'PAYLOAD_TOO_LARGE',
  415: 'UNSUPPORTED_MEDIA',
  422: 'RULE_VIOLATION',
  429: 'RATE_LIMITED',
};

const plain = (status: number, code: ErrorCode, message: string, log: LogLevel = 'none'): MappedError => ({
  status,
  code,
  message,
  extra: {},
  log,
});

// A ZodError from contracts' zod copy may not be `instanceof` this one; the name check covers it.
const isZodError = (e: unknown): boolean =>
  e instanceof ZodError || (e instanceof Error && e.name === 'ZodError');

/** ARCH §7.3. Pure, so every branch is unit-tested. */
export function mapException(e: unknown): MappedError {
  if (e instanceof AppError)
    return {
      status: e.status,
      code: e.code,
      message: e.message,
      extra: e.extra,
      log: e.status >= 500 ? 'error' : 'none',
    };
  if (e instanceof TransitionError) {
    if (e.reason === 'not_owner') return plain(404, 'NOT_FOUND', 'Not found');
    if (e.reason === 'not_allowed_for_actor') return plain(403, 'FORBIDDEN', 'Forbidden');
    return { ...plain(409, 'INVALID_TRANSITION', e.message), extra: { details: { reason: e.reason } } };
  }
  if (isZodError(e)) return plain(500, 'INTERNAL', 'Internal error', 'contract'); // only respond() lets one escape
  const prisma = prismaErrorCode(e);
  if (prisma === 'P2002') return plain(409, 'CONFLICT', 'Unique constraint failed');
  if (prisma === 'P2025') return plain(404, 'NOT_FOUND', 'Not found');
  if (e instanceof HttpException) {
    const status = e.getStatus();
    if (status < 500) return plain(status, CODE_BY_STATUS[status] ?? 'VALIDATION_FAILED', e.message);
  }
  return plain(500, 'INTERNAL', 'Internal error', 'error');
}
