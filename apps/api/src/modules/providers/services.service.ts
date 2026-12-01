import { Injectable } from '@nestjs/common';
import { SERVICES_MAX, serviceNameKey, type Service, type ServiceBody } from '@fixit/contracts';
import type { AuthUser } from '../../common/auth/auth-user';
import { AppError } from '../../common/errors/app-error';
import { Clock } from '../../infra/clock/clock';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { SERVICE_SELECT, toService } from './mappers';
import { requireProviderId } from './own-provider.service';
import { lockProvider, refreshDerived } from './provider.repo';

@Injectable()
export class ServicesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: Clock,
  ) {}

  /** A24 add. ≤ 20 (422 services_max), unique case-insensitive name (409 service_name_taken), BR-10 recomputed. */
  async create(user: AuthUser, body: ServiceBody): Promise<Service> {
    const providerId = requireProviderId(user);
    const now = this.clock.now();
    const row = await this.prisma.$transaction(async (tx) => {
      await lockProvider(tx, providerId);
      if ((await tx.service.count({ where: { providerId } })) >= SERVICES_MAX)
        throw AppError.rule('services_max');
      const nameKey = serviceNameKey(body.name);
      if ((await tx.service.count({ where: { providerId, nameKey } })) > 0)
        throw AppError.conflict('service_name_taken');
      const s = await tx.service.create({
        data: { providerId, name: body.name, nameKey, price: body.price, unit: body.unit, createdAt: now },
        select: SERVICE_SELECT,
      });
      await refreshDerived(tx, providerId);
      return s;
    });
    return toService(row);
  }
}
