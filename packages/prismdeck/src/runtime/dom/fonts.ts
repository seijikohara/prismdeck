/**
 * Prefetch of the web font subsets the deck needs. A split font declares its subsets by
 * `unicode-range`, and the browser fetches a subset only once text on screen uses it. Each
 * arriving subset makes HTML in Canvas repaint every drawable element, and the canvas mode
 * waits for fonts still loading before a move, so a slide shown for the first time would
 * wait for its subsets. Loading the subsets for every character of the deck once the first
 * slide shows keeps those waits and repaints out of the presentation.
 */
import type { DeckData } from '../../deck-data.ts';

/** Font size of the load requests; which subsets load does not depend on it. */
const PREFETCH_FONT_SIZE = '16px';

/** Quotes around a family name as `FontFace.family` reports it. */
const FAMILY_QUOTES = /^["']|["']$/g;
/** Separator of a weight range (`100 900`) of a variable face. */
const WEIGHT_RANGE_SEPARATOR = ' ';

/** The face descriptors of a FontFace that select it in a CSS `font` shorthand. */
type FaceDescriptors = Pick<FontFace, 'family' | 'style' | 'weight'>;

/** The text of `html` as the browser would show it, entities decoded and tags removed. */
function htmlText(html: string): string {
  const template = document.createElement('template');
  template.innerHTML = html;
  return template.content.textContent ?? '';
}

/**
 * Every distinct character of the deck title and of every slide's title, glyph, slab and
 * steps, each once, in order of first use.
 */
export function deckCharacters(deck: DeckData): string {
  const texts = [deck.title];
  for (const slide of deck.slides) {
    texts.push(slide.title, slide.glyph ?? '', htmlText(slide.slabHtml ?? ''));
    texts.push(...slide.steps.map(htmlText));
  }
  return [...new Set(texts.join(''))].join('');
}

/**
 * One CSS `font` shorthand per distinct face of `faces` (style, weight and family), for
 * `FontFaceSet.load()`. A weight range (a variable face) is requested at its first weight.
 */
export function fontShorthands(faces: Iterable<FaceDescriptors>): string[] {
  const shorthands = new Set<string>();
  for (const face of faces) {
    const family = face.family.replaceAll(FAMILY_QUOTES, '');
    const weight = face.weight.split(WEIGHT_RANGE_SEPARATOR)[0] ?? face.weight;
    shorthands.add(`${face.style} ${weight} ${PREFETCH_FONT_SIZE} "${family}"`);
  }
  return [...shorthands];
}

/**
 * Loads, in every face of `fonts`, the subsets that cover `text`. Resolves once all have
 * loaded; rejects when one fails.
 */
export async function prefetchFonts(
  fonts: Iterable<FaceDescriptors> & Pick<FontFaceSet, 'load'>,
  text: string,
): Promise<void> {
  await Promise.all(fontShorthands(fonts).map((font) => fonts.load(font, text)));
}
