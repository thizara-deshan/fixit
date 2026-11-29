import type { Server } from 'node:http';
import { Controller, Get, Logger, type INestApplication, type NestApplicationOptions } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { ErrorEnvelope } from '@fixit/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { AppError } from '../errors/app-error';
import { respond } from '../http/respond';
import { requestIdMiddleware } from '../http/request-id.middleware';
import { AllExceptionsFilter } from './all-exceptions.filter';

const Out = z.object({ name: z.string() });

@Controller('boom')
class BoomController {
  @Get('contract')
  contract(): z.output<typeof Out> {
    return respond(Out, { name: 42 } as unknown as z.input<typeof Out>); // forced contract bug
  }
  @Get('rule')
  rule(): never {
    throw AppError.rule('open_limit_reached');
  }
}

let app: INestApplication;
let server: Server;
const logError = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);

beforeAll(async () => {
  const moduleRef = await Test.createTestingModule({
    controllers: [BoomController],
    providers: [{ provide: APP_FILTER, useClass: AllExceptionsFilter }],
  }).compile();
  app = moduleRef.createNestApplication({ logger: false } as unknown as NestApplicationOptions);
  app.setGlobalPrefix('api');
  app.use(requestIdMiddleware);
  await app.init();
  server = app.getHttpServer() as Server;
});
afterAll(async () => {
  await app.close();
});

describe('AllExceptionsFilter over HTTP', () => {
  it('unknown route → 404 NOT_FOUND envelope with the response request id', async () => {
    const res = await request(server).get('/api/nope');
    expect(res.status).toBe(404);
    const body = ErrorEnvelope.parse(res.body);
    expect(body.error.code).toBe('NOT_FOUND');
    expect(body.error.requestId).toBe(res.headers['x-request-id']);
  });
  it('a ZodError from respond() → 500 INTERNAL and a CONTRACT VIOLATION log line', async () => {
    logError.mockClear();
    const res = await request(server).get('/api/boom/contract').set('x-request-id', 'trace-1');
    expect(res.status).toBe(500);
    expect(ErrorEnvelope.parse(res.body).error).toMatchObject({ code: 'INTERNAL', requestId: 'trace-1' });
    expect(logError).toHaveBeenCalledWith(expect.stringContaining('CONTRACT VIOLATION'), expect.any(String));
  });
  it('AppError.rule → 422 with details.rule', async () => {
    const res = await request(server).get('/api/boom/rule');
    expect(res.status).toBe(422);
    expect(ErrorEnvelope.parse(res.body).error.details?.rule).toBe('open_limit_reached');
  });
});
