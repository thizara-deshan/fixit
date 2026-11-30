import { Inject, Injectable, Logger } from '@nestjs/common';
import { ENV } from '../../config/config.module';
import type { Env } from '../../config/env.schema';
import { MailService, type MailMessage } from '../../infra/mail/mail.service';
import { confirmEmailMail, passwordResetMail } from '../../infra/mail/templates/auth';

export interface MailRecipient {
  email: string;
  fullName: string;
}

/** ARCH §7.8: one method per SPEC §8.6 event. Called after commit; never throws (D8). */
@Injectable()
export class NotificationsService {
  private readonly logger = new Logger('Notifications');

  constructor(
    private readonly mail: MailService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  async confirmEmail(user: MailRecipient, rawToken: string): Promise<void> {
    const link = this.link('/auth/confirm', rawToken);
    await this.safeSend('confirm_email', confirmEmailMail({ to: user.email, fullName: user.fullName, link }));
  }

  async passwordReset(user: MailRecipient, rawToken: string): Promise<void> {
    const link = this.link('/reset-password', rawToken);
    await this.safeSend(
      'password_reset',
      passwordResetMail({ to: user.email, fullName: user.fullName, link }),
    );
  }

  private link(path: string, rawToken: string): string {
    const url = new URL(path, this.env.APP_ORIGIN);
    url.searchParams.set('token', rawToken);
    return url.toString();
  }

  private async safeSend(event: string, message: MailMessage): Promise<void> {
    try {
      await this.mail.send(message);
    } catch (e) {
      // No address or token in logs (D-8).
      this.logger.error(`${event} email failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
}
