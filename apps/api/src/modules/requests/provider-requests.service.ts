import { Injectable } from '@nestjs/common';
import {
  compareInbox,
  matchesInboxSearch,
  PAGE_SIZE,
  type InboxCounts,
  type ProviderRequestList,
  type ProviderRequestView,
  type ProviderRequestListQuery,
} from '@fixit/contracts';
import type { AuthUser } from '../../common/auth/auth-user';
import { Clock } from '../../infra/clock/clock';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { requireProviderId } from '../providers/own-provider.service';
import { REQUEST_SELECT, toProviderViewOf } from './mappers';
import { RequestViewsService } from './request-views.service';

/** ARCH §3.4 provider routes. The provider id comes from the token (D3); RolesGuard already required a listing. */
@Injectable()
export class ProviderRequestsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: Clock,
    private readonly views: RequestViewsService,
  ) {}

  /** S20/S21 (D-8): search what the provider may see, counts after search, S21 order, 20 per page (= mock inboxList). */
  async list(user: AuthUser, q: ProviderRequestListQuery): Promise<ProviderRequestList> {
    const providerId = requireProviderId(user);
    const now = this.clock.now();
    const rows = await this.prisma.serviceRequest.findMany({
      where: { providerId },
      select: {
        id: true,
        ref: true,
        status: true,
        createdAt: true,
        expiresAt: true,
        customer: { select: { fullName: true } },
      },
    });
    const mine = rows
      .map((r) => ({
        id: r.id,
        ref: r.ref,
        status: r.status,
        createdAt: r.createdAt.toISOString(),
        expiresAt: r.expiresAt.toISOString(),
        customerFullName: r.customer.fullName,
      }))
      .filter((r) => matchesInboxSearch(q.q, r));
    const counts: InboxCounts = {
      all: mine.length,
      pending: 0,
      accepted: 0,
      completed: 0,
      declined: 0,
      cancelled: 0,
      expired: 0,
    };
    for (const r of mine) counts[r.status] += 1;
    const filtered = (q.status === 'all' ? mine : mine.filter((r) => r.status === q.status)).sort(
      compareInbox(q.status),
    );
    const pageSize = PAGE_SIZE.providerRequests;
    const pageIds = filtered.slice((q.page - 1) * pageSize, q.page * pageSize).map((r) => r.id);
    const full = await this.prisma.serviceRequest.findMany({
      where: { id: { in: pageIds } },
      select: REQUEST_SELECT,
    });
    const byId = new Map(full.map((r) => [r.id, r]));
    const items = pageIds.flatMap((id) => {
      const r = byId.get(id);
      return r === undefined ? [] : [toProviderViewOf(r, now)];
    });
    return {
      items,
      page: q.page,
      pageSize,
      total: filtered.length,
      totalPages: Math.ceil(filtered.length / pageSize),
      counts,
    };
  }

  /** S22: another provider's ref → 404. */
  get(user: AuthUser, ref: string): Promise<ProviderRequestView> {
    return this.views.providerByRef(ref, requireProviderId(user), this.clock.now());
  }
}
