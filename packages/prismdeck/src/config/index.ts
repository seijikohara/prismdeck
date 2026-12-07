export {
  defineConfig,
  type AccentKey,
  type DeckKeys,
  type PrismdeckConfig,
  type SlideKeys,
} from './define.ts';
export {
  PRESETS,
  presetCss,
  type Preset,
  type PresetColors,
  type PresetFonts,
  type PresetId,
  type ResolvedOptions,
} from './presets.ts';
export { resolveOptions } from './resolve.ts';
export { suggestKey } from './suggest.ts';
export {
  checkHeadmatter,
  checkSlideKeys,
  ConfigError,
  validateConfig,
  type Checked,
  type ConfigIssue,
} from './validate.ts';
