import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    // Node 26's unconfigured Web Storage shadows jsdom's browser storage.
    // Keep renderer tests on jsdom's origin-scoped implementation instead.
    execArgv: ['--no-experimental-webstorage'],
    restoreMocks: true
  }
});
