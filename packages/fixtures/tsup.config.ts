import { defineConfig } from 'tsup';

export default defineConfig((options) => ({
  entry: ['src/index.ts'],
  format: ['esm', 'cjs'],
  dts: true,
  clean: !options.watch, // keep dist/ during `pnpm dev` so the API can start while tsup rebuilds (D-16)
  sourcemap: true,
  target: 'es2022',
  outDir: 'dist',
}));
