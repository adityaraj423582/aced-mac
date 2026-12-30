import { defineConfig } from 'vitest/config';
export default defineConfig({
  test: {
    include: ['apps/api/tests/**/*.emulator.ts'],
    testTimeout: 60000,
    hookTimeout: 30000,
    fileParallelism: false,
  },
});
