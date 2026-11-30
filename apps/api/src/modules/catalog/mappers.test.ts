import { ProviderCard } from '@fixit/contracts';
import { describe, expect, it } from 'vitest';
import { toCategory, toProviderCard, type CardRow } from './mappers';

const cardRow = (over: Partial<CardRow> = {}): CardRow => ({
  id: 'p01',
  businessName: 'Bell & Sons Plumbing',
  photoKey: null,
  yearsExperience: 12,
  bio: 'Family plumbers.',
  verificationStatus: 'verified',
  paused: false,
  ratingAvg: 4.9,
  reviewCount: 212,
  startingPrice: 2500,
  startingUnit: 'per_hour',
  category: { id: 'plumbing', name: 'Plumbing', icon: 'wrench' },
  baseTown: { id: 'colombo', name: 'Colombo' },
  ...over,
});

describe('toCategory', () => {
  it('maps the Prisma icon to the contract icon', () => {
    expect(toCategory({ id: 'cleaning', name: 'Cleaning', blurb: 'b', icon: 'spray_can', order: 3 })).toEqual(
      {
        id: 'cleaning',
        name: 'Cleaning',
        blurb: 'b',
        icon: 'spray-can',
        order: 3,
      },
    );
  });
});

describe('toProviderCard', () => {
  it('maps a listed row to a valid ProviderCard', () => {
    const card = toProviderCard(cardRow());
    expect(card).toEqual({
      id: 'p01',
      businessName: 'Bell & Sons Plumbing',
      photoUrl: null,
      category: { id: 'plumbing', name: 'Plumbing', icon: 'wrench' },
      baseTown: { id: 'colombo', name: 'Colombo' },
      yearsExperience: 12,
      bio: 'Family plumbers.',
      verified: true,
      paused: false,
      rating: 4.9,
      reviewCount: 212,
      startingPrice: { amount: 2500, unit: 'per_hour' },
    });
    expect(ProviderCard.safeParse(card).success).toBe(true);
  });
  it('rating is null with 0 reviews even if ratingAvg is stale (BR-27)', () => {
    expect(toProviderCard(cardRow({ ratingAvg: 5, reviewCount: 0 }))?.rating).toBeNull();
  });
  it('not verified unless verificationStatus is verified', () => {
    expect(toProviderCard(cardRow({ verificationStatus: 'pending_review' }))?.verified).toBe(false);
  });
  it('photoUrl points at the public photo route when a photo is set', () => {
    expect(toProviderCard(cardRow({ photoKey: 'abc.jpg' }))?.photoUrl).toBe('/api/files/photos/abc.jpg');
  });
  it('null years and bio become 0 and empty', () => {
    expect(toProviderCard(cardRow({ yearsExperience: null, bio: null }))).toMatchObject({
      yearsExperience: 0,
      bio: '',
    });
  });
  it('returns null when a card field is missing', () => {
    expect(toProviderCard(cardRow({ startingPrice: null }))).toBeNull();
    expect(toProviderCard(cardRow({ startingUnit: null }))).toBeNull();
    expect(toProviderCard(cardRow({ businessName: null }))).toBeNull();
    expect(toProviderCard(cardRow({ category: null }))).toBeNull();
    expect(toProviderCard(cardRow({ baseTown: null }))).toBeNull();
  });
});
