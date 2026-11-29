import { Email } from '@fixit/contracts';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { AppError } from '../errors/app-error';
import { respond } from '../http/respond';
import { ZodValidationPipe } from './zod-validation.pipe';

const Body = z.object({
  email: Email,
  services: z.array(z.object({ name: z.string().min(2, 'Too short.') })),
});

describe('ZodValidationPipe', () => {
  it('returns the parsed output', () => {
    expect(new ZodValidationPipe(Body).transform({ email: ' A@B.LK ', services: [] })).toEqual({
      email: 'a@b.lk',
      services: [],
    });
  });
  it('throws 400 VALIDATION_FAILED with SPEC messages keyed by path', () => {
    let caught: unknown;
    try {
      new ZodValidationPipe(Body).transform({ email: 'nope', services: [{ name: 'x' }] });
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeInstanceOf(AppError);
    if (!(caught instanceof AppError)) return;
    expect([caught.status, caught.code]).toEqual([400, 'VALIDATION_FAILED']);
    expect(caught.extra.fieldErrors).toEqual({
      email: ['Enter a valid email address, like name@example.com.'],
      'services.0.name': ['Too short.'],
    });
  });
});

describe('respond', () => {
  const Out = z.object({ id: z.string() });
  it('strips unknown keys', () => {
    expect(respond(Out, { id: 'a', secret: 'x' } as z.input<typeof Out>)).toEqual({ id: 'a' });
  });
  it('throws ZodError on a contract mismatch', () => {
    expect(() => respond(Out, { id: 1 } as unknown as z.input<typeof Out>)).toThrow(z.ZodError);
  });
});
