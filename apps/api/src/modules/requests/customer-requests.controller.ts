import { Controller, Get, HttpCode, Param, Post } from '@nestjs/common';
import {
  CancelBody,
  CreateRequestBody,
  CustomerRequestView,
  Eligibility,
  MyRequestList,
  RequestListQuery,
} from '@fixit/contracts';
import type { AuthUser } from '../../common/auth/auth-user';
import { CurrentUser } from '../../common/decorators/current-user';
import { ZBody, ZQuery } from '../../common/decorators/zod';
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

  @Roles('user')
  @Get('requests')
  async list(
    @CurrentUser() user: AuthUser,
    @ZQuery(RequestListQuery) q: RequestListQuery,
  ): Promise<MyRequestList> {
    return respond(MyRequestList, await this.requests.list(user, q));
  }

  @Roles('user')
  @Get('requests/:ref')
  async get(@CurrentUser() user: AuthUser, @Param('ref') ref: string): Promise<CustomerRequestView> {
    return respond(CustomerRequestView, await this.requests.get(user, ref));
  }

  @Roles('user')
  @Post('requests/:ref/cancel')
  @HttpCode(200)
  async cancel(
    @CurrentUser() user: AuthUser,
    @Param('ref') ref: string,
    @ZBody(CancelBody) body: CancelBody,
  ): Promise<CustomerRequestView> {
    return respond(CustomerRequestView, await this.requests.cancel(user, ref, body));
  }
}
