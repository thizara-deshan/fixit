import { Injectable } from '@nestjs/common';
import {
  compareInbox,
  matchesInboxSearch,
  PAGE_SIZE,
  type AcceptBody,
  type AgreedPriceBody,
  type CompleteBody,
  type DeclineBody,
  type InboxCounts,
  type ProviderRequestList,
  type ProviderRequestView,
  type ProviderRequestListQuery,
} from '@fixit/contracts';
import type { AuthUser } from '../../common/auth/auth-user';
import { AppError } from '../../common/errors/app-error';
import { Clock } from '../../infra/clock/clock';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { requireProviderId } from '../providers/own-provider.service';
import { REQUEST_SELECT, toProviderViewOf } from './mappers';
import { applyStatus, loadMachine, lockRequest } from './request.repo';
import { RequestMailer } from './request-mailer.service';
import { RequestViewsService } from './request-views.service';
import { transitionOrThrow } from './transitions';

/** ARCH §3.4 provider routes. The provider id comes from the token (D3); RolesGuard already required a listing. */
@Injectable()
export class ProviderRequestsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: Clock,
    private readonly views: RequestViewsService,
    private readonly mailer: RequestMailer,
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

  /** A13: lock, state machine (a lapsed pending → 409 expired), accept + event; email the customer after commit. */
  async accept(user: AuthUser, ref: string, body: AcceptBody): Promise<ProviderRequestView> {
    const providerId = requireProviderId(user);
    const now = this.clock.now();
    const id = await this.prisma.$transaction(async (tx) => {
      const found = await lockRequest(tx, ref, { providerId });
      if (found === null) throw AppError.notFound('Request'); // another provider's → 404 (D4)
      transitionOrThrow(await loadMachine(tx, found), 'accepted', { kind: 'provider', userId: user.id }, now);
      await applyStatus(tx, found, {
        to: 'accepted',
        actor: 'provider',
        actorUserId: user.id,
        now,
        agreedPrice: body.agreedPrice ?? null,
      });
      return found;
    });
    await this.mailer.accepted(id);
    return this.views.provider(id, now);
  }

  /** A14: decline with an optional reason (shown to the customer); email the customer after commit. */
  async decline(user: AuthUser, ref: string, body: DeclineBody): Promise<ProviderRequestView> {
    const providerId = requireProviderId(user);
    const now = this.clock.now();
    const id = await this.prisma.$transaction(async (tx) => {
      const found = await lockRequest(tx, ref, { providerId });
      if (found === null) throw AppError.notFound('Request');
      transitionOrThrow(await loadMachine(tx, found), 'declined', { kind: 'provider', userId: user.id }, now);
      await applyStatus(tx, found, {
        to: 'declined',
        actor: 'provider',
        actorUserId: user.id,
        now,
        reason: body.reason ?? null,
      });
      return found;
    });
    await this.mailer.declined(id);
    return this.views.provider(id, now);
  }

  /** A16 (BR-32): on/after the preferred date; agreed price omitted = unchanged; email the review link after commit. */
  async complete(user: AuthUser, ref: string, body: CompleteBody): Promise<ProviderRequestView> {
    const providerId = requireProviderId(user);
    const now = this.clock.now();
    const id = await this.prisma.$transaction(async (tx) => {
      const found = await lockRequest(tx, ref, { providerId });
      if (found === null) throw AppError.notFound('Request');
      transitionOrThrow(
        await loadMachine(tx, found),
        'completed',
        { kind: 'provider', userId: user.id },
        now,
      );
      await applyStatus(tx, found, {
        to: 'completed',
        actor: 'provider',
        actorUserId: user.id,
        now,
        ...(body.agreedPrice === undefined ? {} : { agreedPrice: body.agreedPrice }),
      });
      return found;
    });
    await this.mailer.completed(id);
    return this.views.provider(id, now);
  }

  /** A15: only while Accepted (else 409 invalid_transition, = mock). No history row, no email. */
  async setAgreedPrice(user: AuthUser, ref: string, body: AgreedPriceBody): Promise<ProviderRequestView> {
    const providerId = requireProviderId(user);
    const now = this.clock.now();
    const id = await this.prisma.$transaction(async (tx) => {
      const found = await lockRequest(tx, ref, { providerId });
      if (found === null) throw AppError.notFound('Request');
      const machine = await loadMachine(tx, found);
      if (machine.status !== 'accepted') throw AppError.transition('invalid_transition', machine.status);
      await tx.serviceRequest.update({
        where: { id: found },
        data: { agreedPrice: body.agreedPrice, updatedAt: now },
      });
      return found;
    });
    return this.views.provider(id, now);
  }
}
