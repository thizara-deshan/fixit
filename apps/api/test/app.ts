import { mkdtemp, rm } from 'node:fs/promises';
import type { Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { NestApplicationOptions } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import type { Env } from '../src/config/env.schema';
import { Clock, FakeClock } from '../src/infra/clock/clock';
import { MailService } from '../src/infra/mail/mail.service';
import { MemoryMailService } from '../src/infra/mail/memory.mail';
import { PrismaService } from '../src/infra/prisma/prisma.service';
import { testEnv } from './env';

/** 2026-11-22 10:00 Colombo — the same instant the fixtures tests use. */
export const TEST_NOW = new Date('2026-11-22T04:30:00.000Z');

export interface TestHarness {
  app: NestExpressApplication;
  server: Server;
  env: Env;
  prisma: PrismaService;
  clock: FakeClock;
  mail: MemoryMailService;
  storageDir: string;
  close: () => Promise<void>;
}

/** Boots the real AppModule once per file: FakeClock, MemoryMail, temp storage, ENABLE_JOBS=false (ARCH §9.2). */
export async function createTestApp(): Promise<TestHarness> {
  const storageDir = await mkdtemp(join(tmpdir(), 'fixit-storage-'));
  const env = testEnv({ STORAGE_LOCAL_DIR: storageDir });
  const clock = new FakeClock(TEST_NOW);
  const mail = new MemoryMailService();
  const moduleRef = await Test.createTestingModule({ imports: [AppModule.register(env)] })
    .overrideProvider(Clock)
    .useValue(clock)
    .overrideProvider(MailService)
    .useValue(mail)
    .compile();
  const app = moduleRef.createNestApplication<NestExpressApplication>({
    logger: ['error', 'warn'],
  } as unknown as NestApplicationOptions);
  configureApp(app, env);
  await app.init();
  return {
    app,
    server: app.getHttpServer(),
    env,
    prisma: app.get(PrismaService),
    clock,
    mail,
    storageDir,
    close: async () => {
      await app.close();
      await rm(storageDir, { recursive: true, force: true });
    },
  };
}
