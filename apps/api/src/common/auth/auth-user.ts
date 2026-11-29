import type { Role } from '@fixit/contracts';

/** Set on the request by JwtAuthGuard (ARCH §6.3). providerId is set for drafts too. */
export interface AuthUser {
  id: string;
  roles: Role[];
  providerId: string | null;
  emailConfirmed: boolean;
}
