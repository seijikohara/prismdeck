import { defineConfig, type UserConfig } from 'tsdown';

const config: UserConfig = defineConfig({
  entry: ['src/index.ts'],
  format: 'esm',
  platform: 'node',
  fixedExtension: false,
  // The package is an executable only; it exports no module, so it ships no declarations.
  dts: false,
});

export default config;
