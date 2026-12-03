import { CustomerRequestView, ProviderRequestView } from '@fixit/contracts';
import { describe, expect, it } from 'vitest';
import {
  isListedRow,
  toCustomerViewOf,
  toDateColumn,
  toProviderViewOf,
  toRequestRecord,
  type RequestRow,
} from './mappers';

const NOW = new Date('2026-11-22T04:30:00.000Z');
const row = (o: Partial<RequestRow> = {}): RequestRow => ({
  id: 'r1',
  ref: 'FX-2061',
  customerId: 'u-olivia',
  providerId: 'p01',
  serviceId: 's1',
  serviceName: 'Leak repair',
  servicePrice: 2500,
  serviceUnit: 'per_hour',
  preferredDate: new Date('2026-11-25T00:00:00.000Z'),
  slot: 'morning',
  townId: 'colombo',
  addressLine1: '42 Private Lane',
  addressLine2: null,
  description: 'Kitchen tap is leaking under the sink.',
  customerMobile: '+94770000001',
  agreedPrice: null,
  status: 'pending',
  reason: null,
  closedBy: null,
  expiresAt: new Date('2026-11-24T18:30:00.000Z'),
  completedAt: null,
  createdAt: new Date('2026-11-22T03:30:00.000Z'),
  updatedAt: new Date('2026-11-22T03:30:00.000Z'),
  events: [
    {
      status: 'pending',
      at: new Date('2026-11-22T03:30:00.000Z'),
      actor: 'customer',
      actorUserId: 'u-olivia',
      reason: null,
    },
  ],
  town: { id: 'colombo', name: 'Colombo' },
  customer: { fullName: 'Olivia Martinez' },
  provider: {
    id: 'p01',
    userId: 'u-marcus',
    businessName: 'Bell & Sons Plumbing',
    photoKey: 'abc.png',
    verificationStatus: 'verified',
    ratingAvg: 4.8,
    reviewCount: 12,
    onboardingComplete: true,
    publishedAt: new Date('2026-01-01T00:00:00.000Z'),
    categoryId: 'plumbing',
    baseTownId: 'colombo',
    startingPrice: 2500,
    startingUnit: 'per_hour',
    category: { id: 'plumbing', icon: 'spray_can' },
    user: { mobile: '+94770000002', status: 'active' },
  },
  review: null,
  ...o,
});

describe('requests mappers', () => {
  it('toRequestRecord: ISO strings, Colombo day, events in order', () => {
    const r = toRequestRecord(row());
    expect(r.preferredDate).toBe('2026-11-25');
    expect(r.providerUserId).toBe('u-marcus');
    expect(r.service).toEqual({ name: 'Leak repair', price: 2500, unit: 'per_hour' });
    expect(r.events).toEqual([
      {
        status: 'pending',
        at: '2026-11-22T03:30:00.000Z',
        actor: 'customer',
        actorUserId: 'u-olivia',
        reason: null,
      },
    ]);
    expect(toDateColumn('2026-11-25').toISOString()).toBe('2026-11-25T00:00:00.000Z');
  });
  it('customer view: icon mapped, photo url, provider mobile hidden while pending', () => {
    const v = CustomerRequestView.parse(toCustomerViewOf(row(), NOW));
    expect(v.provider).toMatchObject({
      categoryIcon: 'spray-can',
      photoUrl: '/api/files/photos/abc.png',
      listed: true,
      mobile: null,
    });
    expect(
      CustomerRequestView.parse(toCustomerViewOf(row({ status: 'accepted' }), NOW)).provider.mobile,
    ).toBe('+94770000002');
  });
  it('provider view: contact hidden while pending, revealed when accepted', () => {
    expect(ProviderRequestView.parse(toProviderViewOf(row(), NOW)).customer).toEqual({
      revealed: false,
      displayName: 'Olivia M.',
    });
    expect(
      ProviderRequestView.parse(toProviderViewOf(row({ status: 'accepted' }), NOW)).customer,
    ).toMatchObject({
      revealed: true,
      fullName: 'Olivia Martinez',
      mobile: '+94770000001',
    });
  });
  it('provider view: only a visible review is shown, but any review counts as reviewed', () => {
    const review = {
      id: 'v1',
      rating: 5,
      text: 'Great work, fixed quickly.',
      createdAt: NOW,
      visibility: 'hidden' as const,
      author: { fullName: 'Olivia Martinez' },
    };
    const v = toProviderViewOf(row({ status: 'completed', completedAt: NOW, review }), NOW);
    expect(v.review).toBeNull();
    expect(v.reviewDeadline).toBeNull();
  });
  it('isListedRow: suspended owner or unpublished → false', () => {
    const p = row().provider;
    expect(isListedRow(p)).toBe(true);
    expect(isListedRow({ ...p, user: { ...p.user, status: 'suspended' } })).toBe(false);
    expect(isListedRow({ ...p, publishedAt: null })).toBe(false);
  });
});
