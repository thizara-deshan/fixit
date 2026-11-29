import { describe, expect, it } from 'vitest';
import { providerSearchText } from './search-text';

describe('providerSearchText', () => {
  it('joins business, category and services, lowercased', () => {
    expect(
      providerSearchText({
        businessName: 'Bell & Sons Plumbing',
        categoryName: 'Plumbing',
        serviceNames: ['Leak repair', ' Drain unclogging '],
      }),
    ).toBe('bell & sons plumbing plumbing leak repair drain unclogging');
  });
  it('skips null and blank parts', () => {
    expect(providerSearchText({ businessName: null, categoryName: '  ', serviceNames: [] })).toBe('');
    expect(providerSearchText({ businessName: 'Silva', categoryName: null, serviceNames: ['Wiring'] })).toBe(
      'silva wiring',
    );
  });
});
