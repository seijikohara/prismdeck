import {
  PAGE_MOVE_IDS,
  type DeckData,
  type DeckSettings,
  type EffectChoice,
  type SlideData,
  type SlideLayout,
} from '../../../src/deck-data.ts';

/** The parts of a slide that the deck logic reads; everything else takes a fixed value. */
export interface SlideSpec {
  readonly id?: string;
  readonly steps?: number;
  readonly layout?: SlideLayout;
  readonly effect?: EffectChoice;
  readonly recap?: boolean;
}

const SETTINGS: DeckSettings = {
  background: 'aurora',
  effect: 'random',
  effects: PAGE_MOVE_IDS,
  seed: null,
  space: 'constellation',
  variant: 'keynote',
  stage: 'fit',
};

function slideOf(spec: SlideSpec, index: number): SlideData {
  const steps = spec.steps ?? 1;
  return {
    id: spec.id ?? `slide-${index}`,
    index,
    layout: spec.layout ?? 'default',
    title: `Slide ${index + 1}`,
    effect: spec.effect ?? 'random',
    accent: { a: '#ff2bd6', b: '#a033ff' },
    spectrum: false,
    glyph: null,
    slabHtml: null,
    recap: spec.recap ?? false,
    steps: Array.from({ length: steps }, (_, step) => `<p>Step ${step + 1}</p>`),
  };
}

/** A deck with one slide per spec. */
export function makeDeck(
  specs: readonly SlideSpec[],
  settings: Partial<DeckSettings> = {},
): DeckData {
  return {
    title: 'Test deck',
    lang: 'en',
    settings: { ...SETTINGS, ...settings },
    slides: specs.map(slideOf),
  };
}

/** A deck whose slides carry the given `id` values, one step each. */
export function deckOf(ids: readonly string[]): DeckData {
  return makeDeck(ids.map((id) => ({ id })));
}
