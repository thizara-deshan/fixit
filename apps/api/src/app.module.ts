import { Module, type DynamicModule } from '@nestjs/common';
import { APP_FILTER, APP_GUARD, DiscoveryModule } from '@nestjs/core';
import { ScheduleModule } from '@nestjs/schedule';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { RouteAuditService } from './common/boot/route-audit.service';
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter';
import { JwtAuthGuard } from './common/guards/jwt-auth.guard';
import { RolesGuard } from './common/guards/roles.guard';
import { RateLimitGuard } from './common/rate-limit/rate-limit.guard';
import { RateLimiter } from './common/rate-limit/rate-limiter';
import { AppConfigModule } from './config/config.module';
import type { Env } from './config/env.schema';
import { AuditModule } from './infra/audit/audit.module';
import { ClockModule } from './infra/clock/clock.module';
import { MailModule } from './infra/mail/mail.module';
import { PrismaModule } from './infra/prisma/prisma.module';
import { StorageModule } from './infra/storage/storage.module';
import { AuthModule } from './modules/auth/auth.module';
import { CatalogModule } from './modules/catalog/catalog.module';
import { ProvidersModule } from './modules/providers/providers.module';
import { JobsModule } from './modules/requests/jobs.module';
import { RequestsModule } from './modules/requests/requests.module';
import { ReviewsModule } from './modules/reviews/reviews.module';
import { HealthModule } from './modules/health/health.module';

@Module({})
export class AppModule {
  static register(env: Env): DynamicModule {
    return {
      module: AppModule,
      imports: [
        AppConfigModule.forRoot(env),
        ThrottlerModule.forRoot([{ name: 'default', ttl: 60_000, limit: 300 }]), // default only; per-route limits: RateLimitGuard (decision 008)
        DiscoveryModule,
        PrismaModule,
        ClockModule,
        MailModule,
        StorageModule,
        AuditModule,
        HealthModule,
        AuthModule,
        CatalogModule,
        ProvidersModule,
        RequestsModule,
        ReviewsModule,
        ...(env.ENABLE_JOBS ? [ScheduleModule.forRoot(), JobsModule] : []), // tests: ENABLE_JOBS=false, call ExpiryJob.run directly
      ],
      providers: [
        // Global guard order = registration order (ARCH §6.3): Throttler → JwtAuth → Roles → RateLimit
        { provide: APP_GUARD, useClass: ThrottlerGuard },
        { provide: APP_GUARD, useClass: JwtAuthGuard },
        { provide: APP_GUARD, useClass: RolesGuard },
        { provide: APP_GUARD, useClass: RateLimitGuard }, // 4th: after Roles (decision 008)
        RateLimiter,
        { provide: APP_FILTER, useClass: AllExceptionsFilter },
        RouteAuditService,
      ],
    };
  }
}
