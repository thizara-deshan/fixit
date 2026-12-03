import { Controller, HttpCode, Param, Post } from '@nestjs/common';
import { CreateReviewBody, Review } from '@fixit/contracts';
import type { AuthUser } from '../../common/auth/auth-user';
import { CurrentUser } from '../../common/decorators/current-user';
import { Roles } from '../../common/decorators/roles';
import { ZBody } from '../../common/decorators/zod';
import { respond } from '../../common/http/respond';
import { ReviewsService } from './reviews.service';

/** ARCH §3.5 row 1 (F-28, S16, A19). Admin → 403 (role), another customer / the provider → 404 (service). */
@Controller('me')
export class ReviewsController {
  constructor(private readonly reviews: ReviewsService) {}

  @Roles('user')
  @Post('requests/:ref/review')
  @HttpCode(200) // D-2: = the mock
  async create(
    @CurrentUser() user: AuthUser,
    @Param('ref') ref: string,
    @ZBody(CreateReviewBody) body: CreateReviewBody,
  ): Promise<Review> {
    return respond(Review, await this.reviews.create(user, ref, body));
  }
}
