import { colomboStartOfDay, displayNameOf, formatInColombo, type TimeSlot } from '@fixit/contracts';
import type { MailMessage } from '../mail.service';
import { escapeHtml, firstName } from './auth';

/** What every request email may use. Loaded after commit by RequestMailer (D-9). */
export interface RequestMailFacts {
  ref: string;
  serviceName: string;
  preferredDate: string; // IsoDate (Colombo day)
  slot: TimeSlot;
  townName: string;
  expiresAt: Date;
  agreedPrice: number | null;
  reason: string | null;
  customer: { email: string; fullName: string };
  provider: { businessName: string; email: string; ownerName: string; mobile: string | null };
}

const SLOT: Record<TimeSlot, string> = { morning: 'Morning', afternoon: 'Afternoon', evening: 'Evening' };

/** `Sat, 21 Nov` (SPEC §8.6 subject). */
export const mailDay = (isoDate: string): string => formatInColombo(colomboStartOfDay(isoDate), 'EEE, d MMM');
/** `Sat, 21 Nov, 3:42 PM` (Colombo). */
export const mailDateTime = (instant: Date): string => formatInColombo(instant, 'EEE, d MMM, h:mm a');
/** `+94771234567` → `+94 77 123 4567` (PRODUCT A-11). */
export function mailPhone(e164: string): string {
  const d = e164.slice(3);
  return `+94 ${d.slice(0, 2)} ${d.slice(2, 5)} ${d.slice(5)}`;
}
/** `LKR 6,500`. */
export const mailLkr = (amount: number): string => `LKR ${amount.toLocaleString('en-US')}`;

interface MailLink {
  label: string;
  url: string;
}
function compose(to: string, subject: string, name: string, lines: string[], link: MailLink): MailMessage {
  return {
    to,
    subject,
    text: [`Hi ${name},`, '', ...lines, '', `${link.label}:`, link.url].join('\n'),
    html: [
      `<p>Hi ${escapeHtml(name)},</p>`,
      ...lines.map((l) => `<p>${escapeHtml(l)}</p>`),
      `<p><a href="${escapeHtml(link.url)}">${escapeHtml(link.label)}</a></p>`,
    ].join('\n'),
  };
}
const when = (f: RequestMailFacts): string => `${mailDay(f.preferredDate)} (${SLOT[f.slot]})`;

/** Provider: new request. Pending → the customer is "Olivia M." only (§6.3). */
export function newRequestMail(f: RequestMailFacts, url: string): MailMessage {
  return compose(
    f.provider.email,
    `New request ${f.ref}: ${f.serviceName} on ${mailDay(f.preferredDate)}`,
    firstName(f.provider.ownerName),
    [
      `${displayNameOf(f.customer.fullName)} asked for ${f.serviceName} on ${when(f)} in ${f.townName}.`,
      `Reply by ${mailDateTime(f.expiresAt)}, or the request expires.`,
    ],
    { label: 'Open the request', url },
  );
}

/** Customer: accepted, with the provider's mobile and the agreed price when set (PRODUCT §8). */
export function acceptedMail(f: RequestMailFacts, url: string): MailMessage {
  const lines = [`${f.provider.businessName} accepted your request for ${f.serviceName} on ${when(f)}.`];
  if (f.provider.mobile !== null) lines.push(`Their mobile number: ${mailPhone(f.provider.mobile)}`);
  if (f.agreedPrice !== null) lines.push(`Agreed price: ${mailLkr(f.agreedPrice)}`);
  lines.push('Contact them directly to arrange the details.');
  return compose(
    f.customer.email,
    `${f.provider.businessName} accepted your request ${f.ref}`,
    firstName(f.customer.fullName),
    lines,
    { label: 'See your request', url },
  );
}

/** Customer: declined, with the reason when given. */
export function declinedMail(f: RequestMailFacts, url: string): MailMessage {
  const lines = [`${f.provider.businessName} declined your request for ${f.serviceName} on ${when(f)}.`];
  if (f.reason !== null) lines.push(`Their reason: ${f.reason}`);
  lines.push('You can send a request to another provider.');
  return compose(
    f.customer.email,
    `${f.provider.businessName} declined your request ${f.ref}`,
    firstName(f.customer.fullName),
    lines,
    { label: 'See your request', url },
  );
}

/** Provider: the customer cancelled (name as "Olivia M.", reason when given). */
export function cancelledByCustomerMail(f: RequestMailFacts, url: string): MailMessage {
  const who = displayNameOf(f.customer.fullName);
  const lines = [`${who} cancelled their request for ${f.serviceName} on ${when(f)}.`];
  if (f.reason !== null) lines.push(`Their reason: ${f.reason}`);
  return compose(
    f.provider.email,
    `${who} cancelled request ${f.ref}`,
    firstName(f.provider.ownerName),
    lines,
    {
      label: 'See the request',
      url,
    },
  );
}

/** Both parties: expired (A17). */
export function expiredMail(f: RequestMailFacts, to: 'customer' | 'provider', url: string): MailMessage {
  const subject = `Request ${f.ref} expired`;
  if (to === 'customer')
    return compose(
      f.customer.email,
      subject,
      firstName(f.customer.fullName),
      [
        `${f.provider.businessName} didn't reply in time, so your request for ${f.serviceName} on ${when(f)} expired.`,
        'You can send a request to another provider.',
      ],
      { label: 'See your request', url },
    );
  return compose(
    f.provider.email,
    subject,
    firstName(f.provider.ownerName),
    [
      `The request from ${displayNameOf(f.customer.fullName)} for ${f.serviceName} on ${when(f)} expired because it wasn't answered in time.`,
    ],
    { label: 'See the request', url },
  );
}

/** Customer: completed, with the review link (A16). */
export function completedMail(f: RequestMailFacts, reviewUrl: string): MailMessage {
  return compose(
    f.customer.email,
    `How did ${f.provider.businessName} do? Leave a review`,
    firstName(f.customer.fullName),
    [
      `${f.provider.businessName} marked your ${f.serviceName} job as completed.`,
      'Tell other customers how it went. You can leave a review for 30 days.',
    ],
    { label: 'Leave a review', url: reviewUrl },
  );
}
