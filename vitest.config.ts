import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/**/*.test.{ts,tsx}'],
    // Node 26's unconfigured Web Storage shadows jsdom's browser storage.
    // Keep renderer tests on jsdom's origin-scoped implementation instead.
    execArgv: ['--no-experimental-webstorage'],
    // Concurrent real-file integration fixtures can saturate hosted Windows
    // storage and consume their five-second deadlines before assertions run.
    // Bound contention; retain every test and its existing timeout contract.
    maxWorkers: process.env.CI === 'true' && process.platform === 'win32' ? 2 : undefined,
    restoreMocks: true
  }
});
