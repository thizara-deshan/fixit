import { Review } from '@fixit/contracts';
import { describe, expect, it } from 'vitest';
import { toReview, type OwnReviewRow } from './mappers';

const row: OwnReviewRow = {
  id: 'v1',
  rating: 4,
  text: 'Fixed the leak quickly and tidied up.',
  createdAt: new Date('2026-11-22T04:30:00.000Z'),
  replyText: null,
  replyCreatedAt: null,
  replyUpdatedAt: null,
  author: { fullName: 'Olivia Martinez' },
  providerId: 'p01',
  visibility: 'visible',
  request: { ref: 'FX-2046', serviceName: 'Leak repair' },
};

describe('toReview (D-6)', () => {
  it('maps to the Review contract with "First L." and no author id or email', () => {
    const v = toReview(row);
    expect(Review.parse(v)).toEqual({
      id: 'v1',
      authorDisplayName: 'Olivia M.',
      rating: 4,
      text: 'Fixed the leak quickly and tidied up.',
      createdAt: '2026-11-22T04:30:00.000Z',
      reply: null,
      requestRef: 'FX-2046',
      serviceName: 'Leak repair',
      providerId: 'p01',
      visibility: 'visible',
    });
    expect(Object.keys(v)).not.toContain('authorId');
    expect(JSON.stringify(v)).not.toContain('Martinez');
  });
});
