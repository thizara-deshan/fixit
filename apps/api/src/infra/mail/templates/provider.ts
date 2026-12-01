import type { ReverificationReason } from '@fixit/contracts';
import type { MailMessage } from '../mail.service';
import { escapeHtml, firstName } from './auth';

const CHANGED: Record<ReverificationReason, string> = {
  business_name: 'business name',
  category: 'category',
};

/** SPEC §8.6 "Badge removed (re-verification)" (A23, BR-21). */
export function badgeRemovedMail(m: {
  to: string;
  fullName: string;
  reason: ReverificationReason;
  link: string;
}): MailMessage {
  const name = firstName(m.fullName);
  const lines = [
    `You changed your ${CHANGED[m.reason]}, so we've removed your Verified badge while we check your documents again.`,
    "You don't need to upload anything. We'll email you when we're done.",
  ];
  return {
    to: m.to,
    subject: "We're checking your documents again",
    text: [`Hi ${name},`, '', ...lines, '', 'See your verification status:', m.link].join('\n'),
    html: [
      `<p>Hi ${escapeHtml(name)},</p>`,
      ...lines.map((l) => `<p>${escapeHtml(l)}</p>`),
      `<p><a href="${escapeHtml(m.link)}">See your verification status</a></p>`,
    ].join('\n'),
  };
}
