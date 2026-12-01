import { Controller, Get } from '@nestjs/common';
import { VerificationState } from '@fixit/contracts';
import type { AuthUser } from '../../common/auth/auth-user';
import { CurrentUser } from '../../common/decorators/current-user';
import { Roles } from '../../common/decorators/roles';
import { respond } from '../../common/http/respond';
import { VerificationService } from './verification.service';

/** ARCH §3.3 verification routes (S26). */
@Controller('me/provider/verification')
export class VerificationController {
  constructor(private readonly verification: VerificationService) {}

  @Roles('provider')
  @Get()
  async get(@CurrentUser() user: AuthUser): Promise<VerificationState> {
    return respond(VerificationState, await this.verification.get(user));
  }
}
