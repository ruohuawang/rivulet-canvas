import js from '@eslint/js';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['**/node_modules/**', '**/dist/**', 'packages/adapter-deepseek/plugin/**', '.probe/**', '.compose-capture/**', 'playwright-report/**', 'test-results/**', 'docs/**', 'scripts/**'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['packages/**/*.{ts,tsx}', 'apps/**/*.{ts,tsx}', 'tests/**/*.ts'],
    rules: {
      '@typescript-eslint/no-explicit-any': 'off',
      '@typescript-eslint/no-unused-vars': ['warn', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      'no-console': ['warn', { allow: ['warn', 'error', 'info'] }],
      'no-restricted-globals': ['error', 'event'],
      'no-restricted-properties': ['error',
        { object: 'window', property: 'eval', message: 'eval is forbidden by RCP security policy' },
        { property: 'Function', message: 'Function constructor is forbidden by RCP security policy' },
      ],
    },
  },
  {
    files: ['packages/protocol/**/*.{ts,tsx}', 'packages/core/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': ['error', {
        patterns: [
          { group: ['react', 'react-dom', 'react/*', 'zustand'], message: 'protocol/core must remain UI-framework independent' },
          { group: ['@rcp/scene', '@rcp/runtime', '@rcp/components', '@rcp/editor', '@rcp/renderer', '@rcp/agent-tools', '@rcp/adapter-*'], message: 'Dependency direction violation: protocol/core cannot import higher layers' },
        ],
      }],
    },
  },
  {
    files: ['packages/core/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': ['error', {
        patterns: [
          { group: ['react', 'react-dom', 'zustand'], message: 'core must not import UI state libraries' },
          { group: ['@rcp/scene', '@rcp/runtime', '@rcp/components', '@rcp/editor', '@rcp/renderer', '@rcp/agent-tools', '@rcp/adapter-*', '@rcp/storage'], message: 'core only depends on @rcp/protocol' },
        ],
      }],
    },
  },
  {
    files: ['skills/**/*.mjs'],
    languageOptions: {
      globals: {
        process: 'readonly',
        console: 'readonly',
        Buffer: 'readonly',
      },
    },
  },
  {
    files: ['packages/adapter-*/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': ['error', {
        patterns: [
          { group: ['@rcp/editor', '@rcp/renderer', '@rcp/core/src/*'], message: 'Host adapters must only consume public package entry points' },
        ],
      }],
    },
  },
);
