import type { NormalizedDiscover } from '@fixit/contracts';
import { describe, expect, it } from 'vitest';
import { baseWhere, categoryWhere, discoverOrder, escapeLike, TOP_RATED } from './search.repo';

const n = (over: Partial<NormalizedDiscover> = {}): NormalizedDiscover => ({
  text: null,
  cats: null,
  matchedCategoryId: null,
  loc: null,
  minRating: null,
  verifiedOnly: false,
  maxPrice: null,
  sort: 'rating',
  page: 1,
  ...over,
});

describe('escapeLike (BR-03)', () => {
  it('escapes backslash, percent and underscore', () => {
    expect(escapeLike('50%_\\')).toBe('50\\%\\_\\\\');
    expect(escapeLike('leak repair')).toBe('leak repair');
  });
});

describe('baseWhere', () => {
  it('no filters → listed only, no parameters', () => {
    const sql = baseWhere(n());
    expect(sql.values).toEqual([]);
    expect(sql.text).toContain('"onboardingComplete"');
    expect(sql.text).not.toContain('ILIKE');
  });
  it('free text is a bound, escaped ILIKE pattern', () => {
    const sql = baseWhere(n({ text: '50%_\\' }));
    expect(sql.values).toEqual(['%50\\%\\_\\\\%']);
    expect(sql.text).toContain(`ILIKE $1 ESCAPE '\\'`);
  });
  it('every filter adds one bound value, in order', () => {
    const sql = baseWhere(
      n({ text: 'leak', loc: 'colombo', minRating: 4.5, verifiedOnly: true, maxPrice: 2000 }),
    );
    expect(sql.values).toEqual(['%leak%', 'colombo', 4.5, 2000]);
    expect(sql.text).toContain('"ServiceArea"');
    expect(sql.text).toContain(`p."reviewCount" > 0 AND p."ratingAvg" >=`);
    expect(sql.text).toContain(`p."verificationStatus" = 'verified'`);
    expect(sql.text).toContain(`p."startingPrice" <=`);
  });
  it('never contains the category filter (counts, BR-05)', () => {
    // LISTED_SQL itself mentions "categoryId" (IS NOT NULL), so compare against the same call without cats.
    const withCats = baseWhere(n({ cats: ['plumbing'] }));
    expect(withCats.text).toBe(baseWhere(n()).text);
    expect(withCats.values).toEqual([]);
  });
});

describe('categoryWhere', () => {
  it('null → TRUE; ids → IN list', () => {
    expect(categoryWhere(null).text).toBe('TRUE');
    const sql = categoryWhere(['plumbing', 'cleaning']);
    expect(sql.values).toEqual(['plumbing', 'cleaning']);
    expect(sql.text).toContain('IN ($1,$2)');
  });
});

describe('discoverOrder (BR-06)', () => {
  it('rating and town-without-loc are Top rated', () => {
    expect(discoverOrder('rating', null).text).toBe(TOP_RATED.text);
    expect(discoverOrder('rating', 'colombo').text).toBe(TOP_RATED.text);
    expect(discoverOrder('town', null).text).toBe(TOP_RATED.text);
  });
  it('reviews = review count first, then Top rated', () => {
    const sql = discoverOrder('reviews', 'colombo');
    expect(sql.text.startsWith('p."reviewCount" DESC, ')).toBe(true);
    expect(sql.values).toEqual([]);
  });
  it('town with loc puts the base town first', () => {
    const sql = discoverOrder('town', 'colombo');
    expect(sql.text).toContain('CASE WHEN p."baseTownId" = $1 THEN 0 ELSE 1 END');
    expect(sql.values).toEqual(['colombo']);
  });
  it('ties use ICU names and C ids (decision 009 §4)', () => {
    expect(TOP_RATED.text).toContain('COLLATE "und-x-icu"');
    expect(TOP_RATED.text).toContain('p.id COLLATE "C"');
  });
});
