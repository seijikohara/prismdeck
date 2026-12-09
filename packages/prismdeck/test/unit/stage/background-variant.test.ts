import { BACKGROUND_IDS, RANDOM_CHOICE, type BackgroundId } from '../../../src/deck-data.ts';
import { mulberry32 } from '../../../src/runtime/deck/picker.ts';
import { resolveBackground } from '../../../src/runtime/stage/background-variant.ts';

/** Seeds enough for a uniform draw over three backgrounds to reach each of them. */
const SEED_COUNT = 64;

test('a background the deck names is drawn whatever the seed', () => {
  for (const id of BACKGROUND_IDS) {
    expect(resolveBackground(id, 0)).toBe(id);
    expect(resolveBackground(id, 2026)).toBe(id);
  }
});

test('random draws one of the backgrounds, the same one for the same seed', () => {
  for (const seed of [0, 7, 2026, 0xff_ff_ff_ff]) {
    const id = resolveBackground(RANDOM_CHOICE, seed);
    expect(BACKGROUND_IDS).toContain(id);
    expect(resolveBackground(RANDOM_CHOICE, seed)).toBe(id);
  }
});

test('random reaches every background over a range of seeds', () => {
  const drawn = new Set(
    Array.from({ length: SEED_COUNT }, (_, seed) => resolveBackground(RANDOM_CHOICE, seed)),
  );
  expect([...drawn].toSorted()).toEqual([...BACKGROUND_IDS].toSorted());
});

/**
 * Seeds whose background under `random` differs from the background the first draw of the
 * page-move generator of the same seed would give, and the background each draws.
 */
const SALTED_DRAWS: readonly (readonly [number, BackgroundId])[] = [
  [0, 'nebula'],
  [1, 'aurora'],
  [2, 'nebula'],
  [4, 'aurora'],
  [7, 'bokeh'],
];

test.each(SALTED_DRAWS)(
  'random with seed %i draws %s, not the first draw of the page-move generator',
  (seed, expected) => {
    const pageMoveDraw = mulberry32(seed)();
    const unsalted = BACKGROUND_IDS[Math.floor(pageMoveDraw * BACKGROUND_IDS.length)];
    expect(resolveBackground(RANDOM_CHOICE, seed)).toBe(expected);
    expect(resolveBackground(RANDOM_CHOICE, seed)).not.toBe(unsalted);
  },
);
