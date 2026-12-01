import { OwnProvider, VerificationState } from '@fixit/contracts';
import { describe, expect, it } from 'vitest';
import { toOwnProvider, toVerificationState, type DocRow, type OwnRow } from './mappers';

const at = new Date('2026-11-20T04:30:00.000Z');
const row: OwnRow = {
  id: 'p01',
  businessName: 'Bell & Sons Plumbing',
  bio: 'Family-run plumbing business serving Colombo for over a decade.',
  yearsExperience: 12,
  photoKey: '0b0e8f4e-6a9e-4f3e-9a51-2b8f1d6c7a10.png',
  onboardingStep: 5,
  onboardingComplete: true,
  publishedAt: at,
  verificationStatus: 'rejected',
  verifiedAt: null,
  reverificationReason: null,
  paused: false,
  startingPrice: 2500,
  startingUnit: 'per_hour',
  user: { fullName: 'Marcus Bell' },
  category: { id: 'cleaning', name: 'Cleaning', icon: 'spray_can' },
  services: [{ id: 's1', name: 'Leak repair', price: 2500, unit: 'per_hour' }],
  areas: [
    { isBase: false, town: { id: 'moratuwa', name: 'Moratuwa' } },
    { isBase: true, town: { id: 'colombo', name: 'Colombo' } },
    { isBase: false, town: { id: 'kaduwela', name: 'Kaduwela' } },
  ],
  submissions: [{ rejectionReason: 'Blurry NIC.' }],
};

describe('toOwnProvider', () => {
  it('maps a listing to the contract', () => {
    const o = OwnProvider.parse(toOwnProvider(row));
    expect(o.category).toEqual({ id: 'cleaning', name: 'Cleaning', icon: 'spray-can' });
    expect(o.baseTown).toEqual({ id: 'colombo', name: 'Colombo' });
    expect(o.otherTowns.map((t) => t.id)).toEqual(['kaduwela', 'moratuwa']);
    expect(o.photoUrl).toBe('/api/files/photos/0b0e8f4e-6a9e-4f3e-9a51-2b8f1d6c7a10.png');
    expect(o.publishedAt).toBe('2026-11-20T04:30:00.000Z');
    expect(o.rejectionReason).toBe('Blurry NIC.');
    expect(o.startingPrice).toEqual({ amount: 2500, unit: 'per_hour' });
  });
  it('a draft has nulls; rejectionReason only while rejected', () => {
    const o = toOwnProvider({
      ...row,
      businessName: null,
      category: null,
      photoKey: null,
      areas: [],
      services: [],
      startingPrice: null,
      startingUnit: null,
      publishedAt: null,
      onboardingComplete: false,
      onboardingStep: 2,
      verificationStatus: 'not_submitted',
    });
    expect(o).toMatchObject({
      businessName: null,
      category: null,
      photoUrl: null,
      baseTown: null,
      startingPrice: null,
      rejectionReason: null,
    });
    expect(OwnProvider.safeParse(o).success).toBe(true);
  });
});

const doc = (id: string, type: DocRow['type']): DocRow => ({
  id,
  type,
  fileName: `${type}.png`,
  mimeType: 'image/png',
  sizeBytes: 1200,
  createdAt: at,
});

describe('toVerificationState', () => {
  it('orders documents by slot and builds owner-only urls', () => {
    const s = VerificationState.parse(
      toVerificationState({ verificationStatus: 'not_submitted', verifiedAt: null, rejectionReason: 'x' }, [
        doc('d3', 'business_registration'),
        doc('d2', 'nic_back'),
        doc('d1', 'nic_front'),
      ]),
    );
    expect(s.documents.map((d) => d.type)).toEqual(['nic_front', 'nic_back', 'business_registration']);
    expect(s.documents[0]?.url).toBe('/api/files/documents/d1');
    expect([s.editable, s.rejectionReason]).toEqual([true, null]);
  });
  it('pending_review / verified are read-only; rejected shows its reason', () => {
    expect(
      toVerificationState(
        { verificationStatus: 'pending_review', verifiedAt: null, rejectionReason: null },
        [],
      ).editable,
    ).toBe(false);
    expect(
      toVerificationState({ verificationStatus: 'verified', verifiedAt: at, rejectionReason: null }, [])
        .verifiedAt,
    ).toBe(at.toISOString());
    expect(
      toVerificationState(
        { verificationStatus: 'rejected', verifiedAt: null, rejectionReason: 'Blurry.' },
        [],
      ),
    ).toMatchObject({
      editable: true,
      rejectionReason: 'Blurry.',
    });
  });
});
