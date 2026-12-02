import { Controller, Get, HttpCode, Param, Post, Put } from '@nestjs/common';
import {
  AcceptBody,
  AgreedPriceBody,
  CompleteBody,
  DeclineBody,
  ProviderRequestList,
  ProviderRequestListQuery,
  ProviderRequestView,
} from '@fixit/contracts';
import type { AuthUser } from '../../common/auth/auth-user';
import { CurrentUser } from '../../common/decorators/current-user';
import { Roles } from '../../common/decorators/roles';
import { ZBody, ZQuery } from '../../common/decorators/zod';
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

  @Roles('provider')
  @Get(':ref')
  async get(@CurrentUser() user: AuthUser, @Param('ref') ref: string): Promise<ProviderRequestView> {
    return respond(ProviderRequestView, await this.requests.get(user, ref));
  }

  @Roles('provider')
  @Post(':ref/accept')
  @HttpCode(200)
  async accept(
    @CurrentUser() user: AuthUser,
    @Param('ref') ref: string,
    @ZBody(AcceptBody) body: AcceptBody,
  ): Promise<ProviderRequestView> {
    return respond(ProviderRequestView, await this.requests.accept(user, ref, body));
  }

  @Roles('provider')
  @Post(':ref/decline')
  @HttpCode(200)
  async decline(
    @CurrentUser() user: AuthUser,
    @Param('ref') ref: string,
    @ZBody(DeclineBody) body: DeclineBody,
  ): Promise<ProviderRequestView> {
    return respond(ProviderRequestView, await this.requests.decline(user, ref, body));
  }

  @Roles('provider')
  @Post(':ref/complete')
  @HttpCode(200)
  async complete(
    @CurrentUser() user: AuthUser,
    @Param('ref') ref: string,
    @ZBody(CompleteBody) body: CompleteBody,
  ): Promise<ProviderRequestView> {
    return respond(ProviderRequestView, await this.requests.complete(user, ref, body));
  }

  @Roles('provider')
  @Put(':ref/agreed-price')
  async setAgreedPrice(
    @CurrentUser() user: AuthUser,
    @Param('ref') ref: string,
    @ZBody(AgreedPriceBody) body: AgreedPriceBody,
  ): Promise<ProviderRequestView> {
    return respond(ProviderRequestView, await this.requests.setAgreedPrice(user, ref, body));
  }
}
