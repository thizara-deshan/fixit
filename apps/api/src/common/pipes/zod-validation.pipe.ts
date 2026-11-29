import type { PipeTransform } from '@nestjs/common';
import { toFieldErrors } from '@fixit/contracts';
import type { z } from 'zod';
import { AppError } from '../errors/app-error';

/** Created by @ZBody/@ZQuery/@ZParams, not by DI. Failure → 400 VALIDATION_FAILED with the SPEC messages. */
export class ZodValidationPipe<T extends z.ZodType> implements PipeTransform<unknown, z.output<T>> {
  constructor(private readonly schema: T) {}
  transform(value: unknown): z.output<T> {
    const r = this.schema.safeParse(value);
    if (!r.success) throw AppError.validation(toFieldErrors(r.error));
    return r.data;
  }
}
