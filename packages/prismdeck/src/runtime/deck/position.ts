/**
 * Positions in a deck, stepping through them, and the URL hash format: `#/<slide>` for a
 * slide's first step and `#/<slide>/<step>` for its later steps, both one-based.
 */
import { type DeckData, stepCount } from '../../deck-data.ts';

export interface Position {
  /** Zero-based slide index. */
  readonly slide: number;
  /** Zero-based step index within the slide. */
  readonly step: number;
}

const HASH_PREFIX = '#/';
const HASH_SEPARATOR = '/';
/** `#/<slide>` or `#/<slide>/<step>`, each a run of decimal digits. */
const HASH_PATTERN = /^#\/(\d+)(?:\/(\d+))?$/;

/** The position an unknown or malformed hash maps to. */
const START: Position = { slide: 0, step: 0 };

/**
 * Number of step cards of the slide at `slide` (stepCount: the recap card included), or 0
 * when the deck has no such slide.
 */
function stepsOf(deck: DeckData, slide: number): number {
  const data = deck.slides[slide];
  return data === undefined ? 0 : stepCount(data);
}

/** Index of the last step of the slide at `slide`. */
function lastStep(deck: DeckData, slide: number): number {
  return Math.max(stepsOf(deck, slide) - 1, 0);
}

/** Whether `a` and `b` name the same step of the same slide. */
export function samePosition(a: Position, b: Position): boolean {
  return a.slide === b.slide && a.step === b.step;
}

/** Position after `pos`: the next step, else the next slide's first step; null at the end. */
export function next(pos: Position, deck: DeckData): Position | null {
  if (pos.step + 1 < stepsOf(deck, pos.slide)) {
    return { slide: pos.slide, step: pos.step + 1 };
  }
  return pos.slide + 1 < deck.slides.length ? { slide: pos.slide + 1, step: 0 } : null;
}

/**
 * Position before `pos`: the previous step, else the previous slide at its last step; null
 * at the first step of the first slide.
 */
export function prev(pos: Position, deck: DeckData): Position | null {
  if (pos.step > 0) {
    return { slide: pos.slide, step: pos.step - 1 };
  }
  return pos.slide > 0 ? { slide: pos.slide - 1, step: lastStep(deck, pos.slide - 1) } : null;
}

/**
 * Position named by `hash`. An unknown or malformed hash maps to the first slide; a step
 * outside the slide's steps maps to the slide's first step.
 */
export function parseHash(hash: string, deck: DeckData): Position {
  const match = HASH_PATTERN.exec(hash);
  if (match === null) {
    return START;
  }
  const slide = Number(match[1]) - 1;
  if (slide < 0 || slide >= deck.slides.length) {
    return START;
  }
  const step = match[2] === undefined ? 0 : Number(match[2]) - 1;
  return { slide, step: step >= 0 && step < stepsOf(deck, slide) ? step : 0 };
}

/** Hash of `pos`; the first step of a slide is the bare slide number. */
export function toHash(pos: Position): string {
  const base = `${HASH_PREFIX}${pos.slide + 1}`;
  return pos.step === 0 ? base : `${base}${HASH_SEPARATOR}${pos.step + 1}`;
}

/** `pos` moved to the nearest slide and step that `deck` has. Throws for a deck without slides. */
export function clampPosition(pos: Position, deck: DeckData): Position {
  if (deck.slides.length === 0) {
    throw new RangeError('the deck has no slides');
  }
  const slide = Math.min(Math.max(pos.slide, 0), deck.slides.length - 1);
  const step = Math.min(Math.max(pos.step, 0), lastStep(deck, slide));
  return { slide, step };
}

/**
 * The position in `to` that keeps showing the slide at `pos` in `from` after a deck update:
 * the slide with the same `id` (the occurrence nearest `pos.slide` when several share it,
 * the earlier one on a tie), with the step clamped to its steps. When no slide of `to`
 * has the `id`, `pos` clamped to `to`.
 */
export function followSlide(pos: Position, from: DeckData, to: DeckData): Position {
  const id = from.slides[pos.slide]?.id;
  let nearest = -1;
  for (const [index, slide] of to.slides.entries()) {
    if (
      slide.id === id &&
      (nearest < 0 || Math.abs(index - pos.slide) < Math.abs(nearest - pos.slide))
    ) {
      nearest = index;
    }
  }
  return clampPosition(nearest < 0 ? pos : { slide: nearest, step: pos.step }, to);
}

/**
 * Where ← (`prev`) and → (`next`) lead out of the overview entered at `entered`: the
 * previous slide at its last step, or the next slide at its first step; null at either
 * end of the deck.
 */
export function overviewTarget(
  command: 'next' | 'prev',
  entered: Position,
  deck: DeckData,
): Position | null {
  if (command === 'next') {
    return entered.slide + 1 < deck.slides.length ? { slide: entered.slide + 1, step: 0 } : null;
  }
  return entered.slide > 0
    ? { slide: entered.slide - 1, step: lastStep(deck, entered.slide - 1) }
    : null;
}
