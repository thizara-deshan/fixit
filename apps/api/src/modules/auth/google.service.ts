import { Inject, Injectable, Logger } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { z } from 'zod';
import type { GoogleCallbackQuery, GoogleStartQuery } from '@fixit/contracts';
import { AppError } from '../../common/errors/app-error';
import { ENV } from '../../config/config.module';
import type { Env } from '../../config/env.schema';
import { Clock } from '../../infra/clock/clock';
import { pkceChallenge, randomToken } from '../../infra/crypto/tokens';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { GOOGLE_STATE_TTL_SEC } from './cookies';
import { googleFullName, safeNextPath } from './google-helpers';
import { GoogleIdentity, googleEnabled, type GoogleProfile } from './google-identity';
import { TokensService } from './tokens.service';

export interface GoogleCallbackResult {
  redirect: string; // absolute URL on APP_ORIGIN
  refreshToken: string | null; // set only on success
}
type LoginError = 'google_cancelled' | 'suspended';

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

  private readonly logger = new Logger('GoogleService');

  constructor(
    private readonly google: GoogleIdentity,
    private readonly prisma: PrismaService,
    private readonly clock: Clock,
    private readonly tokens: TokensService,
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

  /** A2 callback. Never throws for user-caused failures: every outcome is a redirect (decision 008). */
  async callback(
    q: GoogleCallbackQuery,
    stateCookie: string | null,
    userAgent: string | null,
  ): Promise<GoogleCallbackResult> {
    this.assertEnabled();
    const st = this.readState(stateCookie);
    if (st === null || q.error !== undefined || q.code === undefined || q.state !== st.state)
      return this.fail('google_cancelled');
    let profile: GoogleProfile;
    try {
      profile = await this.google.exchange({
        code: q.code,
        codeVerifier: st.verifier,
        redirectUri: this.redirectUri(),
      });
    } catch (e) {
      this.logger.warn(`Google code exchange failed: ${e instanceof Error ? e.message : String(e)}`);
      return this.fail('google_cancelled');
    }
    if (!profile.emailVerified) return this.fail('google_cancelled');
    const user = await this.findOrCreate(profile);
    if (user === null) return this.fail('google_cancelled'); // admin email: no Google sign-in for admins
    if (user.status === 'suspended') return this.fail('suspended');
    const { refreshToken } = await this.tokens.startFamily(user.id, userAgent);
    const params = new URLSearchParams();
    if (st.next !== null) params.set('next', st.next);
    if (st.intent !== null) params.set('intent', st.intent);
    const qs = params.toString();
    return { redirect: this.appUrl(`/auth/google/done${qs === '' ? '' : `?${qs}`}`), refreshToken };
  }

  /** By googleSub, else link by email (confirming it), else create a confirmed customer. Admin → null. */
  private async findOrCreate(
    p: GoogleProfile,
  ): Promise<{ id: string; status: 'active' | 'suspended' } | null> {
    const select = { id: true, status: true, isAdmin: true, emailConfirmedAt: true } as const;
    const bySub = await this.prisma.user.findUnique({ where: { googleSub: p.sub }, select });
    if (bySub) return bySub.isAdmin ? null : bySub;
    const byEmail = await this.prisma.user.findUnique({ where: { email: p.email }, select });
    if (byEmail) {
      if (byEmail.isAdmin) return null;
      if (byEmail.status === 'suspended') return byEmail; // never linked
      return this.prisma.user.update({
        where: { id: byEmail.id },
        data: { googleSub: p.sub, emailConfirmedAt: byEmail.emailConfirmedAt ?? this.clock.now() },
        select,
      });
    }
    return this.prisma.user.create({
      data: {
        email: p.email,
        fullName: googleFullName(p.name),
        googleSub: p.sub,
        emailConfirmedAt: this.clock.now(),
      },
      select,
    });
  }

  private readState(raw: string | null): GoogleState | null {
    if (raw === null) return null;
    try {
      const payload: unknown = this.jwt.verify(raw);
      return GoogleState.parse(payload);
    } catch {
      return null;
    }
  }

  private fail(error: LoginError): GoogleCallbackResult {
    return { redirect: this.appUrl(`/login?error=${error}`), refreshToken: null };
  }

  private appUrl(pathAndQuery: string): string {
    return `${new URL(this.env.APP_ORIGIN).origin}${pathAndQuery}`;
  }
}
