/**
 * The cells of the particles effect (`particles.ts`), pure: no GPU object.
 * `shaders/matter-common.wgsl` and `shaders/particles-prepare.wgsl` mirror each function below
 * that names them, with the same constants, and `stage/webgpu/shaders/shared.wgsl` holds the
 * integer hashes (pcgHash, latticeHash) the WGSL side shares.
 *
 * A grid (particleGrid) splits a card target, its bleed included, into columns × rows cells
 * of equal size, PARTICLE_CELL_CSS_PX CSS px on a side whatever the target's density, so the
 * particle count does not follow the device pixel ratio. Each cell leaves the card left and
 * lands on the card flown to at times of its own (cellTimes): two waves sweep the card from
 * its left edge to its right, slanted a little down and frayed by noise, the one that lifts
 * the cells off over the first DEPART_SPAN of the move, the one that lands them over its last
 * ARRIVE_SPAN.
 *
 * Particle k of n moves from the source rank and to the destination rank that sideRank gives
 * it among the visible cells of each page, listed column by column: every visible cell of
 * both pages has a particle while n = max(visible cells) fits MAX_PARTICLES; past it the
 * ranks thin out (particleCount), and a cell of a rank that no particle leaves or lands on
 * (rankCarried) fades on its card (`cells.ts` cellOpacity) as the cells around it move.
 *
 * The noise hashes its lattice corners and the cells in 32-bit integers, which the GPU
 * computes exactly as here; the rest is smooth in its inputs, so the GPU's 32-bit floats stray
 * from these doubles by rounding alone. Each wave of each move reads a noise of its own by
 * salting the lattice hash with the wave and the seed, not by moving where it reads, so the
 * noise is read near its origin, where 32-bit floats keep their precision.
 */
import type { TexelSize } from '../../stage/texels.ts';
import { type CellGrid, type CellTimes, cellGrid, seedBits } from './cells.ts';

/** Most particles a move flies. */
export const MAX_PARTICLES = 200_000;

/**
 * A cell's side in CSS px of the stage: a 1920×1080 stage has about 730,000 cells, its bleed
 * included, at any density.
 */
export const PARTICLE_CELL_CSS_PX = 2;

/**
 * Most cells a grid has: mulDiv is exact below 2^23 visible cells, and the columns and rows
 * rounded up stay below that from here.
 */
const MAX_GRID_CELLS: number = 2 ** 22;

/** Share of the move over which the departing wave crosses the card. */
export const DEPART_SPAN = 0.34;
/** Progress of the first arrival, and the share over which the arriving wave crosses the card. */
export const ARRIVE_FIRST = 0.66;
export const ARRIVE_SPAN = 0.34;
/** The wave's front at a cell: WAVE_START + WAVE_ACROSS · u + WAVE_SLANT · v. */
export const WAVE_START = 0.06;
export const WAVE_ACROSS = 0.74;
export const WAVE_SLANT = 0.14;
/** How far the noise frays the front, and how far each cell strays from it at random. */
export const WAVE_RAGGED = 0.6;
export const WAVE_JITTER = 0.1;
/** The fraying noise's scale: its lattice cells per height of the grid. */
export const WAVE_NOISE_SCALE = 2.4;
/** The departing wave's and the arriving wave's salt, and the cells' stride in the hash. */
const DEPART_SALT = 1;
const ARRIVE_SALT = 2;
const WAVE_JITTER_STRIDE = 7;

/**
 * The constants of the PCG hash (`shared.wgsl` pcgHash): PCG_DEFAULT_MULTIPLIER_32,
 * PCG_DEFAULT_INCREMENT_32 and the multiplier of pcg_output_rxs_m_xs_32_32 of the PCG library
 * by Melissa O'Neill, https://github.com/imneme/pcg-c (Apache License 2.0 or MIT License).
 */
const PCG_MULTIPLIER = 747_796_405;
const PCG_INCREMENT = 2_891_336_453;
const PCG_OUTPUT_MULTIPLIER = 277_803_737;
/** The shifts of the PCG output permutation. */
const PCG_SELECT_SHIFT = 28;
const PCG_SHIFT_BASE = 4;
const PCG_FINAL_SHIFT = 22;
/** The largest unsigned 32-bit integer, which pcgUnit divides by. */
const U32_MAX = 0xff_ff_ff_ff;
/** Octaves of the fraying noise, each turned and stretched by `shared.wgsl` OCTAVE. */
const FBM_OCTAVES = 4;
const FBM_GAIN = 0.5;
/** `shared.wgsl` OCTAVE, column-major: (x, y) -> (1.6x − 1.2y, 1.2x + 1.6y). */
const OCTAVE_COS = 1.6;
const OCTAVE_SIN = 1.2;

/** The particle grid of a card target of `density` texels per CSS px (cellGrid). */
export function particleGrid(target: TexelSize, density: number): CellGrid {
  return cellGrid(target, density, PARTICLE_CELL_CSS_PX, MAX_GRID_CELLS);
}

/** `shared.wgsl` pcgHash: an unsigned 32-bit integer to another, in u32 arithmetic. */
export function pcgHash(value: number): number {
  const state = (Math.imul(value >>> 0, PCG_MULTIPLIER) + PCG_INCREMENT) >>> 0;
  const shift = (state >>> PCG_SELECT_SHIFT) + PCG_SHIFT_BASE;
  const word = Math.imul(((state >>> shift) ^ state) >>> 0, PCG_OUTPUT_MULTIPLIER) >>> 0;
  return ((word >>> PCG_FINAL_SHIFT) ^ word) >>> 0;
}

/** `shared.wgsl` pcgUnit: an unsigned 32-bit integer to [0, 1]. */
function pcgUnit(value: number): number {
  return pcgHash(value) / U32_MAX;
}

/**
 * `shared.wgsl` latticeHash: the hash of the whole lattice corner (x, y), its coordinates
 * taken as u32 bit patterns and combined as pcgHash(x + pcgHash(y)), every step in u32.
 */
export function latticeHash(x: number, y: number): number {
  return pcgHash(((x | 0) + pcgHash(y | 0)) >>> 0);
}

/**
 * The dot product of the gradient at lattice corner (cx, cy) of the noise of `salt` with the
 * offset (dx, dy).
 */
function corner(cx: number, cy: number, dx: number, dy: number, salt: number): number {
  const key = pcgHash((latticeHash(cx, cy) ^ salt) >>> 0);
  return (pcgUnit(key) * 2 - 1) * dx + (pcgUnit(pcgHash(key)) * 2 - 1) * dy;
}

/** matter-common.wgsl noise2: gradient noise of `salt`, about −1..1. */
function noise2(x: number, y: number, salt: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
  const uy = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
  const a = corner(ix, iy, fx, fy, salt);
  const b = corner(ix + 1, iy, fx - 1, fy, salt);
  const c = corner(ix, iy + 1, fx, fy - 1, salt);
  const d = corner(ix + 1, iy + 1, fx - 1, fy - 1, salt);
  const bottom = a + (b - a) * ux;
  const top = c + (d - c) * ux;
  return 2 * (bottom + (top - bottom) * uy);
}

/** matter-common.wgsl fbm2: fractal noise of `salt`, about 0..1, centered on 0.5. */
function fbm2(startX: number, startY: number, salt: number): number {
  let x = startX;
  let y = startY;
  let sum = 0;
  let amplitude = FBM_GAIN;
  for (let octave = 0; octave < FBM_OCTAVES; octave += 1) {
    sum += amplitude * noise2(x, y, salt);
    [x, y] = [OCTAVE_COS * x - OCTAVE_SIN * y, OCTAVE_SIN * x + OCTAVE_COS * y];
    amplitude *= FBM_GAIN;
  }
  return 0.5 + 0.5 * sum;
}

/**
 * matter-common.wgsl wave: where `cell` lies on the wave of `salt` that sweeps the card, 0
 * first, 1 last.
 */
function wave(grid: CellGrid, cell: number, salt: number, bits: number): number {
  const column = (cell % grid.columns) + 0.5;
  const row = Math.floor(cell / grid.columns) + 0.5;
  const front = WAVE_START + (column / grid.columns) * WAVE_ACROSS + (row / grid.rows) * WAVE_SLANT;
  const noise = pcgHash((bits + salt) >>> 0);
  const ragged =
    fbm2((column / grid.rows) * WAVE_NOISE_SCALE, (row / grid.rows) * WAVE_NOISE_SCALE, noise) -
    0.5;
  const jitter = pcgUnit((cell * WAVE_JITTER_STRIDE + salt + bits) >>> 0) - 0.5;
  return Math.min(Math.max(front + WAVE_RAGGED * ragged + WAVE_JITTER * jitter, 0), 1);
}

/**
 * The times every cell of `grid` leaves the card left and lands on the card flown to, in the
 * move of `seed`: each departs within the first DEPART_SPAN and arrives from ARRIVE_FIRST on,
 * so a cell is in flight for at least ARRIVE_FIRST − DEPART_SPAN of the move. The CPU
 * reference of matter-common.wgsl cellTimes, which writes them into the cell map.
 */
export function cellTimes(grid: CellGrid, seed: number): CellTimes {
  const cells = grid.columns * grid.rows;
  const depart = new Float64Array(cells);
  const arrive = new Float64Array(cells);
  const bits = seedBits(seed);
  for (let cell = 0; cell < cells; cell += 1) {
    depart[cell] = DEPART_SPAN * wave(grid, cell, DEPART_SALT, bits);
    arrive[cell] = Math.min(ARRIVE_FIRST + ARRIVE_SPAN * wave(grid, cell, ARRIVE_SALT, bits), 1);
  }
  return { depart, arrive };
}

/**
 * The particles of a move between pages of `sourceCells` and `destinationCells` visible
 * cells: one for each visible cell of the page with more of them, at most MAX_PARTICLES.
 * particles-prepare.wgsl scanLines mirrors it.
 */
export function particleCount(sourceCells: number, destinationCells: number): number {
  return Math.min(Math.max(sourceCells, destinationCells), MAX_PARTICLES);
}

/** Bits of the long division of mulDiv: one byte at a time. */
const BYTE_BITS = 8;
const BYTE_MASK = 0xff;
/** The top bits of k, below 2^7 for k below 2^23, which mulDiv divides first. */
const HIGH_SHIFT = 16;

/**
 * floor(k · m / n) in unsigned 32-bit arithmetic without overflow, for k, m, n below 2^23
 * (long division, a byte of k at a time). particles-prepare.wgsl mulDiv mirrors it.
 */
export function mulDiv(k: number, m: number, n: number): number {
  const high = k >>> HIGH_SHIFT;
  const middle = (k >>> BYTE_BITS) & BYTE_MASK;
  const low = k & BYTE_MASK;
  let x = (high * m) >>> 0;
  let quotient = Math.floor(x / n);
  let remainder = x % n;
  x = ((remainder << BYTE_BITS) >>> 0) + middle * m;
  quotient = ((quotient << BYTE_BITS) >>> 0) + Math.floor(x / n);
  remainder = x % n;
  x = ((remainder << BYTE_BITS) >>> 0) + low * m;
  quotient = ((quotient << BYTE_BITS) >>> 0) + Math.floor(x / n);
  return quotient >>> 0;
}

/**
 * The rank on a side of `m` visible cells of particle `k` of `n`, and whether `k` is the
 * first particle of that rank: only a primary shows the cell as it lifts off or lands, the
 * others fade in after they lift off and out as they land. particles-prepare.wgsl sideRank
 * mirrors it.
 */
export function sideRank(
  k: number,
  m: number,
  n: number,
): { readonly rank: number; readonly primary: boolean } {
  if (m === n) {
    return { rank: k, primary: true };
  }
  const rank = mulDiv(k, m, n);
  return { rank, primary: k === 0 || mulDiv(k - 1, m, n) !== rank };
}

/**
 * Whether a particle of `n` leaves or lands on rank `rank` of a side of `m` visible cells
 * (sideRank): every rank while m ≤ n; past it, the ranks k · m / n of the particles k alone.
 * particles-prepare.wgsl rankCarried mirrors it, for m and n below 2^23 (mulDiv).
 */
export function rankCarried(rank: number, m: number, n: number): boolean {
  if (m <= n) {
    return true;
  }
  // The first particle at or past the rank is floor(rank · n / m) or the one after it.
  const k = mulDiv(rank, n, m);
  if (mulDiv(k, m, n) === rank) {
    return true;
  }
  return k + 1 < n && mulDiv(k + 1, m, n) === rank;
}
