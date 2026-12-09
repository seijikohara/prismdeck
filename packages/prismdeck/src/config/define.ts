import type {
  BackgroundChoice,
  EffectChoice,
  PageMoveId,
  SlideLayout,
  SpaceId,
  StageMode,
  Variant,
} from '../deck-data.ts';
import type { PresetId } from './presets.ts';

/** The shape of the object that `deck.config.ts` default-exports. */
export interface PrismdeckConfig {
  preset?: PresetId;
  title?: string;
  /** BCP 47 language tag of the deck. */
  lang?: string;
  background?: BackgroundChoice;
  effect?: EffectChoice;
  /** The moves that a `random` effect picks from; non-empty and distinct. */
  effects?: readonly PageMoveId[];
  /** Integer from 0 to 2^32 - 1 that fixes the random move and background choices. */
  seed?: number;
  space?: SpaceId;
  variant?: Variant;
  stage?: StageMode;
  /** Whether `prismdeck build` writes the presenter page and the notes. */
  presenter?: boolean;
  /** Shiki theme name for code blocks. */
  codeTheme?: string;
}

/** The deck keys that the `slides.md` headmatter can set. */
export type DeckKeys = Pick<
  PrismdeckConfig,
  'title' | 'lang' | 'background' | 'effect' | 'effects' | 'seed' | 'space' | 'variant'
>;

/** A `#rrggbb` color, a pair of them, or `'spectrum'`. */
// oxlint-disable-next-line typescript/no-redundant-type-constituents -- 'spectrum' names the reserved value in the public type.
export type AccentKey = string | readonly [string, string] | 'spectrum';

/** The keys of a slide's frontmatter. */
export interface SlideKeys {
  layout?: SlideLayout;
  title?: string;
  effect?: EffectChoice;
  accent?: AccentKey;
  /** One grapheme drawn as the monolith hero. */
  glyph?: string;
  /** Inline Markdown drawn as the keynote hero. */
  slab?: string;
  recap?: boolean;
}

/** Returns `config` unchanged; gives `deck.config.ts` type checking. */
export function defineConfig(config: PrismdeckConfig): PrismdeckConfig {
  return config;
}
