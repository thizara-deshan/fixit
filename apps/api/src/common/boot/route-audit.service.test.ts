import { Controller, Get, type NestApplicationOptions, type Type } from '@nestjs/common';
import { DiscoveryModule } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { describe, expect, it } from 'vitest';
import { Public } from '../decorators/public';
import { RouteAuditService } from './route-audit.service';

async function init(controller: Type): Promise<RouteAuditService> {
  const moduleRef = await Test.createTestingModule({
    imports: [DiscoveryModule],
    controllers: [controller],
    providers: [RouteAuditService],
  }).compile();
  const app = moduleRef.createNestApplication({ logger: false } as unknown as NestApplicationOptions);
  await app.init();
  const svc = app.get(RouteAuditService);
  await app.close();
  return svc;
}

@Controller()
class UndecoratedController {
  @Get('health')
  get(): string {
    return 'ok';
  }
}

@Controller('throwaway')
class UnregisteredController {
  @Public()
  @Get()
  get(): string {
    return 'ok';
  }
}

@Controller()
class GoodController {
  @Public()
  @Get('health')
  get(): string {
    return 'ok';
  }
}

describe('RouteAuditService (AC4)', () => {
  it('refuses to boot with a route that has neither @Public nor @Roles', async () => {
    await expect(init(UndecoratedController)).rejects.toThrow(
      /GET \/health \(UndecoratedController\.get\) has neither @Public\(\) nor @Roles\(\)/,
    );
  });
  it('refuses to boot with a route missing from ENDPOINTS', async () => {
    await expect(init(UnregisteredController)).rejects.toThrow(
      /GET \/throwaway .* matches no ENDPOINTS entry/,
    );
  });
  it('boots when every route matches its entry, and reports the routed ids', async () => {
    const svc = await init(GoodController);
    expect(svc.routedEndpointIds()).toEqual(['health']);
  });
});
