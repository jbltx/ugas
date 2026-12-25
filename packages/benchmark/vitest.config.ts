import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    exclude: ['**/node_modules/**'],
    // One temp root per run, removed at the end, so tests never leak folders into the real temp dir.
    globalSetup: ['test/global-setup.ts'],
    // The suite starts many CLI processes; slow CI machines need more than the 5 s default.
    testTimeout: 30_000,
    // Fixed build commits so CLI tests see the same stderr whether @ugas/spec and @ugas/runtime come from npm or a tarball.
    env: { UGAS_BENCH_SPEC_COMMIT: '0'.repeat(40), UGAS_BENCH_RUNTIME_COMMIT: '0'.repeat(40) },
  },
});
