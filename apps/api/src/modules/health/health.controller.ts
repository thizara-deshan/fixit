import { Controller, Get } from '@nestjs/common';
import { HealthResponse } from '@fixit/contracts';
import { Public } from '../../common/decorators/public';
import { respond } from '../../common/http/respond';
import { HealthService } from './health.service';

@Controller()
export class HealthController {
  constructor(private readonly health: HealthService) {}

  @Public()
  @Get('health')
  async get(): Promise<HealthResponse> {
    return respond(HealthResponse, await this.health.check());
  }
}
