import { defineConfig } from 'vitest/config';
import { workspaceAliases } from './vite.shared';

export default defineConfig({
  resolve: { alias: workspaceAliases },
  test: {
    include: ['tests/unit/**/*.test.ts', 'tests/integration/**/*.test.ts', 'tests/security/**/*.test.ts', 'packages/**/src/**/*.test.ts'],
    exclude: ['tests/e2e/**', 'node_modules/**'],
    environment: 'node',
    testTimeout: 20000,
    hookTimeout: 20000,
  },
});
