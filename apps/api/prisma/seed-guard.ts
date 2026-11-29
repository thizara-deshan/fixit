export const SEED_REFUSED_MESSAGE =
  'Refusing to seed: NODE_ENV=production. The demo seed is for dev/test only; create the production admin with `pnpm --filter @fixit/api admin:create`.';

export function assertSeedAllowed(nodeEnv: string | undefined): void {
  if (nodeEnv === 'production') throw new Error(SEED_REFUSED_MESSAGE);
}
