import { describe, expect, it } from 'vitest';
import { googleFullName, safeNextPath } from './google-helpers';

describe('safeNextPath', () => {
  it('keeps same-site relative paths', () => {
    expect(safeNextPath('/providers/p01/request')).toBe('/providers/p01/request');
    expect(safeNextPath('/requests?tab=open#x')).toBe('/requests?tab=open#x');
  });
  it('drops anything else', () => {
    for (const bad of [undefined, '', 'https://evil.test', '//evil.test', '/\\evil.test', 'requests'])
      expect(safeNextPath(bad)).toBeNull();
  });
});

describe('googleFullName', () => {
  it('trims and clamps; too short → Fixit user', () => {
    expect(googleFullName('  Ama Perera ')).toBe('Ama Perera');
    expect(googleFullName('x'.repeat(100))).toHaveLength(80);
    expect(googleFullName('A')).toBe('Fixit user');
    expect(googleFullName(null)).toBe('Fixit user');
  });
});
