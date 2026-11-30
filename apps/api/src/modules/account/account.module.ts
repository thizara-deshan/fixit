import { Module } from '@nestjs/common';
import { TokensModule } from '../auth/tokens.module';
import { AccountController } from './account.controller';
import { AccountService } from './account.service';
import { MeService } from './me.service';

@Module({
  imports: [TokensModule],
  controllers: [AccountController],
  providers: [MeService, AccountService],
  exports: [MeService],
})
export class AccountModule {}
