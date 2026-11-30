import { SetMetadata, type CustomDecorator } from '@nestjs/common';
import type { RateLimitKey } from './rules';

export const RATE_LIMIT_KEY = 'fixit:rateLimit';
/** ARCH §6.3 per-route limit (decision 008). */
export const RateLimit = (key: RateLimitKey): CustomDecorator => SetMetadata(RATE_LIMIT_KEY, key);
