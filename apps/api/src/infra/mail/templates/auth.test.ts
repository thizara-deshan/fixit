import { describe, expect, it } from 'vitest';
import { confirmEmailMail, passwordResetMail } from './auth';

const input = {
  to: 'ama@x.test',
  fullName: 'Ama <b>Perera</b>',
  link: 'http://localhost:5173/auth/confirm?token=abc',
};

describe('auth mail templates', () => {
  it('confirmation: SPEC §8.6 subject, link in text and html', () => {
    const m = confirmEmailMail(input);
    expect(m.subject).toBe('Confirm your email for Fixit');
    expect(m.to).toBe('ama@x.test');
    expect(m.text).toContain(input.link);
    expect(m.html).toContain('href="http://localhost:5173/auth/confirm?token=abc"');
    expect(m.text.startsWith('Hi Ama,')).toBe(true);
  });
  it('reset: SPEC §8.6 subject', () => {
    const m = passwordResetMail({ ...input, link: 'http://localhost:5173/reset-password?token=xyz' });
    expect(m.subject).toBe('Reset your Fixit password');
    expect(m.text).toContain('/reset-password?token=xyz');
  });
  it('escapes HTML in names', () => {
    expect(confirmEmailMail({ ...input, fullName: '<script> x' }).html).toContain('Hi &lt;script&gt;,');
  });
});
