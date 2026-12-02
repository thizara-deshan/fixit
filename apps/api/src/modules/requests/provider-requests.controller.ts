import { Controller, Get } from '@nestjs/common';
import { ProviderRequestList, ProviderRequestListQuery } from '@fixit/contracts';
import type { AuthUser } from '../../common/auth/auth-user';
import { CurrentUser } from '../../common/decorators/current-user';
import { Roles } from '../../common/decorators/roles';
import { ZQuery } from '../../common/decorators/zod';
import { respond } from '../../common/http/respond';
import { ProviderRequestsService } from './provider-requests.service';

/** ARCH §3.4 provider rows under /me/provider/requests. */
@Controller('me/provider/requests')
export class ProviderRequestsController {
  constructor(private readonly requests: ProviderRequestsService) {}

  @Roles('provider')
  @Get()
  async list(
    @CurrentUser() user: AuthUser,
    @ZQuery(ProviderRequestListQuery) q: ProviderRequestListQuery,
  ): Promise<ProviderRequestList> {
    return respond(ProviderRequestList, await this.requests.list(user, q));
  }
}
