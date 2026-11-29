import { createTransport, type Transporter } from 'nodemailer';
import type { Env } from '../../config/env.schema';
import { MailService, type MailMessage } from './mail.service';

export class SmtpMailService extends MailService {
  private readonly transport: Transporter;
  constructor(private readonly env: Env) {
    super();
    this.transport = createTransport(env.SMTP_URL);
  }
  async send(m: MailMessage): Promise<void> {
    await this.transport.sendMail({
      from: this.env.MAIL_FROM,
      to: m.to,
      subject: m.subject,
      text: m.text,
      ...(m.html === undefined ? {} : { html: m.html }),
    });
  }
}
