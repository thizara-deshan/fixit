import { Controller, Get, HttpCode, Param, Post } from '@nestjs/common';
import { CreateRequestBody, CustomerRequestView, Eligibility } from '@fixit/contracts';
import type { AuthUser } from '../../common/auth/auth-user';
import { CurrentUser } from '../../common/decorators/current-user';
import { ZBody } from '../../common/decorators/zod';
import { Roles } from '../../common/decorators/roles';
import { respond } from '../../common/http/respond';
import { CustomerRequestsService } from './customer-requests.service';

/** ARCH §3.4 customer rows: /me/request-eligibility/:providerId and /me/requests… */
@Controller('me')
export class CustomerRequestsController {
  constructor(private readonly requests: CustomerRequestsService) {}

  @Roles('user')
  @Get('request-eligibility/:providerId')
  async eligibility(
    @CurrentUser() user: AuthUser,
    @Param('providerId') providerId: string,
  ): Promise<Eligibility> {
    return respond(Eligibility, await this.requests.eligibility(user, providerId));
  }

  @Roles('user')
  @Post('requests')
  @HttpCode(200)
  async create(
    @CurrentUser() user: AuthUser,
    @ZBody(CreateRequestBody) body: CreateRequestBody,
  ): Promise<CustomerRequestView> {
    return respond(CustomerRequestView, await this.requests.create(user, body));
  }
}
