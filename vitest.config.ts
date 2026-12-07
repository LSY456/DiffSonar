import { resolve } from 'node:path';
import { defineConfig } from 'vitest/config';

const root = import.meta.dirname;

export default defineConfig({
  resolve: {
    alias: {
      '@diffsonar/core': resolve(root, 'packages/core/src/index.ts'),
      '@diffsonar/plugin-ts': resolve(root, 'packages/plugin-ts/src/index.ts'),
      '@diffsonar/plugin-python': resolve(root, 'packages/plugin-python/src/index.ts'),
      '@diffsonar/plugin-go': resolve(root, 'packages/plugin-go/src/index.ts'),
      '@diffsonar/web': resolve(root, 'packages/web/src/index.ts'),
    },
  },
  test: {
    include: ['packages/*/test/**/*.test.ts'],
    environment: 'node',
    globals: false,
    testTimeout: 15000,
    coverage: {
      provider: 'v8',
      reporter: ['text', 'html', 'lcov'],
      include: ['packages/*/src/**/*.ts'],
      exclude: ['packages/*/src/**/*.d.ts', 'packages/web/**'],
    },
  },
});
