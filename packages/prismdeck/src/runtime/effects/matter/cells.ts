/**
 * The cells of a page move's effect: the pieces of the page that leave the card the camera
 * leaves and land on the card it flies to, each at times of its own. The live cards' mask
 * (`stage/webgpu/shaders/card-mask.wgsl`, cellOpacity) hides a cell on the card left once it
 * has departed and shows it on the card flown to once it has arrived; in between, the effect
 * layer draws it. A cell that no particle carries off a card or onto it (where an effect caps
 * its particles) fades on that card instead: out after its departure, in up to its arrival.
 * At progress 0 every cell is on the card left, so the first frame is the still frame; at
 * progress 1 every cell is on the card flown to. A cell is never on both cards at once.
 * Pure: no GPU object.
 */
import type { CardMaskSide } from '../../stage/space/card-pass.ts';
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

/**
 * Share of the move over which the departing wave crosses the card: every cell departs within
 * it (`particle-cells.ts` cellTimes).
 */
export const DEPART_SPAN = 0.34;
/** Progress of the first arrival, and the share over which the arriving wave crosses the card. */
export const ARRIVE_FIRST = 0.66;
export const ARRIVE_SPAN = 0.34;

/**
 * The share of the move over which a cell that no particle carries fades: out on the card left
 * from its departure, in on the card flown to up to its arrival. Half the time between the
 * last departure and the first arrival, so a cell that fades is never on both cards at once.
 * `stage/webgpu/shaders/card-mask.wgsl` holds the same value.
 */
export const UNCARRIED_FADE_SPAN: number = (ARRIVE_FIRST - DEPART_SPAN) / 2;

/** A cell as the face of one live card reads it from the cell map. */
export interface CellOnCard {
  /** The card: the card left ('from') or the card flown to ('to'). */
  readonly side: CardMaskSide;
  readonly depart: number;
  readonly arrive: number;
  /** Whether a particle carries the cell off this card ('from') or onto it ('to'). */
  readonly carried: boolean;
}

/** `value` clamped to 0..1. */
function unit(value: number): number {
  return Math.min(Math.max(value, 0), 1);
}

/**
 * How much of `cell` its card shows at progress `t`, 0..1. A carried cell shows in full or not
 * at all: on the card left up to its departure, on the card flown to from its arrival. A cell
 * that no particle carries fades over UNCARRIED_FADE_SPAN: out on the card left from its
 * departure, in on the card flown to up to its arrival. card-mask.wgsl cellOpacity mirrors it.
 */
export function cellOpacity(cell: CellOnCard, t: number): number {
  const { depart, arrive } = cell;
  if (cell.side === 'from') {
    if (cell.carried) {
      return t <= depart && t < arrive ? 1 : 0;
    }
    return unit(1 - (t - depart) / UNCARRIED_FADE_SPAN);
  }
  if (cell.carried) {
    return t >= arrive ? 1 : 0;
  }
  return unit(1 - (arrive - t) / UNCARRIED_FADE_SPAN);
}
