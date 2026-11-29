import { fileURLToPath } from 'node:url';
import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

const fromHere = (p: string): string => fileURLToPath(new URL(p, import.meta.url));

export default defineConfig({
  // SWC keeps decorator metadata (esbuild drops it), which Nest DI needs.
  plugins: [swc.vite({ module: { type: 'es6' } })],
  resolve: {
    // D-7: tests read the workspace packages from src/, no build step
    alias: {
      '@fixit/contracts': fromHere('../../packages/contracts/src/index.ts'),
      '@fixit/fixtures': fromHere('../../packages/fixtures/src/index.ts'),
    },
  },
  test: {
    environment: 'node',
    fileParallelism: false, // int files share one DB; also keeps RAM low (blocker T6, option 1)
    setupFiles: ['test/setup.ts'],
    projects: [
      {
        extends: true,
        test: {
          name: 'unit',
          include: ['src/**/*.test.ts', 'prisma/**/*.test.ts', 'test/**/*.test.ts'],
          exclude: ['**/*.int.test.ts', '**/node_modules/**', '**/dist/**'],
        },
      },
      {
        extends: true,
        test: {
          name: 'int',
          include: ['test/**/*.int.test.ts'],
          globalSetup: ['test/global-setup.ts'],
          testTimeout: 30_000,
          hookTimeout: 60_000,
        },
      },
    ],
  },
});
