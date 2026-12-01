import { Injectable, Logger } from '@nestjs/common';
import type { RequestMailFacts } from '../../infra/mail/templates/requests';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { MAIL_SELECT, toMailFacts } from './mappers';

/** Request emails after commit (D-9). Loading or sending problems are logged; nothing here ever throws. */
@Injectable()
export class RequestMailer {
  private readonly logger = new Logger('RequestMailer');

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  created(id: string): Promise<void> {
    return this.send(id, (f) => this.notifications.newRequest(f));
  }
  accepted(id: string): Promise<void> {
    return this.send(id, (f) => this.notifications.requestAccepted(f));
  }
  declined(id: string): Promise<void> {
    return this.send(id, (f) => this.notifications.requestDeclined(f));
  }
  cancelledByCustomer(id: string): Promise<void> {
    return this.send(id, (f) => this.notifications.requestCancelledByCustomer(f));
  }
  expired(id: string): Promise<void> {
    return this.send(id, (f) => this.notifications.requestExpired(f));
  }
  completed(id: string): Promise<void> {
    return this.send(id, (f) => this.notifications.requestCompleted(f));
  }

  private async send(id: string, deliver: (f: RequestMailFacts) => Promise<void>): Promise<void> {
    try {
      const row = await this.prisma.serviceRequest.findUniqueOrThrow({ where: { id }, select: MAIL_SELECT });
      await deliver(toMailFacts(row));
    } catch (e) {
      this.logger.error(`request mail for ${id} failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
}
