import type { MachineRequest } from '@fixit/contracts';
import { describe, expect, it } from 'vitest';
import { AppError } from '../../common/errors/app-error';
import { transitionOrThrow } from './transitions';

const NOW = new Date('2026-11-22T04:30:00.000Z');
const req = (o: Partial<MachineRequest> = {}): MachineRequest => ({
  status: 'pending',
  customerId: 'c',
  providerUserId: 'p',
  preferredDate: '2026-11-25',
  expiresAt: new Date('2026-11-24T18:30:00.000Z'),
  ...o,
});
function refusal(fn: () => void): AppError {
  try {
    fn();
  } catch (e) {
    if (e instanceof AppError) return e;
    throw e;
  }
  throw new Error('expected an AppError');
}

describe('transitionOrThrow (D-3)', () => {
  it('allowed → no throw', () => {
    expect(() => {
      transitionOrThrow(req(), 'accepted', { kind: 'provider', userId: 'p' }, NOW);
    }).not.toThrow();
  });
  it('not_owner → 404', () => {
    expect(
      refusal(() => {
        transitionOrThrow(req(), 'accepted', { kind: 'provider', userId: 'x' }, NOW);
      }).status,
    ).toBe(404);
  });
  it('not_allowed_for_actor → 403', () => {
    expect(
      refusal(() => {
        transitionOrThrow(req(), 'accepted', { kind: 'customer', userId: 'c' }, NOW);
      }).status,
    ).toBe(403);
  });
  it('other reasons → 409 INVALID_TRANSITION with reason and current status', () => {
    const e = refusal(() => {
      transitionOrThrow(
        req({ status: 'accepted', preferredDate: '2026-11-22' }),
        'cancelled',
        { kind: 'customer', userId: 'c' },
        NOW,
      );
    });
    expect([e.status, e.code]).toEqual([409, 'INVALID_TRANSITION']);
    expect(e.extra.details).toEqual({ reason: 'past_cancel_deadline', status: 'accepted' });
    const twice = refusal(() => {
      transitionOrThrow(req({ status: 'accepted' }), 'accepted', { kind: 'provider', userId: 'p' }, NOW);
    });
    expect(twice.extra.details).toEqual({ reason: 'invalid_transition', status: 'accepted' });
  });
});
