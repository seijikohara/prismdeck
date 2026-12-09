/**
 * Types, id lists and helpers of the deck data shared by the build (compiler,
 * Vite plugin) and the browser runtime. This module has no imports, so both sides can load it.
 */

/** The page moves a slide can enter with, in their canonical order. */
export const PAGE_MOVE_IDS: readonly [
  'particles',
  'neon-burn',
  'pixel-disintegrate',
  'glitch-slit',
  'page-curl',
  'liquid-ripple',
  'scanline-wipe',
] = [
  'particles',
  'neon-burn',
  'pixel-disintegrate',
  'glitch-slit',
  'page-curl',
  'liquid-ripple',
  'scanline-wipe',
];

export type PageMoveId = (typeof PAGE_MOVE_IDS)[number];

/**
 * The value of `effect` and `background` that lets the runtime pick at random: a page move per
 * page change, a background per page load.
 */
export const RANDOM_CHOICE = 'random' as const;

export type EffectChoice = PageMoveId | typeof RANDOM_CHOICE;

export const SLIDE_LAYOUTS: readonly ['cover', 'default', 'end'] = ['cover', 'default', 'end'];

export type SlideLayout = (typeof SLIDE_LAYOUTS)[number];

export const VARIANTS: readonly ['keynote', 'monolith'] = ['keynote', 'monolith'];

export type Variant = (typeof VARIANTS)[number];

export const BACKGROUND_IDS: readonly ['aurora', 'nebula', 'bokeh'] = ['aurora', 'nebula', 'bokeh'];

export type BackgroundId = (typeof BACKGROUND_IDS)[number];

/** The value of the `background` setting: a background, or `random` for one per page load. */
export type BackgroundChoice = BackgroundId | typeof RANDOM_CHOICE;

export const SPACE_IDS: readonly ['constellation', 'helix', 'ring'] = [
  'constellation',
  'helix',
  'ring',
];

export type SpaceId = (typeof SPACE_IDS)[number];

export const STAGE_MODES: readonly ['fit', 'fixed'] = ['fit', 'fixed'];

export type StageMode = (typeof STAGE_MODES)[number];

/** The two colors of a slide's accent gradient, as `#rrggbb`. */
export interface AccentPair {
  readonly a: string;
  readonly b: string;
}

/** The deck-wide settings the runtime reads. */
export interface DeckSettings {
  readonly background: BackgroundChoice;
  readonly effect: EffectChoice;
  readonly effects: readonly PageMoveId[];
  /** Seed of the random move and background choices; `null` picks a new seed per page load. */
  readonly seed: number | null;
  readonly space: SpaceId;
  readonly variant: Variant;
  readonly stage: StageMode;
}

/** One compiled slide. */
export interface SlideData {
  /** Hash of the slide's source text; stable while the text is unchanged. */
  readonly id: string;
  readonly index: number;
  readonly layout: SlideLayout;
  readonly title: string;
  readonly effect: EffectChoice;
  readonly accent: AccentPair;
  /** Whether the slide uses the full spectrum instead of the accent pair. */
  readonly spectrum: boolean;
  readonly glyph: string | null;
  readonly slabHtml: string | null;
  /** On an `end` slide, whether a recap card follows its steps (stepCount). */
  readonly recap: boolean;
  /** The HTML of each step, in order. */
  readonly steps: readonly string[];
}

/**
 * The step cards of `slide`, which are its positions: one per step, and on an `end` slide with
 * `recap` one more, the recap card after its steps.
 */
export function stepCount(slide: Pick<SlideData, 'layout' | 'recap' | 'steps'>): number {
  return slide.steps.length + (slide.layout === 'end' && slide.recap ? 1 : 0);
}

/** The compiled deck that the runtime mounts. */
export interface DeckData {
  readonly title: string;
  readonly lang: string;
  readonly settings: DeckSettings;
  readonly slides: readonly SlideData[];
}

/** The speaker notes as HTML, one entry per slide; `null` for a slide without notes. */
export interface NotesData {
  readonly notes: readonly (string | null)[];
}
