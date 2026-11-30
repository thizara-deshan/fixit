import { Me } from '@fixit/contracts';
import { describe, expect, it } from 'vitest';
import { toMe, type MeRow } from './mappers';

const base: MeRow = {
  id: 'u-olivia',
  fullName: 'Olivia Martinez',
  email: 'olivia@fixit.test',
  emailConfirmedAt: new Date('2026-01-01T00:00:00Z'),
  mobile: '+94771234567',
  passwordHash: 'hash',
  googleSub: null,
  isAdmin: false,
  provider: null,
};
const counts = { openRequestCount: 2, pendingRequestCount: 3, rejectionReason: 'Blurry NIC photo.' };

describe('toMe', () => {
  it('customer: roles, displayName, authMethods; valid Me', () => {
    const me = toMe(base, counts);
    expect(Me.parse(me)).toEqual(me);
    expect(me).toMatchObject({
      roles: ['customer'],
      displayName: 'Olivia M.',
      authMethods: ['password'],
      emailConfirmed: true,
      openRequestCount: 2,
      provider: null,
    });
  });
  it('Google-only and linked accounts', () => {
    expect(toMe({ ...base, passwordHash: null, googleSub: 'g' }, counts).authMethods).toEqual(['google']);
    expect(toMe({ ...base, googleSub: 'g' }, counts).authMethods).toEqual(['password', 'google']);
  });
  it('published provider; rejectionReason only when rejected', () => {
    const provider = {
      id: 'p01',
      businessName: 'Bell & Sons',
      onboardingStep: 5,
      onboardingComplete: true,
      verificationStatus: 'verified' as const,
      reverificationReason: null,
      paused: false,
    };
    const me = toMe({ ...base, provider }, counts);
    expect(me.roles).toEqual(['customer', 'provider']);
    expect(me.provider).toMatchObject({ pendingRequestCount: 3, rejectionReason: null });
    const rejected = toMe({ ...base, provider: { ...provider, verificationStatus: 'rejected' } }, counts);
    expect(rejected.provider?.rejectionReason).toBe('Blurry NIC photo.');
  });
  it('draft provider stays customer-only; admin is admin-only', () => {
    const draft = {
      id: 'p11',
      businessName: null,
      onboardingStep: 3,
      onboardingComplete: false,
      verificationStatus: 'not_submitted' as const,
      reverificationReason: null,
      paused: false,
    };
    expect(toMe({ ...base, provider: draft }, counts).roles).toEqual(['customer']);
    expect(toMe({ ...base, isAdmin: true }, counts).roles).toEqual(['admin']);
  });
});
