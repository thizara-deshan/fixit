import { Injectable } from '@nestjs/common';
import type { OwnProvider } from '@fixit/contracts';
import type { AuthUser } from '../../common/auth/auth-user';
import { AppError } from '../../common/errors/app-error';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { OWN_SELECT, toOwnProvider } from './mappers';

/** The caller's own draft/listing id, from the token only (ARCH §6.3, D3). None → 404 ("never started"). */
export function requireProviderId(user: AuthUser): string {
  if (user.providerId === null) throw AppError.notFound('Provider');
  return user.providerId;
}

@Injectable()
export class OwnProviderService {
  constructor(private readonly prisma: PrismaService) {}

  /** GET /me/provider (S19, S23–S26, S28). */
  get(user: AuthUser): Promise<OwnProvider> {
    return this.load(requireProviderId(user));
  }

  /** Reads after a write's commit, so responses show the committed state. */
  async load(providerId: string): Promise<OwnProvider> {
    const row = await this.prisma.providerProfile.findUnique({
      where: { id: providerId },
      select: OWN_SELECT,
    });
    if (row === null) throw AppError.notFound('Provider');
    return toOwnProvider(row);
  }
}
