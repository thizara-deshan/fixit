import 'reflect-metadata';
import { existsSync, readFileSync } from 'node:fs';
import { parseEnv as parseDotenv } from 'node:util';
import { Logger, type NestApplicationOptions } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';
import { configureApp } from './app.setup';
import { EnvError, loadEnv, type Env } from './config/env.schema';

/** apps/api/.env (if any) under the real environment: real env vars win (D-6). */
function readEnv(): Env {
  const fileVars = existsSync('.env') ? parseDotenv(readFileSync('.env', 'utf8')) : {};
  try {
    return loadEnv({ ...fileVars, ...process.env });
  } catch (e) {
    if (e instanceof EnvError) {
      console.error(e.message);
      process.exit(1);
    }
    throw e;
  }
}

async function bootstrap(): Promise<void> {
  const env = readEnv();
  const app = await NestFactory.create<NestExpressApplication>(AppModule.register(env), {
    abortOnError: false,
  } as unknown as NestApplicationOptions);
  configureApp(app, env);
  app.enableShutdownHooks();
  await app.listen(env.PORT); // runs the route audit; a failure rejects here
  new Logger('Bootstrap').log(`Fixit API on http://localhost:${String(env.PORT)}/api`);
}

bootstrap().catch((e: unknown) => {
  console.error(e);
  process.exit(1);
});
