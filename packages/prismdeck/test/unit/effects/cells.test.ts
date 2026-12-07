import { cellGrid, seedBits } from '../../../src/runtime/effects/matter/cells.ts';
import {
  ARRIVE_FIRST,
  ARRIVE_SPAN,
  DEPART_SPAN,
  cellTimes,
  particleGrid,
} from '../../../src/runtime/effects/matter/particle-cells.ts';
import { cardFrame } from '../../../src/runtime/stage/space/card-pass.ts';

const STAGE = { width: 1920, height: 1080 };
/** The card frame of the 1920×1080 stage at density 1.5 (a device pixel ratio of 2). */
const FRAME = cardFrame(STAGE, 1.5);
const SEEDS = [0, 0.25, 0.999_999];

test('cell times are valid and ordered: every cell departs in [0, 0.34] and arrives in [0.66, 1]', () => {
  const grid = particleGrid(FRAME.target, 1.5);
  const cells = grid.columns * grid.rows;
  for (const seed of SEEDS) {
    const { depart, arrive } = cellTimes(grid, seed);
    expect(depart).toHaveLength(cells);
    expect(arrive).toHaveLength(cells);
    let invalid = 0;
    for (let cell = 0; cell < cells; cell += 1) {
      const leaves = depart[cell] ?? Number.NaN;
      const lands = arrive[cell] ?? Number.NaN;
      const valid =
        leaves >= 0 &&
        leaves <= DEPART_SPAN &&
        lands >= ARRIVE_FIRST &&
        lands <= ARRIVE_FIRST + ARRIVE_SPAN &&
        lands <= 1 &&
        leaves < lands;
      if (!valid) {
        invalid += 1;
      }
    }
    expect(invalid, `seed ${seed}`).toBe(0);
  }
});

test('the waves sweep the card from left to right, differently for each seed', () => {
  const grid = particleGrid(FRAME.target, 1.5);
  const { depart, arrive } = cellTimes(grid, 0.25);
  const middle = Math.floor(grid.rows / 2) * grid.columns;
  const last = middle + grid.columns - 1;
  expect(depart[middle]).toBeLessThan(depart[last] ?? 0);
  expect(arrive[middle]).toBeLessThan(arrive[last] ?? 0);
  const other = cellTimes(grid, 0.5);
  const cell = middle + Math.floor(grid.columns / 2);
  expect(other.depart[cell]).not.toBe(depart[cell]);
});

test('a grid splits a target into equal cells of a side in CSS px, the last ones cut', () => {
  const grid = cellGrid(FRAME.target, 1.5, 2, 2 ** 22);
  expect(grid.spacing).toBe(3);
  expect(grid.columns).toBe(Math.ceil(FRAME.target.width / 3));
  expect(grid.rows).toBe(Math.ceil(FRAME.target.height / 3));
  const tight = cellGrid(FRAME.target, 1.5, 2, 10_000);
  expect(tight.spacing).toBeCloseTo(
    Math.sqrt((FRAME.target.width * FRAME.target.height) / 10_000),
    12,
  );
});

test('a seed in [0, 1) maps to an unsigned 32-bit integer', () => {
  expect(seedBits(0)).toBe(0);
  expect(seedBits(0.5)).toBe(2 ** 31);
  expect(seedBits(0.999_999_999_9)).toBeLessThan(2 ** 32);
});
