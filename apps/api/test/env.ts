import { loadEnv, type Env } from '../src/config/env.schema';

/** Matches docker-compose.yml. Integration tests only ever touch this database. */
export const TEST_DATABASE_URL = 'postgresql://fixit:fixit@localhost:5432/fixit_test';

export const TEST_ENV_VARS = {
  NODE_ENV: 'test',
  DATABASE_URL: TEST_DATABASE_URL,
  APP_ORIGIN: 'http://localhost:5173',
  JWT_ACCESS_SECRET: 'test-only-access-secret-0123456789abcdef',
  COOKIE_SECURE: 'false',
  SMTP_URL: 'smtp://localhost:1025',
  MAIL_FROM: 'Fixit <no-reply@fixit.test>',
  CONTACT_EMAIL: 'hello@fixit.test',
  STORAGE_DRIVER: 'local',
  STORAGE_LOCAL_DIR: './var/test-storage',
  ENABLE_JOBS: 'false',
} as const;

export const testEnv = (overrides: Record<string, string | undefined> = {}): Env =>
  loadEnv({ ...TEST_ENV_VARS, ...overrides });
