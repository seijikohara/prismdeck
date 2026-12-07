import { fileURLToPath } from 'node:url';

import { defineConfig, type ViteUserConfig } from 'vitest/config';

/**
 * The template tests compile the template, and load its `deck.config.ts`, with the prismdeck
 * sources, which the `paths` of tsconfig.json also type-check; neither needs a build of
 * prismdeck first.
 */
const PRISMDECK_SOURCES = [
  { find: /^prismdeck$/, replacement: '../prismdeck/src/index.ts' },
  { find: /^prismdeck\/vite$/, replacement: '../prismdeck/src/vite/index.ts' },
].map(({ find, replacement }) => ({
  find,
  replacement: fileURLToPath(new URL(replacement, import.meta.url)),
}));

const config: ViteUserConfig = defineConfig({
  resolve: { alias: PRISMDECK_SOURCES },
  test: {
    globals: true,
    projects: [
      {
        extends: true,
        test: {
          name: 'unit',
          include: ['test/**/*.test.ts'],
          environment: 'node',
        },
      },
    ],
  },
});

export default config;
