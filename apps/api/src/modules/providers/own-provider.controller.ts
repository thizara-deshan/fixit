import { Controller, Get } from '@nestjs/common';
import { OwnProvider } from '@fixit/contracts';
import type { AuthUser } from '../../common/auth/auth-user';
import { CurrentUser } from '../../common/decorators/current-user';
import { Roles } from '../../common/decorators/roles';
import { respond } from '../../common/http/respond';
import { OwnProviderService } from './own-provider.service';

/** ARCH §3.3 routes under /me/provider (pause is M24). "My" ids come from the token only. */
@Controller('me/provider')
export class OwnProviderController {
  constructor(private readonly own: OwnProviderService) {}

  @Roles('user')
  @Get()
  async get(@CurrentUser() user: AuthUser): Promise<OwnProvider> {
    return respond(OwnProvider, await this.own.get(user));
  }
}
