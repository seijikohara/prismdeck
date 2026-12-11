/**
 * The moves between views, their durations, and the choice of move for a change of
 * position. Page moves change the slide; fixed moves have one fixed purpose each and never
 * take part in the random choice.
 */
import {
  PAGE_MOVE_IDS,
  type DeckData,
  type EffectChoice,
  type PageMoveId,
} from '../../deck-data.ts';
import type { Position } from './position.ts';

export const FIXED_MOVE_IDS: readonly [
  'step-descend',
  'card-flip',
  'grand-tour',
  'overview-enter',
  'overview-leave',
] = ['step-descend', 'card-flip', 'grand-tour', 'overview-enter', 'overview-leave'];

/**
 * The fixed moves: between the step cards of one slide, the change of variant (the card
 * turns over), every move into an `end` slide, and the moves into and out of the overview.
 */
export type FixedMoveId = (typeof FIXED_MOVE_IDS)[number];

export const PAGE_MOVE_DURATION_MS: Readonly<Record<PageMoveId, number>> = {
  particles: 1800,
  'neon-burn': 1500,
  'pixel-disintegrate': 1600,
  'glitch-slit': 1100,
  'page-curl': 1500,
  'liquid-ripple': 1400,
  'scanline-wipe': 1200,
};

/** The grand tour flies out to the overview pose, ... */
export const GRAND_TOUR_OUT_MS = 1400;
/** ... holds the overview pose, ... */
export const GRAND_TOUR_HOLD_MS = 1000;
/** ... and flies in to the `end` slide. */
export const GRAND_TOUR_IN_MS = 1600;

export const FIXED_MOVE_DURATION_MS: Readonly<Record<FixedMoveId, number>> = {
  'step-descend': 1000,
  'card-flip': 1200,
  'grand-tour': GRAND_TOUR_OUT_MS + GRAND_TOUR_HOLD_MS + GRAND_TOUR_IN_MS,
  'overview-enter': 1400,
  'overview-leave': 1600,
};

/** The camera flies the `swoop` arc for the whole `particles` move. */
export const SWOOP_DURATION_MS: number = PAGE_MOVE_DURATION_MS.particles;

/** Whether `value` names a page move. */
export function isPageMoveId(value: unknown): value is PageMoveId {
  return PAGE_MOVE_IDS.some((id) => id === value);
}

/**
 * The move from `from` to `to`, by these rules in order:
 *
 * 1. Within one slide: `step-descend`.
 * 2. Into an `end` slide from any other slide, by → and End alike: `grand-tour`, a fixed
 *    move that never reaches the picker.
 * 3. A jump (`jump`: Home, End, a hash change or a pick from the presenter's slide list or
 *    step strip), to any slide, adjacent or not: the `effect` of the destination slide.
 * 4. Between adjacent slides (→ or ← across a slide boundary, including ← and → out of the
 *    overview): the `effect` of the later of the two slides, so a move and its reverse look
 *    alike.
 * 5. Between slides that are not adjacent: the `effect` of the destination slide, as for a
 *    jump.
 *
 * `random` asks the picker for a page move. Throws a RangeError for a position outside the
 * deck.
 */
export function moveForStep(
  deck: DeckData,
  from: Position,
  to: Position,
  jump = false,
): EffectChoice | 'grand-tour' | 'step-descend' {
  const destination = deck.slides[to.slide];
  const later = deck.slides[Math.max(from.slide, to.slide)];
  if (destination === undefined || later === undefined || deck.slides[from.slide] === undefined) {
    throw new RangeError(`a move from slide ${from.slide} to slide ${to.slide} leaves the deck`);
  }
  if (from.slide === to.slide) {
    return 'step-descend';
  }
  if (destination.layout === 'end') {
    return 'grand-tour';
  }
  const adjacent = Math.abs(from.slide - to.slide) === 1;
  return adjacent && !jump ? later.effect : destination.effect;
}
