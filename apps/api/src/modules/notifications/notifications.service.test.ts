import { describe, expect, it } from 'vitest';
import type { RequestMailFacts } from '../../infra/mail/templates/requests';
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
const facts: RequestMailFacts = {
  ref: 'FX-2061',
  serviceName: 'Leak repair',
  preferredDate: '2026-11-21',
  slot: 'morning',
  townName: 'Colombo',
  expiresAt: new Date('2026-11-20T10:12:00.000Z'),
  agreedPrice: 6500,
  reason: null,
  customer: { email: 'olivia@x.test', fullName: 'Olivia Martinez' },
  provider: {
    businessName: 'Bell & Sons Plumbing',
    email: 'marcus@x.test',
    ownerName: 'Marcus Bell',
    mobile: '+94771234567',
  },
};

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
  it('request mails go to the right party with APP_ORIGIN links (D-9)', async () => {
    const mail = new MemoryMailService();
    const n = new NotificationsService(mail, testEnv());
    await n.newRequest(facts);
    expect(mail.last()).toMatchObject({ to: 'marcus@x.test' });
    expect(mail.last()?.text).toContain('http://localhost:5173/dashboard/requests/FX-2061');
    await n.requestAccepted(facts);
    expect(mail.last()).toMatchObject({
      to: 'olivia@x.test',
      subject: 'Bell & Sons Plumbing accepted your request FX-2061',
    });
    expect(mail.last()?.text).toContain('http://localhost:5173/requests/FX-2061');
    await n.requestDeclined(facts);
    expect(mail.last()?.to).toBe('olivia@x.test');
    await n.requestCancelledByCustomer(facts);
    expect(mail.last()?.to).toBe('marcus@x.test');
    await n.requestCompleted(facts);
    expect(mail.last()?.text).toContain('http://localhost:5173/requests/FX-2061/review');
    mail.clear();
    await n.requestExpired(facts);
    expect(mail.outbox.map((m) => m.to)).toEqual(['olivia@x.test', 'marcus@x.test']);
  });
  it('request mails never throw when the transport fails (D8)', async () => {
    await expect(
      new NotificationsService(new FailingMail(), testEnv()).requestExpired(facts),
    ).resolves.toBeUndefined();
  });
});
