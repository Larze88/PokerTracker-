import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    environment: 'node',
    // Argon2-Hashing ist absichtlich langsam
    testTimeout: 20_000,
  },
});
