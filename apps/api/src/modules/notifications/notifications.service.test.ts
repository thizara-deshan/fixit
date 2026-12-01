import { describe, expect, it } from 'vitest';
import { testEnv } from '../../../test/env';
import { MailService } from '../../infra/mail/mail.service';
import { MemoryMailService } from '../../infra/mail/memory.mail';
import { NotificationsService } from './notifications.service';

class FailingMail extends MailService {
  send(): Promise<void> {
    return Promise.reject(new Error('smtp down'));
  }
}
const user = { email: 'ama@x.test', fullName: 'Ama Perera' };

describe('NotificationsService', () => {
  it('sends the confirmation link built from APP_ORIGIN', async () => {
    const mail = new MemoryMailService();
    await new NotificationsService(mail, testEnv()).confirmEmail(user, 'tok_123');
    expect(mail.last()?.subject).toBe('Confirm your email for Fixit');
    expect(mail.last()?.text).toContain('http://localhost:5173/auth/confirm?token=tok_123');
  });
  it('sends the reset link', async () => {
    const mail = new MemoryMailService();
    await new NotificationsService(mail, testEnv()).passwordReset(user, 'tok_456');
    expect(mail.last()?.text).toContain('http://localhost:5173/reset-password?token=tok_456');
  });
  it('sends the badge-removed email with the verification link', async () => {
    const mail = new MemoryMailService();
    await new NotificationsService(mail, testEnv()).badgeRemoved(user, 'category');
    expect(mail.last()?.subject).toBe("We're checking your documents again");
    expect(mail.last()?.text).toContain('http://localhost:5173/dashboard/verification');
  });
  it('never throws when the mail transport fails (D8)', async () => {
    await expect(
      new NotificationsService(new FailingMail(), testEnv()).confirmEmail(user, 't'),
    ).resolves.toBeUndefined();
  });
});
