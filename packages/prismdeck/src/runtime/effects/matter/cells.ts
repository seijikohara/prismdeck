/**
 * The cells of a page move's effect: the pieces of the page that leave the card the camera
 * leaves and land on the card it flies to, each at times of its own. The live cards' mask
 * (`stage/webgpu/shaders/card-mask.wgsl`) hides a cell on the card left once it has departed
 * and shows it on the card flown to once it has arrived; in between, the effect layer draws
 * it. At progress 0 every cell is on the card left, so the first frame is the still frame; at
 * progress 1 every cell is on the card flown to. A cell is never on both cards at once.
 * Pure: no GPU object.
 */
import type { TexelSize } from '../../stage/texels.ts';

/** Seeds (in [0, 1)) as 32-bit integers (seedBits). */
const SEED_RANGE = 2 ** 32;

/** A move's seed, in [0, 1), as an unsigned 32-bit integer that the cells' hash takes. */
export function seedBits(seed: number): number {
  return Math.floor(seed * SEED_RANGE) >>> 0;
}

/**
 * A grid of a card target, its bleed included: columns × rows equal cells, each
 * `target.width / columns` by `target.height / rows` texels (at most `spacing`), so a cell map
 * of columns × rows texels spans the target; cell = row × columns + column.
 */
export interface CellGrid {
  /** A cell's side in texels, before the last column and row are cut to fit. */
  readonly spacing: number;
  readonly columns: number;
  readonly rows: number;
}

/**
 * The grid of a card target of `density` texels per CSS px whose cells are `cellCssPx` CSS px
 * on a side, whatever the density; past `maxCells` cells, the spacing grows to keep within
 * about that many.
 */
export function cellGrid(
  target: TexelSize,
  density: number,
  cellCssPx: number,
  maxCells: number,
): CellGrid {
  const least = Math.sqrt((target.width * target.height) / maxCells);
  const spacing = Math.max(cellCssPx * density, least);
  return {
    spacing,
    columns: Math.max(1, Math.ceil(target.width / spacing)),
    rows: Math.max(1, Math.ceil(target.height / spacing)),
  };
}

/**
 * The times (0..1 of the move's progress) every cell of a grid leaves the card left and lands
 * on the card flown to, indexed by cell.
 */
export interface CellTimes {
  readonly depart: Float64Array;
  readonly arrive: Float64Array;
}
