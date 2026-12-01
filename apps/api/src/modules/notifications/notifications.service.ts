import { Inject, Injectable, Logger } from '@nestjs/common';
import type { ReverificationReason } from '@fixit/contracts';
import { ENV } from '../../config/config.module';
import type { Env } from '../../config/env.schema';
import { MailService, type MailMessage } from '../../infra/mail/mail.service';
import { confirmEmailMail, passwordResetMail } from '../../infra/mail/templates/auth';
import { badgeRemovedMail } from '../../infra/mail/templates/provider';
import {
  acceptedMail,
  cancelledByCustomerMail,
  completedMail,
  declinedMail,
  expiredMail,
  newRequestMail,
  type RequestMailFacts,
} from '../../infra/mail/templates/requests';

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

  /** A23 / BR-21: the Verified badge was removed for re-verification. */
  async badgeRemoved(user: MailRecipient, reason: ReverificationReason): Promise<void> {
    const link = new URL('/dashboard/verification', this.env.APP_ORIGIN).toString();
    await this.safeSend(
      'badge_removed',
      badgeRemovedMail({ to: user.email, fullName: user.fullName, reason, link }),
    );
  }

  /** A11: the provider gets the new request (S22 link). */
  async newRequest(f: RequestMailFacts): Promise<void> {
    await this.safeSend('request_new', newRequestMail(f, this.page(`/dashboard/requests/${f.ref}`)));
  }

  /** A13: the customer, with the provider's mobile and agreed price. */
  async requestAccepted(f: RequestMailFacts): Promise<void> {
    await this.safeSend('request_accepted', acceptedMail(f, this.page(`/requests/${f.ref}`)));
  }

  /** A14: the customer, with the reason when given. */
  async requestDeclined(f: RequestMailFacts): Promise<void> {
    await this.safeSend('request_declined', declinedMail(f, this.page(`/requests/${f.ref}`)));
  }

  /** A12: the provider. */
  async requestCancelledByCustomer(f: RequestMailFacts): Promise<void> {
    await this.safeSend(
      'request_cancelled',
      cancelledByCustomerMail(f, this.page(`/dashboard/requests/${f.ref}`)),
    );
  }

  /** A17: both parties. */
  async requestExpired(f: RequestMailFacts): Promise<void> {
    await this.safeSend('request_expired', expiredMail(f, 'customer', this.page(`/requests/${f.ref}`)));
    await this.safeSend(
      'request_expired',
      expiredMail(f, 'provider', this.page(`/dashboard/requests/${f.ref}`)),
    );
  }

  /** A16: the customer, with `{APP_ORIGIN}/requests/{ref}/review`. */
  async requestCompleted(f: RequestMailFacts): Promise<void> {
    await this.safeSend('request_completed', completedMail(f, this.page(`/requests/${f.ref}/review`)));
  }

  private page(path: string): string {
    return new URL(path, this.env.APP_ORIGIN).toString();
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
