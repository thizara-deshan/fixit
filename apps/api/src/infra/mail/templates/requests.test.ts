import { describe, expect, it } from 'vitest';
import {
  acceptedMail,
  cancelledByCustomerMail,
  completedMail,
  declinedMail,
  expiredMail,
  mailDateTime,
  mailDay,
  mailLkr,
  mailPhone,
  newRequestMail,
  type RequestMailFacts,
} from './requests';

const facts = (o: Partial<RequestMailFacts> = {}): RequestMailFacts => ({
  ref: 'FX-2061',
  serviceName: 'Leak repair',
  preferredDate: '2026-11-21',
  slot: 'morning',
  townName: 'Colombo',
  expiresAt: new Date('2026-11-20T10:12:00.000Z'), // 15:42 Colombo
  agreedPrice: null,
  reason: null,
  customer: { email: 'olivia@fixit.test', fullName: 'Olivia Martinez' },
  provider: {
    businessName: 'Bell & Sons Plumbing',
    email: 'marcus@fixit.test',
    ownerName: 'Marcus Bell',
    mobile: '+94771234567',
  },
  ...o,
});

describe('request mail formatters', () => {
  it('formats day, date-time, phone and money', () => {
    expect(mailDay('2026-11-21')).toBe('Sat, 21 Nov');
    expect(mailDateTime(new Date('2026-11-20T10:12:00.000Z'))).toBe('Fri, 20 Nov, 3:42 PM');
    expect(mailPhone('+94771234567')).toBe('+94 77 123 4567');
    expect(mailLkr(6500)).toBe('LKR 6,500');
  });
});

describe('request mails (SPEC §8.6)', () => {
  it('new request → provider; customer named "Olivia M." only', () => {
    const m = newRequestMail(facts(), 'http://x/dashboard/requests/FX-2061');
    expect(m.to).toBe('marcus@fixit.test');
    expect(m.subject).toBe('New request FX-2061: Leak repair on Sat, 21 Nov');
    expect(m.text).toContain('Hi Marcus,');
    expect(m.text).toContain('Olivia M. asked for Leak repair on Sat, 21 Nov (Morning) in Colombo.');
    expect(m.text).toContain('Reply by Fri, 20 Nov, 3:42 PM');
    expect(m.text).not.toContain('Martinez');
    expect(m.text).not.toContain('olivia@fixit.test');
    expect(m.text).toContain('http://x/dashboard/requests/FX-2061');
  });
  it('accepted → customer with phone and agreed price', () => {
    const m = acceptedMail(facts({ agreedPrice: 6500 }), 'http://x/requests/FX-2061');
    expect([m.to, m.subject]).toEqual([
      'olivia@fixit.test',
      'Bell & Sons Plumbing accepted your request FX-2061',
    ]);
    expect(m.text).toContain('Their mobile number: +94 77 123 4567');
    expect(m.text).toContain('Agreed price: LKR 6,500');
    expect(m.html).toContain('Bell &amp; Sons Plumbing');
    expect(acceptedMail(facts(), 'u').text).not.toContain('Agreed price');
  });
  it('declined → customer with the reason when given', () => {
    const m = declinedMail(facts({ reason: 'Fully booked that week.' }), 'u');
    expect(m.subject).toBe('Bell & Sons Plumbing declined your request FX-2061');
    expect(m.text).toContain('Their reason: Fully booked that week.');
    expect(declinedMail(facts(), 'u').text).not.toContain('Their reason');
  });
  it('cancelled by customer → provider', () => {
    const m = cancelledByCustomerMail(facts({ reason: 'Fixed it myself.' }), 'u');
    expect([m.to, m.subject]).toEqual(['marcus@fixit.test', 'Olivia M. cancelled request FX-2061']);
    expect(m.text).toContain('Their reason: Fixed it myself.');
  });
  it('expired → one mail per party', () => {
    expect(expiredMail(facts(), 'customer', 'u')).toMatchObject({
      to: 'olivia@fixit.test',
      subject: 'Request FX-2061 expired',
    });
    const p = expiredMail(facts(), 'provider', 'u');
    expect([p.to, p.subject]).toEqual(['marcus@fixit.test', 'Request FX-2061 expired']);
    expect(p.text).not.toContain('Martinez');
  });
  it('completed → customer with the review link', () => {
    const m = completedMail(facts(), 'http://x/requests/FX-2061/review');
    expect(m.subject).toBe('How did Bell & Sons Plumbing do? Leave a review');
    expect(m.text).toContain('http://x/requests/FX-2061/review');
  });
});
