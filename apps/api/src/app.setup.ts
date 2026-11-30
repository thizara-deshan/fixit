import type { NestExpressApplication } from '@nestjs/platform-express';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { requestIdMiddleware } from './common/http/request-id.middleware';
import type { Env } from './config/env.schema';

/** Shared by main.ts and the test harness so tests run the same HTTP stack. */
export function configureApp(app: NestExpressApplication, env: Env): void {
  app.setGlobalPrefix('api');
  app.set('trust proxy', env.TRUST_PROXY);
  app.use(requestIdMiddleware); // first, so every response (incl. 404s) carries x-request-id
  app.use(helmet());
  app.use(cookieParser()); // fx_rt / fx_gs (ARCH §6.2, decision 008); unsigned — values are opaque tokens or JWTs
  // JSON body limit: Nest's built-in body-parser default is 100 kB (ARCH §6.3), nothing to set.
}
