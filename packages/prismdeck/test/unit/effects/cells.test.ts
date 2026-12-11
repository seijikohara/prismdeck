import {
  UNCARRIED_FADE_SPAN,
  cellGrid,
  cellOpacity,
  seedBits,
} from '../../../src/runtime/effects/matter/cells.ts';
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
/** Progress values from 0 to 1, both ends exact. */
const PROGRESS = Array.from({ length: 201 }, (_, index) => index / 200);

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

/** cellOpacity of a cell that departs at 0.2 and arrives at 0.8, on `side`. */
function opacityAt(side: 'from' | 'to', carried: boolean, t: number): number {
  return cellOpacity({ side, depart: 0.2, arrive: 0.8, carried }, t);
}

test('a carried cell shows in full on one card; one that no particle carries fades out, then in', () => {
  // Carried: on the card left up to its departure, on the card flown to from its arrival.
  expect([0, 0.2, 0.2001, 0.5].map((t) => opacityAt('from', true, t))).toEqual([1, 1, 0, 0]);
  expect([0.5, 0.7999, 0.8, 1].map((t) => opacityAt('to', true, t))).toEqual([0, 0, 1, 1]);
  // Not carried: out over UNCARRIED_FADE_SPAN from its departure, in over it up to its arrival.
  expect(opacityAt('from', false, 0.2)).toBe(1);
  expect(opacityAt('from', false, 0.2 + UNCARRIED_FADE_SPAN / 2)).toBeCloseTo(0.5, 12);
  expect(opacityAt('from', false, 0.2 + UNCARRIED_FADE_SPAN)).toBeCloseTo(0, 12);
  expect(opacityAt('from', false, 0.5)).toBe(0);
  expect(opacityAt('to', false, 0.5)).toBe(0);
  expect(opacityAt('to', false, 0.8 - UNCARRIED_FADE_SPAN)).toBeCloseTo(0, 12);
  expect(opacityAt('to', false, 0.8 - UNCARRIED_FADE_SPAN / 2)).toBeCloseTo(0.5, 12);
  expect(opacityAt('to', false, 0.8)).toBe(1);
});

test('every cell shows on the card left at 0 and on the card flown to at 1, never on both at once', () => {
  const grid = particleGrid(FRAME.target, 1.5);
  const { depart, arrive } = cellTimes(grid, 0.25);
  const failures: string[] = [];
  // Every 97th cell: the waves reach every part of the card.
  for (let cell = 0; cell < grid.columns * grid.rows; cell += 97) {
    for (const carried of [true, false]) {
      const times = { depart: depart[cell] ?? 0, arrive: arrive[cell] ?? 1, carried };
      const from = (t: number): number => cellOpacity({ side: 'from', ...times }, t);
      const to = (t: number): number => cellOpacity({ side: 'to', ...times }, t);
      const ends = [from(0), to(0), from(1), to(1)];
      if (ends.join() !== '1,0,0,1') {
        failures.push(`cell ${cell} (carried ${carried}): ${ends.join()}`);
      }
      for (const t of PROGRESS) {
        if (from(t) > 0 && to(t) > 0) {
          failures.push(`cell ${cell} (carried ${carried}) on both cards at ${t}`);
        }
      }
    }
  }
  expect(failures).toEqual([]);
});
