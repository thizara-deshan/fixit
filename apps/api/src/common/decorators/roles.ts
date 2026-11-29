import { SetMetadata, type CustomDecorator } from '@nestjs/common';
import type { Access } from '@fixit/contracts';

export type RoleAccess = Exclude<Access, 'public'>;
export const ROLES_KEY = 'fixit:roles';
/** user = signed-in non-admin · provider = has a published listing · admin. Must equal the ENDPOINTS entry's access. */
export const Roles = (...access: [RoleAccess, ...RoleAccess[]]): CustomDecorator =>
  SetMetadata(ROLES_KEY, access);
