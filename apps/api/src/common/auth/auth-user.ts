import type { Role } from '@fixit/contracts';

/** Set on the request by JwtAuthGuard (ARCH §6.3). providerId is set for drafts too. */
export interface AuthUser {
  id: string;
  roles: Role[];
  providerId: string | null;
  emailConfirmed: boolean;
  /** Refresh-token family of this access token (`sid`, decision 008); null for tokens without one. */
  sessionId: string | null;
}
