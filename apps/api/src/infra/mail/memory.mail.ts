import { MailService, type MailMessage } from './mail.service';

/** Tests: an inspectable outbox. */
export class MemoryMailService extends MailService {
  readonly outbox: MailMessage[] = [];
  send(m: MailMessage): Promise<void> {
    this.outbox.push(m);
    return Promise.resolve();
  }
  last(): MailMessage | undefined {
    return this.outbox.at(-1);
  }
  clear(): void {
    this.outbox.length = 0;
  }
}
