import { Injectable } from '@nestjs/common';
import {
  checkCreateRequest,
  evaluateEligibility,
  expiresAt as requestExpiry,
  groupOf,
  PAGE_SIZE,
  statusesOf,
  type CancelBody,
  type CreateRequestBody,
  type CustomerRequestView,
  type Eligibility,
  type MyRequestList,
  type RequestCounts,
  type RequestListQuery,
} from '@fixit/contracts';
import type { AuthUser } from '../../common/auth/auth-user';
import { AppError } from '../../common/errors/app-error';
import { Clock } from '../../infra/clock/clock';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { REQUEST_SELECT, toCustomerViewOf, toDateColumn } from './mappers';
import { applyStatus, loadMachine, lockRequest, lockUser, nextRequestRef } from './request.repo';
import { RequestMailer } from './request-mailer.service';
import { RequestViewsService } from './request-views.service';
import { gatherCreateInputs, gatherEligibility } from './requests.policies';
import { transitionOrThrow } from './transitions';

/** ARCH §3.4 customer routes. "My" ids always come from the token (D3). */
@Injectable()
export class CustomerRequestsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: Clock,
    private readonly views: RequestViewsService,
    private readonly mailer: RequestMailer,
  ) {}

  /** F-14 / S3.E7: the same evaluation order as the mock. */
  async eligibility(user: AuthUser, providerId: string): Promise<Eligibility> {
    const viewer = {
      userId: user.id,
      isAdmin: user.roles.includes('admin'),
      emailConfirmed: user.emailConfirmed,
    };
    return evaluateEligibility(await gatherEligibility(this.prisma, viewer, providerId));
  }

  /** A11 (ARCH §7.4): lock the customer row, check, number, insert + pending event; email the provider after commit. */
  async create(user: AuthUser, body: CreateRequestBody): Promise<CustomerRequestView> {
    const now = this.clock.now();
    const id = await this.prisma.$transaction(async (tx) => {
      await lockUser(tx, user.id); // BR-33 counts can't race (D-6)
      const inputs = await gatherCreateInputs(tx, user.id, body, now);
      const check = checkCreateRequest(inputs.context);
      if (!check.ok) throw AppError.rule(check.rule, check.ref === undefined ? {} : { ref: check.ref });
      const service = inputs.service;
      const mobile = inputs.profileMobile ?? body.mobile;
      // Unreachable after checkCreateRequest (service_not_offered, mobile_missing); narrows the types.
      if (service === null || mobile === undefined)
        throw new AppError(500, 'INTERNAL', 'Create check passed without a service or a mobile');
      if (inputs.profileMobile === null)
        await tx.user.update({ where: { id: user.id }, data: { mobile, updatedAt: now } }); // BR-23 (D-12)
      const created = await tx.serviceRequest.create({
        data: {
          ref: await nextRequestRef(tx),
          customerId: user.id,
          providerId: body.providerId,
          serviceId: service.id,
          serviceName: service.name,
          servicePrice: service.price,
          serviceUnit: service.unit,
          preferredDate: toDateColumn(body.preferredDate),
          slot: body.slot,
          townId: body.townId,
          addressLine1: body.addressLine1,
          addressLine2: body.addressLine2 ?? null,
          description: body.description,
          customerMobile: mobile,
          status: 'pending',
          expiresAt: requestExpiry(now, body.preferredDate), // BR-31
          createdAt: now,
          updatedAt: now,
          events: { create: { status: 'pending', actor: 'customer', actorUserId: user.id, at: now } },
        },
        select: { id: true },
      });
      return created.id;
    });
    await this.mailer.created(id);
    return this.views.customer(id, now);
  }

  /** F-12 / S14: own rows only, newest update first, counts per group, 20 per page (= mock). */
  async list(user: AuthUser, q: RequestListQuery): Promise<MyRequestList> {
    const now = this.clock.now();
    const pageSize = PAGE_SIZE.myRequests;
    const where = { customerId: user.id, status: { in: [...statusesOf(q.status)] } };
    const [groups, total, rows] = await this.prisma.$transaction([
      this.prisma.serviceRequest.groupBy({
        by: ['status'],
        where: { customerId: user.id },
        _count: { _all: true },
        orderBy: { status: 'asc' },
      }),
      this.prisma.serviceRequest.count({ where }),
      this.prisma.serviceRequest.findMany({
        where,
        orderBy: [{ updatedAt: 'desc' }, { ref: 'desc' }],
        skip: (q.page - 1) * pageSize,
        take: pageSize,
        select: REQUEST_SELECT,
      }),
    ]);
    const counts: RequestCounts = { all: 0, open: 0, completed: 0, closed: 0 };
    for (const g of groups) {
      const n = typeof g._count === 'object' ? (g._count._all ?? 0) : 0;
      counts.all += n;
      counts[groupOf(g.status)] += n;
    }
    return {
      items: rows.map((r) => toCustomerViewOf(r, now)),
      page: q.page,
      pageSize,
      total,
      totalPages: Math.ceil(total / pageSize),
      counts,
    };
  }

  /** S13 / S15: another customer's ref → 404. */
  get(user: AuthUser, ref: string): Promise<CustomerRequestView> {
    return this.views.customerByRef(ref, user.id, this.clock.now());
  }

  /** A12 (BR-30): lock "my" request, state machine, cancel + event; email the provider after commit. */
  async cancel(user: AuthUser, ref: string, body: CancelBody): Promise<CustomerRequestView> {
    const now = this.clock.now();
    const id = await this.prisma.$transaction(async (tx) => {
      const found = await lockRequest(tx, ref, { customerId: user.id });
      if (found === null) throw AppError.notFound('Request'); // other customer → 404 (D4)
      const machine = await loadMachine(tx, found);
      transitionOrThrow(machine, 'cancelled', { kind: 'customer', userId: user.id }, now, {
        reason: body.reason,
      });
      await applyStatus(tx, found, {
        to: 'cancelled',
        actor: 'customer',
        actorUserId: user.id,
        now,
        reason: body.reason ?? null,
      });
      return found;
    });
    await this.mailer.cancelledByCustomer(id);
    return this.views.customer(id, now);
  }
}
