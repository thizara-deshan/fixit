import { z } from 'zod';

/** GET /api/health (ARCH §3.7). `ok` = the process answers; `db` = `SELECT 1` succeeded. */
export const HealthResponse = z.object({ ok: z.literal(true), db: z.boolean() });
export type HealthResponse = z.infer<typeof HealthResponse>;
