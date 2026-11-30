import { Inject, Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { z } from 'zod';
import type { GoogleStartQuery } from '@fixit/contracts';
import { AppError } from '../../common/errors/app-error';
import { ENV } from '../../config/config.module';
import type { Env } from '../../config/env.schema';
import { pkceChallenge, randomToken } from '../../infra/crypto/tokens';
import { GOOGLE_STATE_TTL_SEC } from './cookies';
import { safeNextPath } from './google-helpers';
import { GoogleIdentity, googleEnabled } from './google-identity';

/** Contents of the fx_gs cookie (decision 008). */
export const GoogleState = z.object({
  typ: z.literal('google_state'),
  state: z.string().min(1),
  verifier: z.string().min(1),
  next: z.string().nullable(),
  intent: z.enum(['provider']).nullable(),
});
export type GoogleState = z.infer<typeof GoogleState>;

@Injectable()
export class GoogleService {
  private readonly jwt: JwtService;

  constructor(
    private readonly google: GoogleIdentity,
    @Inject(ENV) private readonly env: Env,
  ) {
    this.jwt = new JwtService({ secret: env.JWT_ACCESS_SECRET, signOptions: { algorithm: 'HS256' } });
  }

  /** A2 start: Google URL + the signed state cookie value. */
  start(q: GoogleStartQuery): { url: string; stateCookie: string } {
    this.assertEnabled();
    const state = randomToken();
    const verifier = randomToken();
    const claims: GoogleState = {
      typ: 'google_state',
      state,
      verifier,
      next: safeNextPath(q.next),
      intent: q.intent ?? null,
    };
    const stateCookie = this.jwt.sign(claims, { expiresIn: GOOGLE_STATE_TTL_SEC });
    const url = this.google.authUrl({
      state,
      codeChallenge: pkceChallenge(verifier),
      redirectUri: this.redirectUri(),
    });
    return { url, stateCookie };
  }

  private assertEnabled(): void {
    if (!googleEnabled(this.env)) throw AppError.notFound('Google sign-in'); // AC7
  }

  private redirectUri(): string {
    return new URL('/api/auth/google/callback', this.env.APP_ORIGIN).toString();
  }
}
