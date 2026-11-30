import { buildWorld } from '@fixit/fixtures';
import { describe, expect, it } from 'vitest';
import { expectedFeatured, expectedSearch, listedProviders } from './catalog-oracle';

const world = buildWorld(new Date('2026-11-22T04:30:00.000Z')); // = TEST_NOW in test/app.ts

describe('catalog oracle', () => {
  it('lists complete, published providers of active owners only (BR-01)', () => {
    const ids = listedProviders(world).map((p) => p.id);
    expect(ids).toContain('p01');
    expect(ids).not.toContain('p11'); // Kasun's draft
    expect(ids).not.toContain('p14'); // owner suspended
    expect(ids).toContain('p13'); // paused providers stay listed
    expect(ids.length).toBeGreaterThan(10); // Discover needs 2 pages
  });
  it('q=plumb is the Plumbing category (BR-02)', () => {
    const r = expectedSearch(world, { q: 'plumb' });
    expect(r.matchedCategoryId).toBe('plumbing');
    expect(r.total).toBeGreaterThan(0);
  });
  it('featured has ≤ 4 verified providers with ≥ 1 review (BR-08)', () => {
    const ids = expectedFeatured(world);
    expect(ids.length).toBeGreaterThan(0);
    expect(ids.length).toBeLessThanOrEqual(4);
  });
  it('at least two listed providers have no reviews (collation tie test, T18)', () => {
    expect(listedProviders(world).filter((p) => p.reviewCount === 0).length).toBeGreaterThanOrEqual(2);
  });
});
