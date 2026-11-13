// ESLint for the whole repo: the app (src/, scripts/, the Vite configs) and the server (server/).
// Not type-aware: fast, and it needs no installed server packages. Type errors are tsc's job.
// Formatting is Prettier's job, so eslint-config-prettier comes last and turns off the style rules.
import js from '@eslint/js';
import prettier from 'eslint-config-prettier';
import reactHooks from 'eslint-plugin-react-hooks';
import { defineConfig, globalIgnores } from 'eslint/config';
import tseslint from 'typescript-eslint';

export default defineConfig([
  globalIgnores(['**/dist/', '**/dev-dist/', '**/coverage/', 'server/email-relay/', '.claude/', 'personal-campaign/']),
  js.configs.recommended,
  tseslint.configs.recommended,
  {
    rules: {
      // Like tsc's noUnused*: a leading _ marks a name as unused on purpose, and destructuring to leave
      // properties out (`{ secret: _secret, ...rest }`) is allowed.
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_', ignoreRestSiblings: true },
      ],
    },
  },
  {
    files: ['src/**/*.{ts,tsx}'],
    extends: [reactHooks.configs.flat.recommended],
    rules: {
      // A missing dependency is a bug, so it fails the lint (the plugin only warns).
      'react-hooks/exhaustive-deps': 'error',
    },
  },
  prettier,
]);
