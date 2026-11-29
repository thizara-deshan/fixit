import { z } from 'zod';

export const EnvSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']),
    PORT: z.coerce.number().int().default(3000),
    DATABASE_URL: z.url(),
    APP_ORIGIN: z.url(), // http://localhost:5173 in dev; links + Origin check
    JWT_ACCESS_SECRET: z.string().min(32),
    ACCESS_TOKEN_TTL_SEC: z.coerce.number().int().default(900),
    REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().default(30),
    COOKIE_SECURE: z.stringbool().default(true),
    TRUST_PROXY: z.stringbool().default(false),
    SMTP_URL: z.string().min(1), // smtp://localhost:1025 (Mailpit)
    MAIL_FROM: z.string().min(1),
    CONTACT_EMAIL: z.email(),
    STORAGE_DRIVER: z.enum(['local', 's3']).default('local'),
    STORAGE_LOCAL_DIR: z.string().default('./var/storage'),
    S3_ENDPOINT: z.url().optional(),
    S3_BUCKET: z.string().optional(),
    S3_ACCESS_KEY_ID: z.string().optional(),
    S3_SECRET_ACCESS_KEY: z.string().optional(),
    S3_REGION: z.string().default('auto'),
    GOOGLE_CLIENT_ID: z.string().optional(),
    GOOGLE_CLIENT_SECRET: z.string().optional(),
    ENABLE_JOBS: z.stringbool().default(true), // false in integration tests (jobs invoked directly)
  })
  .superRefine((e, ctx) => {
    if (e.STORAGE_DRIVER === 's3')
      for (const k of ['S3_ENDPOINT', 'S3_BUCKET', 'S3_ACCESS_KEY_ID', 'S3_SECRET_ACCESS_KEY'] as const)
        if (!e[k]) ctx.addIssue({ code: 'custom', path: [k], message: 'required when STORAGE_DRIVER=s3' });
    if (e.NODE_ENV === 'production' && !e.COOKIE_SECURE)
      ctx.addIssue({ code: 'custom', path: ['COOKIE_SECURE'], message: 'must be true in production' });
  });
export type Env = z.output<typeof EnvSchema>;

export class EnvError extends Error {
  override readonly name = 'EnvError';
}

/** Parses once at boot. Throws EnvError listing every invalid variable by name (AC3). */
export function loadEnv(raw: Record<string, string | undefined>): Env {
  const r = EnvSchema.safeParse(raw);
  if (r.success) return r.data;
  const lines = r.error.issues.map((i) => `  - ${i.path.map(String).join('.') || '(root)'}: ${i.message}`);
  throw new EnvError(`Invalid API environment (apps/api/.env or process env):\n${lines.join('\n')}`);
}
