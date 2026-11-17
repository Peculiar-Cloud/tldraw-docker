import js from '@eslint/js'
import { defineConfig } from 'eslint/config'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'
import globals from 'globals'
import tseslint from 'typescript-eslint'

export default defineConfig(
  {
    // Nested git worktrees are full second checkouts with their own config.
    ignores: ['coverage/**', 'dist/**', 'node_modules/**', '.worktrees/**', '.claude/worktrees/**'],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['src/client/**/*.{ts,tsx}'],
    languageOptions: {
      globals: globals.browser,
    },
    plugins: {
      'react-hooks': reactHooks,
      'react-refresh': reactRefresh,
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
      'react-refresh/only-export-components': ['warn', { allowConstantExport: true }],
    },
  },
  {
    files: ['src/server/**/*.ts'],
    languageOptions: {
      globals: globals.node,
      parserOptions: {
        // The server sources and their tests (tsconfig.server.json leaves
        // the tests out of the build).
        project: './tsconfig.server.test.json',
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      // A promise nobody awaits loses its error. Fastify types register() as
      // SafePromiseLike, which this rule leaves alone on purpose, so an
      // unawaited plugin is caught by server.test.ts, not here.
      '@typescript-eslint/no-floating-promises': 'error',
      '@typescript-eslint/no-misused-promises': 'error',
    },
  }
)
