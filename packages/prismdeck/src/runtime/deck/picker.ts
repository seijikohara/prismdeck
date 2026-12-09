/**
 * The random choice of page moves: uniform over the pool except the previous page move,
 * so one move never runs twice in a row while the pool offers another.
 */
import type { DeckSettings, PageMoveId } from '../../deck-data.ts';

/** Increment of the Mulberry32 state. */
const MULBERRY32_INCREMENT = 0x6d_2b_79_f5;
/** 2^32: maps an unsigned 32-bit integer to [0, 1). */
const UINT32_RANGE = 0x1_00_00_00_00;

/**
 * Mulberry32, a small seeded generator of numbers in [0, 1). The seed is taken modulo
 * 2^32, so equal seeds give equal sequences.
 */
export function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + MULBERRY32_INCREMENT) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / UINT32_RANGE;
  };
}

export interface Picker {
  /** Picks a page move other than `last` (unless the pool has no other) and records it. */
  pick(): PageMoveId;
  /** Records a page move that ran without `pick()`, set by a slide's `effect` or `?transition=`. */
  record(move: PageMoveId): void;
  /** The previous page move, or null before the first. Fixed moves never count. */
  readonly last: PageMoveId | null;
}

/** Index in 0..count-1 from a number in [0, 1); safe against a source that returns 1. */
export function indexFrom(random: number, count: number): number {
  return Math.min(Math.floor(random * count), count - 1);
}

/** A picker over `pool` driven by `rng`. Throws a RangeError for an empty pool. */
export function createPicker(pool: readonly PageMoveId[], rng: () => number): Picker {
  if (pool.length === 0) {
    throw new RangeError('the page move pool is empty');
  }
  let last: PageMoveId | null = null;
  return {
    pick(): PageMoveId {
      const others = pool.filter((move) => move !== last);
      const candidates = others.length > 0 ? others : pool;
      const move = candidates[indexFrom(rng(), candidates.length)] ?? pool[0];
      if (move === undefined) {
        throw new RangeError('the page move pool is empty');
      }
      last = move;
      return move;
    },
    record(move: PageMoveId): void {
      last = move;
    },
    get last(): PageMoveId | null {
      return last;
    },
  };
}

/** The seed of the picker: the deck's `seed` when set, else one random 32-bit value. */
export function initialSeed(
  settings: DeckSettings,
  crypto: Pick<Crypto, 'getRandomValues'>,
): number {
  if (settings.seed !== null) {
    return settings.seed;
  }
  const [value = 0] = crypto.getRandomValues(new Uint32Array(1));
  return value;
}
