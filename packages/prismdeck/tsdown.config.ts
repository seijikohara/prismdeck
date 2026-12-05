import { defineConfig, type UserConfig } from 'tsdown';

const config: UserConfig = defineConfig({
  entry: {
    index: 'src/index.ts',
    'runtime/index': 'src/runtime/index.ts',
    'vite/index': 'src/vite/index.ts',
    'cli/index': 'src/cli/index.ts',
  },
  format: 'esm',
  platform: 'neutral',
  // The Vite plugin and the compiler run in Node; the neutral platform does not know its
  // built-in modules, so they stay imports.
  deps: { neverBundle: [/^node:/] },
  dts: true,
  // The Vite plugin imports the runtime style sheets by path from dist/runtime/styles/.
  copy: [{ from: 'src/runtime/styles/*.css', to: 'dist/runtime/styles' }],
});

export default config;
