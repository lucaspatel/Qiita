import { defineWorkspace } from 'vitest/config';

// The tests never read the developer's ~/.qiita config or QIITA_BASE (vite.config.ts loads
// both for the dev server), so they run the same on any machine: one default environment.
process.env.QIITA_CONFIG = '/nonexistent/qiita-config.toml';
delete process.env.QIITA_BASE;

export default defineWorkspace([
  {
    extends: './vite.config.ts',
    test: { name: 'unit', include: ['src/**/*.test.ts'], exclude: ['src/**/*.svelte.test.ts'], environment: 'node' }
  },
  {
    extends: './vite.config.ts',
    // Svelte's browser build, so components mount in jsdom instead of rendering for SSR.
    resolve: { conditions: ['browser'] },
    test: { name: 'component', include: ['src/**/*.svelte.test.ts'], environment: 'jsdom', setupFiles: ['./vitest-setup.ts'] }
  }
]);
