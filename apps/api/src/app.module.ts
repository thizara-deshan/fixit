import { Module, type DynamicModule } from '@nestjs/common';
import { APP_FILTER, APP_GUARD, DiscoveryModule } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { RouteAuditService } from './common/boot/route-audit.service';
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter';
import { JwtAuthGuard } from './common/guards/jwt-auth.guard';
import { RolesGuard } from './common/guards/roles.guard';
import { AppConfigModule } from './config/config.module';
import type { Env } from './config/env.schema';
import { AuditModule } from './infra/audit/audit.module';
import { ClockModule } from './infra/clock/clock.module';
import { MailModule } from './infra/mail/mail.module';
import { PrismaModule } from './infra/prisma/prisma.module';
import { StorageModule } from './infra/storage/storage.module';
import { HealthModule } from './modules/health/health.module';

@Module({})
export class AppModule {
  static register(env: Env): DynamicModule {
    return {
      module: AppModule,
      imports: [
        AppConfigModule.forRoot(env),
        ThrottlerModule.forRoot([{ name: 'default', ttl: 60_000, limit: 300 }]), // D-9; per-route limits in M15
        DiscoveryModule,
        PrismaModule,
        ClockModule,
        MailModule,
        StorageModule,
        AuditModule,
        HealthModule,
      ],
      providers: [
        // Global guard order = registration order (ARCH §6.3): Throttler → JwtAuth → Roles
        { provide: APP_GUARD, useClass: ThrottlerGuard },
        { provide: APP_GUARD, useClass: JwtAuthGuard },
        { provide: APP_GUARD, useClass: RolesGuard },
        { provide: APP_FILTER, useClass: AllExceptionsFilter },
        RouteAuditService,
      ],
    };
  }
}
