import { defineConfig, type UserConfig } from 'tsdown';

const config: UserConfig = defineConfig({
  entry: {
    index: 'src/index.ts',
    'runtime/index': 'src/runtime/index.ts',
  },
  format: 'esm',
  platform: 'neutral',
  dts: true,
  // The Vite plugin imports the runtime style sheets by path from dist/runtime/styles/.
  copy: [{ from: 'src/runtime/styles/*.css', to: 'dist/runtime/styles' }],
});

export default config;
