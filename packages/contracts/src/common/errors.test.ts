import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { toFieldErrors } from './errors';

describe('toFieldErrors', () => {
  it('keys nested issues by dotted path', () => {
    const S = z.object({ services: z.array(z.object({ name: z.string().min(2, 'Too short.') })) });
    const r = S.safeParse({ services: [{ name: 'ok' }, { name: 'x' }] });
    expect(r.success).toBe(false);
    if (!r.success) expect(toFieldErrors(r.error)).toEqual({ 'services.1.name': ['Too short.'] });
  });
  it('collects several messages per key and puts root issues under _form', () => {
    const S = z
      .object({ a: z.string().min(3, 'Min 3.').regex(/\d/, 'Needs a digit.') })
      .refine(() => false, 'Whole form is wrong.');
    const r = S.safeParse({ a: 'x' });
    if (r.success) throw new Error('expected failure');
    expect(toFieldErrors(r.error)).toEqual({
      a: ['Min 3.', 'Needs a digit.'],
      _form: ['Whole form is wrong.'],
    });
    const root = z.string().safeParse(1);
    if (root.success) throw new Error('expected failure');
    expect(Object.keys(toFieldErrors(root.error))).toEqual(['_form']);
  });
});
