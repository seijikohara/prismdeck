import { defineConfig, type UserConfig } from 'tsdown';

const config: UserConfig = defineConfig({
  entry: ['src/index.ts'],
  format: 'esm',
  platform: 'node',
  fixedExtension: false,
  // The package is an executable only; it exports no module, so it ships no declarations.
  dts: false,
  // The packed package is checked after each build; a publint error fails the build. The
  // package exports no types, so arethetypeswrong has nothing to check.
  publint: true,
});

export default config;
