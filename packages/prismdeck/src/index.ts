import pkg from '../package.json' with { type: 'json' };

export const VERSION: string = pkg.version;

export { defineConfig } from './config/index.ts';
export type {
  AccentKey,
  Checked,
  ConfigError,
  ConfigIssue,
  DeckKeys,
  Preset,
  PresetColors,
  PresetFonts,
  PresetId,
  PrismdeckConfig,
  ResolvedOptions,
  SlideKeys,
} from './config/index.ts';
export type {
  AccentPair,
  BackgroundChoice,
  BackgroundId,
  DeckData,
  DeckSettings,
  EffectChoice,
  NotesData,
  PageMoveId,
  SlideData,
  SlideLayout,
  SpaceId,
  StageMode,
  Variant,
} from './deck-data.ts';
