import { Injectable } from '@nestjs/common';
import { dashboardStats, type ProviderDashboard } from '@fixit/contracts';
import type { AuthUser } from '../../common/auth/auth-user';
import { Clock } from '../../infra/clock/clock';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { SERVICE_SELECT, toService } from './mappers';
import { requireProviderId } from './own-provider.service';
import { SERVICES_ORDER } from './provider.repo';

@Injectable()
export class DashboardService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: Clock,
  ) {}

  /** S20 stat tiles from the provider's own request rows (D-12). F-21 checklist stays null until M24. */
  async get(user: AuthUser): Promise<ProviderDashboard> {
    const id = requireProviderId(user);
    const now = this.clock.now();
    const [p, rows] = await this.prisma.$transaction([
      this.prisma.providerProfile.findUniqueOrThrow({
        where: { id },
        select: {
          ratingAvg: true,
          reviewCount: true,
          services: { select: SERVICE_SELECT, orderBy: SERVICES_ORDER },
        },
      }),
      this.prisma.serviceRequest.findMany({
        where: { providerId: id },
        select: { status: true, completedAt: true, expiresAt: true },
      }),
    ]);
    const records = rows.map((r) => ({
      status: r.status === 'pending' && r.expiresAt <= now ? ('expired' as const) : r.status,
      completedAt: r.completedAt?.toISOString() ?? null,
    }));
    return {
      stats: dashboardStats(records, { rating: p.ratingAvg, count: p.reviewCount }, now),
      services: p.services.map(toService),
      checklist: null,
    };
  }
}
