import type { AccentKey } from '../config/define.ts';
import { PRESETS } from '../config/presets.ts';
import type { AccentPair, SlideLayout } from '../deck-data.ts';

/** The spectrum of the `neon` preset, in the order `default` slides take its colors. */
export const SPECTRUM: readonly string[] = PRESETS.neon.colors.spectrum;

/** The `accent` value that gives a slide the full spectrum. */
const SPECTRUM_ACCENT = 'spectrum';

/** A slide's layout and its `accent` key, the input of {@link assignAccents}. */
interface AccentSource {
  readonly layout: SlideLayout;
  readonly accent?: AccentKey;
}

/** A slide's accent pair and whether the slide uses the full spectrum. */
interface AssignedAccent {
  readonly accent: AccentPair;
  readonly spectrum: boolean;
}

function colorAt(spectrum: readonly string[], index: number): string {
  const color = spectrum[index % spectrum.length];
  if (color === undefined) {
    throw new RangeError('the spectrum must hold at least one color');
  }
  return color;
}

/**
 * Assigns each slide its accent (spec §3.4).
 *
 * - `cover` and `end` slides use the full spectrum, with the pair of the first and last colors.
 * - The `default` slides, numbered k = 0, 1, … in order, take `a = spectrum[k mod length]`. Each
 *   `b` is the `a` of the next `default` slide; the last one's `b` is the `a` of the first.
 * - `accent: '#rrggbb'` replaces `a`, and the previous `default` slide's `b` follows it.
 *   `accent: [a, b]` sets both and is not followed. `accent: 'spectrum'` sets the full spectrum.
 * - On a `cover` or `end` slide, a color replaces the first color of the pair and a pair replaces
 *   both; either turns the full spectrum off.
 */
export function assignAccents(
  slides: readonly AccentSource[],
  spectrum: readonly string[] = SPECTRUM,
): AssignedAccent[] {
  const fullSpectrum: AccentPair = {
    a: colorAt(spectrum, 0),
    b: colorAt(spectrum, spectrum.length - 1),
  };
  // The `a` that each `default` slide passes to the previous one's `b`, in order.
  const chain: string[] = [];
  const defaultIndex = new Map<number, number>();
  slides.forEach((slide, index) => {
    if (slide.layout !== 'default') {
      return;
    }
    const k = chain.length;
    defaultIndex.set(index, k);
    const { accent } = slide;
    const followed = typeof accent === 'string' && accent !== SPECTRUM_ACCENT;
    chain.push(followed ? accent : colorAt(spectrum, k));
  });

  return slides.map((slide, index): AssignedAccent => {
    const { accent } = slide;
    if (accent === SPECTRUM_ACCENT) {
      return { accent: fullSpectrum, spectrum: true };
    }
    if (accent !== undefined && typeof accent !== 'string') {
      const [a, b] = accent;
      return { accent: { a, b }, spectrum: false };
    }
    const k = defaultIndex.get(index);
    if (k === undefined) {
      return accent === undefined
        ? { accent: fullSpectrum, spectrum: true }
        : { accent: { a: accent, b: fullSpectrum.b }, spectrum: false };
    }
    return {
      accent: { a: colorAt(chain, k), b: colorAt(chain, k + 1) },
      spectrum: false,
    };
  });
}
