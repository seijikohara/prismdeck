import { defineConfig, type UserConfig } from 'tsdown';
import { rawPlugin } from './build/raw-plugin.ts';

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
  // The runtime imports its WGSL shaders as `*.wgsl?raw` strings.
  plugins: [rawPlugin()],
  // The Vite plugin imports the runtime style sheets by path from dist/runtime/styles/.
  copy: [{ from: 'src/runtime/styles/*.css', to: 'dist/runtime/styles' }],
  // The packed package is checked after each build; an error of either check fails the build.
  publint: true,
  attw: { profile: 'esm-only', level: 'error' },
});

export default config;
