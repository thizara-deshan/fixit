import type { Request } from 'express';
import type { AuthUser } from '../auth/auth-user';

export interface AppRequest extends Request {
  requestId?: string;
  user?: AuthUser;
}
