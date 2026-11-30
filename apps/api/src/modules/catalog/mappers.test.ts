import { ProviderCard, ProviderPublicProfile, PublicReview } from '@fixit/contracts';
import { describe, expect, it } from 'vitest';
import {
  toCategory,
  toProviderCard,
  toPublicProfile,
  toPublicReview,
  type CardRow,
  type ProfileRow,
  type ReviewRow,
} from './mappers';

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

const profileRow = (over: Partial<ProfileRow> = {}): ProfileRow => ({
  ...cardRow(),
  user: { fullName: 'Marcus Bell' },
  services: [
    { id: 'p01-s1', name: 'Leak repair', price: 2500, unit: 'per_hour' },
    { id: 'p01-s2', name: 'Water heater install', price: 30000, unit: 'fixed' },
  ],
  areas: [
    { isBase: false, town: { id: 'nugegoda', name: 'Nugegoda' } },
    { isBase: true, town: { id: 'colombo', name: 'Colombo' } },
    { isBase: false, town: { id: 'dehiwala-mount-lavinia', name: 'Dehiwala-Mount Lavinia' } },
  ],
  ...over,
});

describe('toPublicProfile', () => {
  it('adds owner, services, ordered areas and the rating summary', () => {
    const p = toPublicProfile(profileRow());
    expect(p).toMatchObject({
      ownerName: 'Marcus Bell',
      services: [
        { id: 'p01-s1', name: 'Leak repair', price: 2500, unit: 'per_hour' },
        { id: 'p01-s2', name: 'Water heater install', price: 30000, unit: 'fixed' },
      ],
      areas: [
        { id: 'colombo', name: 'Colombo', isBase: true },
        { id: 'dehiwala-mount-lavinia', name: 'Dehiwala-Mount Lavinia', isBase: false },
        { id: 'nugegoda', name: 'Nugegoda', isBase: false },
      ],
      ratingSummary: { rating: 4.9, reviewCount: 212 },
    });
    expect(ProviderPublicProfile.safeParse(p).success).toBe(true);
  });
  it('summary says New (null) with no reviews', () => {
    expect(toPublicProfile(profileRow({ reviewCount: 0, ratingAvg: null }))?.ratingSummary).toEqual({
      rating: null,
      reviewCount: 0,
    });
  });
  it('null when the card is incomplete', () => {
    expect(toPublicProfile(profileRow({ startingPrice: null }))).toBeNull();
  });
});

const reviewRow = (over: Partial<ReviewRow> = {}): ReviewRow => ({
  id: 'v1',
  rating: 5,
  text: 'Fixed the leak in an hour.',
  createdAt: new Date('2026-09-12T05:00:00.000Z'),
  replyText: null,
  replyCreatedAt: null,
  replyUpdatedAt: null,
  author: { fullName: 'Sarah Kumari Perera' },
  ...over,
});

describe('toPublicReview', () => {
  it('shows "First L." and no reply', () => {
    const r = toPublicReview(reviewRow());
    expect(r).toEqual({
      id: 'v1',
      authorDisplayName: 'Sarah P.',
      rating: 5,
      text: 'Fixed the leak in an hour.',
      createdAt: '2026-09-12T05:00:00.000Z',
      reply: null,
    });
    expect(PublicReview.safeParse(r).success).toBe(true);
  });
  it('maps a reply; updatedAt falls back to createdAt', () => {
    const at = new Date('2026-09-13T05:00:00.000Z');
    expect(toPublicReview(reviewRow({ replyText: 'Thanks!', replyCreatedAt: at })).reply).toEqual({
      text: 'Thanks!',
      createdAt: at.toISOString(),
      updatedAt: at.toISOString(),
    });
  });
});
