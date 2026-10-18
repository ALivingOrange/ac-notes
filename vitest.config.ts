import { defineConfig } from 'vitest/config';

// Kept separate from vite.config.ts so tests don't load the PWA plugin.
export default defineConfig({
  test: {
    environment: 'node',
    setupFiles: ['src/test/setup.ts'],
    // The server in server/ has its own tests (run with npm test there).
    include: ['src/**/*.test.{ts,tsx}'],
  },
});
