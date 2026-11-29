import { Body, Param, Query } from '@nestjs/common';
import type { z } from 'zod';
import { ZodValidationPipe } from '../pipes/zod-validation.pipe';

export const ZBody = (schema: z.ZodType): ParameterDecorator => Body(new ZodValidationPipe(schema));
export const ZQuery = (schema: z.ZodType): ParameterDecorator => Query(new ZodValidationPipe(schema));
export const ZParams = (schema: z.ZodType): ParameterDecorator => Param(new ZodValidationPipe(schema));
