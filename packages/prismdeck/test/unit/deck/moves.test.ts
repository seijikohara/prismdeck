import { PAGE_MOVE_IDS } from '../../../src/deck-data.ts';
import {
  FIXED_MOVE_DURATION_MS,
  FIXED_MOVE_IDS,
  GRAND_TOUR_HOLD_MS,
  GRAND_TOUR_IN_MS,
  GRAND_TOUR_OUT_MS,
  PAGE_MOVE_DURATION_MS,
  SWOOP_DURATION_MS,
  isPageMoveId,
  moveForStep,
} from '../../../src/runtime/deck/moves.ts';
import { makeDeck } from './decks.ts';

// Each slide carries its own effect, so each test tells which slide's effect a move uses.
const deck = makeDeck([
  { layout: 'cover', effect: 'liquid-ripple' },
  { effect: 'neon-burn', steps: 2 },
  { effect: 'page-curl' },
  { effect: 'glitch-slit' },
  { effect: 'pixel-disintegrate' },
  { layout: 'end', effect: 'random' },
]);

test('a move between adjacent slides uses the later slide effect in both directions', () => {
  expect(moveForStep(deck, { slide: 1, step: 1 }, { slide: 2, step: 0 })).toBe('page-curl');
  expect(moveForStep(deck, { slide: 2, step: 0 }, { slide: 1, step: 1 })).toBe('page-curl');
  expect(moveForStep(deck, { slide: 0, step: 0 }, { slide: 1, step: 0 })).toBe('neon-burn');
  expect(moveForStep(deck, { slide: 1, step: 0 }, { slide: 0, step: 0 })).toBe('neon-burn');
});

test('← from slide 3 to slide 2 uses the effect of slide 3', () => {
  expect(moveForStep(deck, { slide: 2, step: 0 }, { slide: 1, step: 1 })).toBe('page-curl');
});

test('Home from slide 5 uses the effect of slide 1', () => {
  expect(moveForStep(deck, { slide: 4, step: 0 }, { slide: 0, step: 0 })).toBe('liquid-ripple');
});

test('a hash jump uses the destination slide effect in either direction', () => {
  expect(moveForStep(deck, { slide: 0, step: 0 }, { slide: 3, step: 0 })).toBe('glitch-slit');
  expect(moveForStep(deck, { slide: 3, step: 0 }, { slide: 0, step: 0 })).toBe('liquid-ripple');
});

test('a jump uses the destination slide effect between adjacent slides too', () => {
  // Home from slide 2, End from the second-to-last slide, and a hash or presenter pick of a
  // neighbor; the move by ← or → between the same slides uses the later slide's effect.
  expect(moveForStep(deck, { slide: 1, step: 0 }, { slide: 0, step: 0 }, true)).toBe(
    'liquid-ripple',
  );
  expect(moveForStep(deck, { slide: 2, step: 0 }, { slide: 1, step: 0 }, true)).toBe('neon-burn');
  expect(moveForStep(deck, { slide: 2, step: 0 }, { slide: 3, step: 0 }, true)).toBe('glitch-slit');
  expect(moveForStep(deck, { slide: 0, step: 0 }, { slide: 3, step: 0 }, true)).toBe('glitch-slit');
  expect(moveForStep(deck, { slide: 2, step: 0 }, { slide: 1, step: 0 }, false)).toBe('page-curl');
});

test('a jump keeps the fixed moves within a slide and into an end slide', () => {
  expect(moveForStep(deck, { slide: 1, step: 1 }, { slide: 1, step: 0 }, true)).toBe(
    'step-descend',
  );
  expect(moveForStep(deck, { slide: 4, step: 0 }, { slide: 5, step: 0 }, true)).toBe('grand-tour');
});

test('a move back out of an end slide uses the end slide effect, the deck effect', () => {
  expect(moveForStep(deck, { slide: 5, step: 0 }, { slide: 4, step: 0 })).toBe('random');
});

test('a jump out of an end slide uses the destination slide effect', () => {
  expect(moveForStep(deck, { slide: 5, step: 0 }, { slide: 0, step: 0 })).toBe('liquid-ripple');
});

test('flies grand-tour into an end slide from the previous slide and from a jump such as End', () => {
  expect(moveForStep(deck, { slide: 4, step: 0 }, { slide: 5, step: 0 })).toBe('grand-tour');
  const end = moveForStep(deck, { slide: 0, step: 0 }, { slide: 5, step: 0 });
  expect(end).toBe('grand-tour');
  // grand-tour is a fixed move, never a pooled page move.
  expect(isPageMoveId(end)).toBe(false);
  const twoEnds = makeDeck([{}, { layout: 'end' }, { layout: 'end' }]);
  expect(moveForStep(twoEnds, { slide: 2, step: 0 }, { slide: 1, step: 0 })).toBe('grand-tour');
});

test('uses step-descend within a slide', () => {
  expect(moveForStep(deck, { slide: 1, step: 0 }, { slide: 1, step: 1 })).toBe('step-descend');
  expect(moveForStep(deck, { slide: 1, step: 1 }, { slide: 1, step: 0 })).toBe('step-descend');
});

test('rejects a position outside the deck', () => {
  expect(() => moveForStep(deck, { slide: 0, step: 0 }, { slide: 6, step: 0 })).toThrow(RangeError);
});

test('durations match the spec', () => {
  expect(PAGE_MOVE_DURATION_MS).toEqual({
    particles: 1800,
    'neon-burn': 1500,
    'pixel-disintegrate': 1600,
    'glitch-slit': 1100,
    'page-curl': 1500,
    'liquid-ripple': 1400,
    'scanline-wipe': 1200,
  });
  expect([GRAND_TOUR_OUT_MS, GRAND_TOUR_HOLD_MS, GRAND_TOUR_IN_MS]).toEqual([1400, 1000, 1600]);
  expect(FIXED_MOVE_DURATION_MS).toEqual({
    'step-descend': 1000,
    'card-flip': 1200,
    'grand-tour': 4000,
    'overview-enter': 1400,
    'overview-leave': 1600,
  });
});

test('the particles move flies the swoop path for its whole duration', () => {
  expect(SWOOP_DURATION_MS).toBe(PAGE_MOVE_DURATION_MS.particles);
});

test('tells page moves from fixed moves and other values', () => {
  expect(PAGE_MOVE_IDS.filter((id) => !isPageMoveId(id))).toEqual([]);
  expect(FIXED_MOVE_IDS).toEqual([
    'step-descend',
    'card-flip',
    'grand-tour',
    'overview-enter',
    'overview-leave',
  ]);
  const others: readonly unknown[] = [...FIXED_MOVE_IDS, 'random', 'shatter', 'swoop', '', null, 1];
  expect(others.filter((value) => isPageMoveId(value))).toEqual([]);
});
