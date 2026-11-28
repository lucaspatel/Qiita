// Lint for correctness, not style: the recommended JS, TypeScript and Svelte rules.
import js from '@eslint/js';
import svelte from 'eslint-plugin-svelte';
import globals from 'globals';
import ts from 'typescript-eslint';
import svelteConfig from './svelte.config.js';

export default ts.config(
  { ignores: ['build/', '**/.svelte-kit/', 'static/', 'test-results/', 'coverage/', 'src/lib/api/schema.d.ts'] },
  js.configs.recommended,
  ...ts.configs.recommended,
  ...svelte.configs.recommended,
  { languageOptions: { globals: { ...globals.browser, ...globals.node } } },
  {
    files: ['**/*.svelte', '**/*.svelte.ts', '**/*.svelte.js'],
    languageOptions: { parserOptions: { projectService: true, extraFileExtensions: ['.svelte'], parser: ts.parser, svelteConfig } },
    rules: {
      // The parser reads `export type { X }` in a module script as an assignment.
      'no-import-assign': 'off'
    }
  },
  {
    rules: {
      // The app is served at the root with no `paths.base`, so a plain href is already resolved.
      'svelte/no-navigation-without-resolve': 'off',
      // A bare read inside an effect subscribes it; write those as `void x`.
      '@typescript-eslint/no-unused-expressions': ['error', { allowShortCircuit: true, allowTernary: true }],
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }]
    }
  },
  {
    files: ['tests/**'],
    // Playwright reads fixtures from the first parameter's pattern, so `({}, info)` is required.
    rules: { 'no-empty-pattern': ['error', { allowObjectPatternsAsParameters: true }] }
  }
);
