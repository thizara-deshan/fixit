import { displayNameOf, ErrorEnvelope, PublicReviewPage, reviewsTotalPages } from '@fixit/contracts';
import { buildWorld } from '@fixit/fixtures';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { seedWorld } from '../prisma/seed-world';
import { createTestApp, TEST_NOW, type TestHarness } from './app';

let h: TestHarness;
const world = buildWorld(TEST_NOW);
beforeAll(async () => {
  h = await createTestApp();
  await seedWorld(h.prisma, TEST_NOW);
}, 120_000);
afterAll(async () => {
  await h.close();
});

const visibleOf = (providerId: string) =>
  world.reviews
    .filter((v) => v.providerId === providerId && v.visibility === 'visible')
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));
const fullName = new Map(world.users.map((u) => [u.id, u.fullName]));

async function reviews(id: string, page?: number): Promise<{ body: PublicReviewPage; text: string }> {
  const req = request(h.server).get(`/api/providers/${id}/reviews`);
  const res = await (page === undefined ? req : req.query({ page: String(page) })).expect(200);
  return { body: PublicReviewPage.parse(res.body), text: res.text };
}

describe('GET /providers/:id/reviews (decision 003, AC6)', () => {
  it('page 1 = the 5 newest visible reviews, page 2 = the next 10', async () => {
    const exp = visibleOf('p01');
    expect(exp.length).toBeGreaterThan(15);
    const p1 = (await reviews('p01')).body;
    const p2 = (await reviews('p01', 2)).body;
    expect([p1.page, p1.pageSize, p1.total, p1.totalPages]).toEqual([
      1,
      5,
      exp.length,
      reviewsTotalPages(exp.length),
    ]);
    expect(p1.items.map((r) => r.id)).toEqual(exp.slice(0, 5).map((r) => r.id));
    expect([p2.page, p2.pageSize]).toEqual([2, 10]);
    expect(p2.items.map((r) => r.id)).toEqual(exp.slice(5, 15).map((r) => r.id));
  });

  it('authors show as "First L." and the body has no author email or id (privacy)', async () => {
    const exp = visibleOf('p01');
    const { body, text } = await reviews('p01');
    body.items.forEach((r, i) => {
      const fx = exp[i];
      if (fx === undefined) throw new Error('fixture shorter than page 1');
      expect(r.authorDisplayName).toBe(displayNameOf(fullName.get(fx.authorId) ?? ''));
      expect(Object.keys(r).sort()).toEqual([
        'authorDisplayName',
        'createdAt',
        'id',
        'rating',
        'reply',
        'text',
      ]);
      expect(text).not.toContain(fx.authorId);
    });
    expect(text).not.toContain('@fixit.test');
  });

  it('hidden reviews never appear and are not counted', async () => {
    const hidden = world.reviews.find((v) => v.visibility === 'hidden');
    if (hidden === undefined) throw new Error('fixture has no hidden review');
    const exp = visibleOf(hidden.providerId);
    const first = (await reviews(hidden.providerId)).body;
    expect(first.total).toBe(exp.length);
    const ids = first.items.map((r) => r.id);
    for (let page = 2; page <= first.totalPages; page++)
      ids.push(...(await reviews(hidden.providerId, page)).body.items.map((r) => r.id));
    expect(ids).toEqual(exp.map((r) => r.id));
    expect(ids).not.toContain(hidden.id);
  });

  it('a provider reply is included', async () => {
    const newest = visibleOf('p01')[0];
    if (newest === undefined) throw new Error('p01 has no reviews');
    const at = new Date('2026-11-20T04:30:00.000Z');
    await h.prisma.review.update({
      where: { id: newest.id },
      data: { replyText: 'Thank you!', replyCreatedAt: at },
    });
    try {
      expect((await reviews('p01')).body.items[0]?.reply).toEqual({
        text: 'Thank you!',
        createdAt: at.toISOString(),
        updatedAt: at.toISOString(),
      });
    } finally {
      await h.prisma.review.update({
        where: { id: newest.id },
        data: { replyText: null, replyCreatedAt: null },
      });
    }
  });

  it('a provider with no reviews returns an empty first page (BR-27 "New")', async () => {
    const id = 'p13'; // listed, 0 reviews (guarded in T2)
    expect(visibleOf(id)).toEqual([]);
    expect((await reviews(id)).body).toEqual({ items: [], page: 1, pageSize: 5, total: 0, totalPages: 0 });
  });

  it('junk page values fall back to page 1', async () => {
    const r: unknown = (
      await request(h.server).get('/api/providers/p01/reviews').query({ page: 'abc' }).expect(200)
    ).body;
    expect(PublicReviewPage.parse(r).page).toBe(1);
  });

  for (const id of ['p14', 'p11', 'unknown']) {
    it(`${id} → 404 (not listed)`, async () => {
      const res = await request(h.server).get(`/api/providers/${id}/reviews`).expect(404);
      expect(ErrorEnvelope.parse(res.body).error.code).toBe('NOT_FOUND');
    });
  }
});
