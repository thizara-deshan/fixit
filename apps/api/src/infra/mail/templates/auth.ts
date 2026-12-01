import type { MailMessage } from '../mail.service';

export const escapeHtml = (s: string): string =>
  s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
export const firstName = (fullName: string): string => fullName.trim().split(/\s+/)[0] ?? '';

interface AuthMailInput {
  to: string;
  fullName: string;
  link: string;
}

/** SPEC §8.6 "Email confirmation". */
export function confirmEmailMail({ to, fullName, link }: AuthMailInput): MailMessage {
  const name = firstName(fullName);
  return {
    to,
    subject: 'Confirm your email for Fixit',
    text: [
      `Hi ${name},`,
      '',
      'Confirm your email to finish setting up your Fixit account:',
      link,
      '',
      "This link works for 24 hours. If you didn't create a Fixit account, you can ignore this email.",
    ].join('\n'),
    html: [
      `<p>Hi ${escapeHtml(name)},</p>`,
      '<p>Confirm your email to finish setting up your Fixit account:</p>',
      `<p><a href="${escapeHtml(link)}">Confirm your email</a></p>`,
      "<p>This link works for 24 hours. If you didn't create a Fixit account, you can ignore this email.</p>",
    ].join('\n'),
  };
}

/** SPEC §8.6 "Password reset". */
export function passwordResetMail({ to, fullName, link }: AuthMailInput): MailMessage {
  const name = firstName(fullName);
  return {
    to,
    subject: 'Reset your Fixit password',
    text: [
      `Hi ${name},`,
      '',
      'We got a request to reset your Fixit password. Choose a new one here:',
      link,
      '',
      "This link works for 1 hour. If you didn't ask for this, you can ignore this email. Your password won't change.",
    ].join('\n'),
    html: [
      `<p>Hi ${escapeHtml(name)},</p>`,
      '<p>We got a request to reset your Fixit password. Choose a new one here:</p>',
      `<p><a href="${escapeHtml(link)}">Reset your password</a></p>`,
      "<p>This link works for 1 hour. If you didn't ask for this, you can ignore this email. Your password won't change.</p>",
    ].join('\n'),
  };
}
