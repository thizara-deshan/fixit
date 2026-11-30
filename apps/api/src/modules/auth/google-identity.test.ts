import { describe, expect, it } from 'vitest';
import { testEnv } from '../../../test/env';
import {
  DisabledGoogleIdentity,
  GoogleOAuthIdentity,
  googleEnabled,
  googleIdentityFor,
} from './google-identity';

describe('GoogleOAuthIdentity.authUrl', () => {
  it('asks for openid email profile with PKCE S256 and our state', () => {
    const url = new URL(
      new GoogleOAuthIdentity('cid.apps.googleusercontent.com', 'secret').authUrl({
        state: 'st',
        codeChallenge: 'ch',
        redirectUri: 'http://localhost:5173/api/auth/google/callback',
      }),
    );
    expect(url.hostname).toBe('accounts.google.com');
    const q = url.searchParams;
    expect(q.get('client_id')).toBe('cid.apps.googleusercontent.com');
    expect(q.get('state')).toBe('st');
    expect(q.get('code_challenge')).toBe('ch');
    expect(q.get('code_challenge_method')).toBe('S256');
    expect(q.get('redirect_uri')).toBe('http://localhost:5173/api/auth/google/callback');
    expect(q.get('scope')).toBe('openid email profile');
  });
});

describe('googleIdentityFor', () => {
  it('disabled unless both env vars are set', () => {
    expect(googleEnabled(testEnv())).toBe(false);
    expect(googleIdentityFor(testEnv())).toBeInstanceOf(DisabledGoogleIdentity);
    const on = testEnv({ GOOGLE_CLIENT_ID: 'cid', GOOGLE_CLIENT_SECRET: 's' });
    expect(googleIdentityFor(on)).toBeInstanceOf(GoogleOAuthIdentity);
  });
});
