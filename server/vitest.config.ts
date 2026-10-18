import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    // The database tests share one Postgres database, so test files run one at a time.
    fileParallelism: false,
  },
});
