import type { Server } from 'node:http';
import {
  Controller,
  Get,
  type INestApplication,
  type NestApplicationOptions,
  type Type,
} from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';
import { testEnv } from '../../../test/env';
import { bearer, signAccessToken, signExpiredToken, signWithWrongSecret } from '../../../test/tokens';
import { ENV } from '../../config/config.module';
import { PrismaService } from '../../infra/prisma/prisma.service';
import type { AuthUser } from '../auth/auth-user';
import { CurrentUser } from '../decorators/current-user';
import { Public } from '../decorators/public';
import { Roles } from '../decorators/roles';
import { AllExceptionsFilter } from '../filters/all-exceptions.filter';
import { JwtAuthGuard } from './jwt-auth.guard';
import { RolesGuard } from './roles.guard';

interface FakeUser {
  id: string;
  status: 'active' | 'suspended';
  isAdmin: boolean;
  emailConfirmedAt: Date | null;
  provider: { id: string; onboardingComplete: boolean } | null;
}
const base = {
  status: 'active',
  isAdmin: false,
  emailConfirmedAt: new Date('2026-01-01T00:00:00Z'),
  provider: null,
} as const;
const USERS: Record<string, FakeUser> = {
  'u-cust': { ...base, id: 'u-cust' },
  'u-unconfirmed': { ...base, id: 'u-unconfirmed', emailConfirmedAt: null },
  'u-draft': { ...base, id: 'u-draft', provider: { id: 'p-draft', onboardingComplete: false } },
  'u-prov': { ...base, id: 'u-prov', provider: { id: 'p-prov', onboardingComplete: true } },
  'u-admin': { ...base, id: 'u-admin', isAdmin: true },
  'u-susp': { ...base, id: 'u-susp', status: 'suspended' },
};
const fakePrisma = {
  user: { findUnique: (args: { where: { id: string } }) => Promise.resolve(USERS[args.where.id] ?? null) },
};

@Controller('probe')
class ProbeController {
  @Public()
  @Get('open')
  open(): { ok: true } {
    return { ok: true };
  }
  @Roles('user')
  @Get('user')
  user(): { ok: true } {
    return { ok: true };
  }
  @Roles('provider')
  @Get('provider')
  provider(): { ok: true } {
    return { ok: true };
  }
  @Roles('admin')
  @Get('admin')
  admin(): { ok: true } {
    return { ok: true };
  }
  @Roles('user', 'admin')
  @Get('me')
  me(@CurrentUser() u: AuthUser): AuthUser {
    return u;
  }
}

let app: INestApplication | undefined;
async function boot(guards: Type[]): Promise<Server> {
  const moduleRef = await Test.createTestingModule({
    controllers: [ProbeController],
    providers: [
      { provide: ENV, useValue: testEnv() },
      { provide: PrismaService, useValue: fakePrisma },
      ...guards.map((g) => ({ provide: APP_GUARD, useClass: g })),
      { provide: APP_FILTER, useClass: AllExceptionsFilter },
    ],
  }).compile();
  app = moduleRef.createNestApplication({ logger: false } as unknown as NestApplicationOptions);
  await app.init();
  return app.getHttpServer() as Server;
}
afterEach(async () => {
  await app?.close();
  app = undefined;
});

const tok = (id: string) => bearer(signAccessToken(id, ['customer']));

describe('JwtAuthGuard', () => {
  it('lets anonymous callers through @Public()', async () => {
    const s = await boot([JwtAuthGuard]);
    expect((await request(s).get('/probe/open')).status).toBe(200);
  });
  it.each([
    ['no header', {}],
    ['not Bearer', { Authorization: 'Basic abc' }],
    ['garbage token', bearer('abc.def.ghi')],
    ['wrong secret', bearer(signWithWrongSecret('u-cust', ['customer']))],
    ['expired', bearer(signExpiredToken('u-cust', ['customer']))],
    ['unknown user', bearer(signAccessToken('u-missing', ['customer']))],
  ])('401 UNAUTHENTICATED for %s', async (_name, headers) => {
    const s = await boot([JwtAuthGuard]);
    const res = await request(s).get('/probe/user').set(headers);
    expect([res.status, (res.body as { error: { code: string } }).error.code]).toEqual([
      401,
      'UNAUTHENTICATED',
    ]);
  });
  it('401 ACCOUNT_SUSPENDED for a suspended user', async () => {
    const s = await boot([JwtAuthGuard]);
    const res = await request(s).get('/probe/user').set(tok('u-susp'));
    expect([res.status, (res.body as { error: { code: string } }).error.code]).toEqual([
      401,
      'ACCOUNT_SUSPENDED',
    ]);
  });
  it('derives roles from the DB, not the token claim', async () => {
    const s = await boot([JwtAuthGuard]);
    const res = await request(s)
      .get('/probe/me')
      .set(bearer(signAccessToken('u-prov', ['admin'])));
    expect(res.body).toEqual({
      id: 'u-prov',
      roles: ['customer', 'provider'],
      providerId: 'p-prov',
      emailConfirmed: true,
      sessionId: null,
    });
    const draft = await request(s).get('/probe/me').set(tok('u-draft'));
    expect(draft.body).toEqual({
      id: 'u-draft',
      roles: ['customer'],
      providerId: 'p-draft',
      emailConfirmed: true,
      sessionId: null,
    });
    const unconfirmed = await request(s).get('/probe/me').set(tok('u-unconfirmed'));
    expect((unconfirmed.body as AuthUser).emailConfirmed).toBe(false);
  });
  it('exposes the sid claim as sessionId', async () => {
    const s = await boot([JwtAuthGuard]);
    const res = await request(s)
      .get('/probe/me')
      .set(bearer(signAccessToken('u-cust', ['customer'], 'fam-1')));
    expect((res.body as AuthUser).sessionId).toBe('fam-1');
  });
});

describe('RolesGuard (after JwtAuthGuard)', () => {
  it.each([
    ['u-cust', '/probe/user', 200],
    ['u-cust', '/probe/provider', 403],
    ['u-cust', '/probe/admin', 403],
    ['u-draft', '/probe/provider', 403],
    ['u-prov', '/probe/provider', 200],
    ['u-prov', '/probe/user', 200],
    ['u-admin', '/probe/user', 403],
    ['u-admin', '/probe/provider', 403],
    ['u-admin', '/probe/admin', 200],
    ['u-admin', '/probe/me', 200],
    ['u-cust', '/probe/me', 200],
  ])('%s GET %s → %i', async (id, path, status) => {
    const s = await boot([JwtAuthGuard, RolesGuard]);
    const res = await request(s).get(path).set(tok(id));
    expect(res.status).toBe(status);
    if (status === 403) expect((res.body as { error: { code: string } }).error.code).toBe('FORBIDDEN');
  });
  it('anonymous on @Roles → 401, on @Public → 200', async () => {
    const s = await boot([JwtAuthGuard, RolesGuard]);
    expect((await request(s).get('/probe/admin')).status).toBe(401);
    expect((await request(s).get('/probe/open')).status).toBe(200);
  });
});
