import { SetMetadata, type CustomDecorator } from '@nestjs/common';

export const IS_PUBLIC_KEY = 'fixit:isPublic';
/** Opts a route out of JwtAuthGuard and RolesGuard. Must match ENDPOINTS access ['public'] (route audit). */
export const Public = (): CustomDecorator => SetMetadata(IS_PUBLIC_KEY, true);
