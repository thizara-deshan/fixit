import { describe, expect, it } from 'vitest';
import { isSameOriginRequest } from './origin';

const APP = 'http://localhost:5173';

describe('isSameOriginRequest (AC8)', () => {
  it('accepts the app origin', () => {
    expect(isSameOriginRequest({ origin: APP }, APP)).toBe(true);
    expect(isSameOriginRequest({ 'sec-fetch-site': 'same-origin', origin: APP }, APP)).toBe(true);
    expect(isSameOriginRequest({ 'sec-fetch-site': 'same-origin' }, APP)).toBe(true);
  });
  it('refuses cross-origin and header-less calls', () => {
    expect(isSameOriginRequest({}, APP)).toBe(false);
    expect(isSameOriginRequest({ origin: 'https://evil.test' }, APP)).toBe(false);
    expect(isSameOriginRequest({ 'sec-fetch-site': 'cross-site', origin: 'https://evil.test' }, APP)).toBe(
      false,
    );
    expect(isSameOriginRequest({ 'sec-fetch-site': 'same-site', origin: APP }, APP)).toBe(false);
    expect(isSameOriginRequest({ 'sec-fetch-site': 'same-origin', origin: 'https://evil.test' }, APP)).toBe(
      false,
    );
  });
});
