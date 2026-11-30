import type { Server } from 'node:http';
import {
  Controller,
  HttpCode,
  Post,
  type INestApplication,
  type NestApplicationOptions,
} from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';
import { FakeClock, Clock } from '../../infra/clock/clock';
import { Public } from '../decorators/public';
import { AllExceptionsFilter } from '../filters/all-exceptions.filter';
import { RateLimit } from './rate-limit.decorator';
import { RateLimitGuard } from './rate-limit.guard';
import { RateLimiter } from './rate-limiter';

@Controller('probe')
class ProbeController {
  @Public()
  @RateLimit('login')
  @Post('login')
  @HttpCode(204)
  login(): void {
    // probe
  }

  @Public()
  @Post('open')
  @HttpCode(204)
  open(): void {
    // probe
  }
}

let app: INestApplication | undefined;
afterEach(async () => {
  await app?.close();
  app = undefined;
});

async function boot(): Promise<Server> {
  const moduleRef = await Test.createTestingModule({
    controllers: [ProbeController],
    providers: [
      { provide: Clock, useValue: new FakeClock(new Date('2026-11-22T04:30:00.000Z')) },
      RateLimiter,
      { provide: APP_GUARD, useClass: RateLimitGuard },
      { provide: APP_FILTER, useClass: AllExceptionsFilter },
    ],
  }).compile();
  app = moduleRef.createNestApplication({ logger: false } as unknown as NestApplicationOptions);
  await app.init();
  return app.getHttpServer() as Server;
}

describe('RateLimitGuard', () => {
  it('6th login for the same email within a minute → 429 RATE_LIMITED', async () => {
    const s = await boot();
    const statuses: number[] = [];
    for (let i = 0; i < 6; i++)
      statuses.push((await request(s).post('/probe/login').send({ email: 'A@x.test' })).status);
    expect(statuses).toEqual([204, 204, 204, 204, 204, 429]);
    const res = await request(s).post('/probe/login').send({ email: 'a@x.test' });
    expect((res.body as { error: { code: string } }).error.code).toBe('RATE_LIMITED');
  });
  it('another email has its own bucket; undecorated routes are never limited', async () => {
    const s = await boot();
    for (let i = 0; i < 5; i++) await request(s).post('/probe/login').send({ email: 'a@x.test' });
    expect((await request(s).post('/probe/login').send({ email: 'b@x.test' })).status).toBe(204);
    for (let i = 0; i < 10; i++) expect((await request(s).post('/probe/open')).status).toBe(204);
  });
});
