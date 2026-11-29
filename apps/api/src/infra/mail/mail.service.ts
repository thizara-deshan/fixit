export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  html?: string;
}

/** Sent after commit by NotificationsService; failures are logged there, never fail a request (ARCH §7.8, D8). */
export abstract class MailService {
  abstract send(m: MailMessage): Promise<void>;
}
