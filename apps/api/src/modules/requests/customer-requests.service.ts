import { Injectable } from '@nestjs/common';
import {
  checkCreateRequest,
  evaluateEligibility,
  expiresAt as requestExpiry,
  type CreateRequestBody,
  type CustomerRequestView,
  type Eligibility,
} from '@fixit/contracts';
import type { AuthUser } from '../../common/auth/auth-user';
import { AppError } from '../../common/errors/app-error';
import { Clock } from '../../infra/clock/clock';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { toDateColumn } from './mappers';
import { lockUser, nextRequestRef } from './request.repo';
import { RequestMailer } from './request-mailer.service';
import { RequestViewsService } from './request-views.service';
import { gatherCreateInputs, gatherEligibility } from './requests.policies';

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
}
