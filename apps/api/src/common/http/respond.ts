import type { z } from 'zod';

/** Parses every response with its contract schema. Unknown keys are stripped, so a mapper can't leak fields; a mismatch throws ZodError → 500 (ARCH §7.3). */
export const respond = <S extends z.ZodType>(schema: S, data: z.input<S>): z.output<S> => schema.parse(data);
