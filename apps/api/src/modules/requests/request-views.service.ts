import { Injectable } from '@nestjs/common';
import { RequestRef, type CustomerRequestView, type ProviderRequestView } from '@fixit/contracts';
import { AppError } from '../../common/errors/app-error';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { REQUEST_SELECT, toCustomerViewOf, toProviderViewOf } from './mappers';

/** Loads committed rows and projects them with contracts (privacy exists once, D18). */
@Injectable()
export class RequestViewsService {
  constructor(private readonly prisma: PrismaService) {}

  async customer(id: string, now: Date): Promise<CustomerRequestView> {
    return toCustomerViewOf(await this.byId(id), now);
  }

  async provider(id: string, now: Date): Promise<ProviderRequestView> {
    return toProviderViewOf(await this.byId(id), now);
  }

  /** S13/S15: another customer's, unknown or malformed ref → 404. */
  async customerByRef(ref: string, customerId: string, now: Date): Promise<CustomerRequestView> {
    const row = RequestRef.safeParse(ref).success
      ? await this.prisma.serviceRequest.findFirst({ where: { ref, customerId }, select: REQUEST_SELECT })
      : null;
    if (row === null) throw AppError.notFound('Request');
    return toCustomerViewOf(row, now);
  }

  /** S22: another provider's, unknown or malformed ref → 404. */
  async providerByRef(ref: string, providerId: string, now: Date): Promise<ProviderRequestView> {
    const row = RequestRef.safeParse(ref).success
      ? await this.prisma.serviceRequest.findFirst({ where: { ref, providerId }, select: REQUEST_SELECT })
      : null;
    if (row === null) throw AppError.notFound('Request');
    return toProviderViewOf(row, now);
  }

  private byId(id: string) {
    return this.prisma.serviceRequest.findUniqueOrThrow({ where: { id }, select: REQUEST_SELECT });
  }
}
