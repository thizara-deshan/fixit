import { Controller, HttpCode, Patch, Post } from '@nestjs/common';
import { Me, UpdateMeBody, ChangePasswordBody } from '@fixit/contracts';
import type { AuthUser } from '../../common/auth/auth-user';
import { CurrentUser } from '../../common/decorators/current-user';
import { Roles } from '../../common/decorators/roles';
import { ZBody } from '../../common/decorators/zod';
import { respond } from '../../common/http/respond';
import { AccountService } from './account.service';

@Controller('me')
export class AccountController {
  constructor(private readonly account: AccountService) {}

  @Roles('user')
  @Patch()
  async update(@CurrentUser() user: AuthUser, @ZBody(UpdateMeBody) body: UpdateMeBody): Promise<Me> {
    return respond(Me, await this.account.update(user, body));
  }

  @Roles('user')
  @Post('password')
  @HttpCode(204)
  async changePassword(
    @CurrentUser() user: AuthUser,
    @ZBody(ChangePasswordBody) body: ChangePasswordBody,
  ): Promise<void> {
    await this.account.changePassword(user, body);
  }
}
