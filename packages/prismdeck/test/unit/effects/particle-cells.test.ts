import {
  MAX_PARTICLES,
  PARTICLE_CELL_CSS_PX,
  latticeHash,
  mulDiv,
  particleCount,
  particleGrid,
  pcgHash,
  rankCarried,
  sideRank,
} from '../../../src/runtime/effects/matter/particle-cells.ts';
import { mulberry32 } from '../../../src/runtime/deck/picker.ts';
import { cardFrame } from '../../../src/runtime/stage/space/card-pass.ts';

const U32 = 2n ** 32n;

/** The PCG hash worked out in BigInt, modulo 2^32 at each step. */
function pcgReference(value: bigint): bigint {
  const state = (value * 747_796_405n + 2_891_336_453n) % U32;
  const word = (((state >> ((state >> 28n) + 4n)) ^ state) * 277_803_737n) % U32;
  return (word >> 22n) ^ word;
}

/** The lattice hash of corner (x, y) worked out in BigInt. */
function latticeReference(x: number, y: number): bigint {
  const wrap = (value: number): bigint => ((BigInt(value) % U32) + U32) % U32;
  return pcgReference((wrap(x) + pcgReference(wrap(y))) % U32);
}

test('the cell hash uses integer lattice math', () => {
  // Corners near 20,000 overflow 32 bits in the products: every step must wrap as u32 does.
  for (const [x, y] of [
    [19_999, 20_000],
    [20_000, 20_001],
    [20_017, 19_983],
    [-20_000, 20_000],
    [0, 0],
  ] as const) {
    expect(latticeHash(x, y), `(${x}, ${y})`).toBe(Number(latticeReference(x, y)));
  }
  for (const value of [0, 1, 20_000, 0xff_ff_ff_ff]) {
    expect(pcgHash(value)).toBe(Number(pcgReference(BigInt(value))));
  }
});

test('the particle count does not depend on the device pixel ratio and caps at 200,000', () => {
  const stage = { width: 1920, height: 1080 };
  const cells = [1, 1.25, 1.5].map((density) => {
    const frame = cardFrame(stage, density);
    const grid = particleGrid(frame.target, density);
    expect(grid.spacing).toBe(PARTICLE_CELL_CSS_PX * density);
    return grid.columns * grid.rows;
  });
  const [first = 0] = cells;
  for (const count of cells) {
    expect(Math.abs(count - first) / first).toBeLessThan(0.01);
    expect(particleCount(count, count)).toBe(MAX_PARTICLES);
  }
  expect(particleCount(1234, 4321)).toBe(4321);
});

test('the ranks divide exactly in 32 bits below 2^23 and give every cell one primary', () => {
  const next = mulberry32(7);
  for (let index = 0; index < 1000; index += 1) {
    const n = 1 + Math.floor(next() * (2 ** 23 - 1));
    const k = Math.floor(next() * n);
    const m = Math.floor(next() * 2 ** 23);
    expect(mulDiv(k, m, n)).toBe(Number((BigInt(k) * BigInt(m)) / BigInt(n)));
  }
  const m = 1234;
  const n = 4321;
  const primaries = new Map<number, number>();
  for (let k = 0; k < n; k += 1) {
    const { rank, primary } = sideRank(k, m, n);
    expect(rank).toBeLessThan(m);
    if (primary) {
      primaries.set(rank, (primaries.get(rank) ?? 0) + 1);
    }
  }
  expect(primaries.size).toBe(m);
  expect([...primaries.values()].every((count) => count === 1)).toBe(true);
});

/** The ranks on a side of `m` visible cells that a particle of `n` leaves or lands on. */
function ranksReached(m: number, n: number): Set<number> {
  return new Set(Array.from({ length: n }, (_, k) => sideRank(k, m, n).rank));
}

test('a rank is carried when a particle leaves or lands on it, every rank while the particles suffice', () => {
  for (const [m, n] of [
    [5, 2],
    [7, 7],
    [3, 10],
    [1234, 1000],
    [999, 1],
    [1000, 999],
  ] as const) {
    const reached = ranksReached(m, n);
    const carried = Array.from({ length: m }, (_, rank) => rankCarried(rank, m, n));
    expect(carried, `${m} cells, ${n} particles`).toEqual(
      Array.from({ length: m }, (_, rank) => reached.has(rank)),
    );
  }
  // A full stage of visible cells, thinned to MAX_PARTICLES: as many carried as particles.
  const m = 365_000;
  const reached = ranksReached(m, MAX_PARTICLES);
  let carried = 0;
  for (let rank = 0; rank < m; rank += 1) {
    const isCarried = rankCarried(rank, m, MAX_PARTICLES);
    if (isCarried !== reached.has(rank)) {
      throw new Error(`rank ${rank} of ${m}: carried ${isCarried}`);
    }
    carried += isCarried ? 1 : 0;
  }
  expect(carried).toBe(MAX_PARTICLES);
});
