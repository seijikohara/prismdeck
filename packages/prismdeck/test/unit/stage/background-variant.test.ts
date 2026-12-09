import { BACKGROUND_IDS, PAGE_MOVE_IDS, RANDOM_CHOICE } from '../../../src/deck-data.ts';
import { createPicker, mulberry32 } from '../../../src/runtime/deck/picker.ts';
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

test('drawing the background leaves the page moves of the same seed unchanged', () => {
  const seed = 2026;
  const before = createPicker(PAGE_MOVE_IDS, mulberry32(seed));
  const expected = Array.from({ length: 20 }, () => before.pick());

  const moves = mulberry32(seed);
  resolveBackground(RANDOM_CHOICE, seed);
  const after = createPicker(PAGE_MOVE_IDS, moves);
  expect(Array.from({ length: 20 }, () => after.pick())).toEqual(expected);
});
