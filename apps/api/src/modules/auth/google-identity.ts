import { CodeChallengeMethod, OAuth2Client } from 'google-auth-library';
import { AppError } from '../../common/errors/app-error';
import type { Env } from '../../config/env.schema';

export interface GoogleProfile {
  sub: string;
  email: string; // lowercased
  emailVerified: boolean;
  name: string | null;
}

/** Port for the Google OAuth client, so tests can fake it (decision 008). */
export abstract class GoogleIdentity {
  abstract authUrl(p: { state: string; codeChallenge: string; redirectUri: string }): string;
  abstract exchange(p: { code: string; codeVerifier: string; redirectUri: string }): Promise<GoogleProfile>;
}

export class GoogleOAuthIdentity extends GoogleIdentity {
  private readonly client: OAuth2Client;

  constructor(
    private readonly clientId: string,
    clientSecret: string,
  ) {
    super();
    this.client = new OAuth2Client({ clientId, clientSecret });
  }

  authUrl(p: { state: string; codeChallenge: string; redirectUri: string }): string {
    return this.client.generateAuthUrl({
      redirect_uri: p.redirectUri,
      scope: ['openid', 'email', 'profile'],
      state: p.state,
      code_challenge: p.codeChallenge,
      code_challenge_method: CodeChallengeMethod.S256,
      prompt: 'select_account',
    });
  }

  async exchange(p: { code: string; codeVerifier: string; redirectUri: string }): Promise<GoogleProfile> {
    const { tokens } = await this.client.getToken({
      code: p.code,
      codeVerifier: p.codeVerifier,
      redirect_uri: p.redirectUri,
    });
    const idToken = tokens.id_token;
    if (typeof idToken !== 'string') throw new Error('Google returned no id_token');
    const ticket = await this.client.verifyIdToken({ idToken, audience: this.clientId }); // checks aud + signature
    const payload = ticket.getPayload();
    if (!payload?.sub || !payload.email) throw new Error('Google id_token has no sub/email');
    return {
      sub: payload.sub,
      email: payload.email.trim().toLowerCase(),
      emailVerified: payload.email_verified === true,
      name: payload.name ?? null,
    };
  }
}

/** GOOGLE_CLIENT_ID/SECRET unset: the routes answer 404 before reaching this. */
export class DisabledGoogleIdentity extends GoogleIdentity {
  authUrl(): string {
    throw AppError.notFound('Google sign-in');
  }
  exchange(): Promise<GoogleProfile> {
    return Promise.reject(AppError.notFound('Google sign-in'));
  }
}

export const googleEnabled = (env: Pick<Env, 'GOOGLE_CLIENT_ID' | 'GOOGLE_CLIENT_SECRET'>): boolean =>
  (env.GOOGLE_CLIENT_ID ?? '') !== '' && (env.GOOGLE_CLIENT_SECRET ?? '') !== '';

export function googleIdentityFor(env: Env): GoogleIdentity {
  return googleEnabled(env) && env.GOOGLE_CLIENT_ID !== undefined && env.GOOGLE_CLIENT_SECRET !== undefined
    ? new GoogleOAuthIdentity(env.GOOGLE_CLIENT_ID, env.GOOGLE_CLIENT_SECRET)
    : new DisabledGoogleIdentity();
}
