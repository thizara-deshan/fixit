import { Module } from '@nestjs/common';
import { AccountController } from './account.controller';
import { AccountService } from './account.service';
import { MeService } from './me.service';

@Module({ controllers: [AccountController], providers: [MeService, AccountService], exports: [MeService] })
export class AccountModule {}
