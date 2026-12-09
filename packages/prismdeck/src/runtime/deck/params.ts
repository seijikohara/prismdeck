/**
 * Development URL parameters for screenshots and tests. A parameter with an invalid value
 * reads as absent.
 */
import {
  BACKGROUND_IDS,
  SPACE_IDS,
  STAGE_MODES,
  type BackgroundId,
  type PageMoveId,
  type SpaceId,
  type StageMode,
} from '../../deck-data.ts';
import { isPageMoveId } from './moves.ts';

export interface DevParams {
  /** `?transition=`: forces this page move for every change of slide. */
  readonly transition: PageMoveId | null;
  /** `?freeze=`: holds every move at this progress, from 0 to 1. */
  readonly freeze: number | null;
  /** `?seed=`: seeds the random move and background choices, an unsigned 32-bit integer. */
  readonly seed: number | null;
  /** `?space=`: the arrangement of the slides in space. */
  readonly space: SpaceId | null;
  /** `?bg=`: the background. */
  readonly background: BackgroundId | null;
  /** `?mode=fallback`: shows the static display on a supported browser. */
  readonly forceStatic: boolean;
  /** `?stage=`: the stage layout. */
  readonly stage: StageMode | null;
}

const TRANSITION_PARAM = 'transition';
const FREEZE_PARAM = 'freeze';
const SEED_PARAM = 'seed';
const SPACE_PARAM = 'space';
const BACKGROUND_PARAM = 'bg';
const MODE_PARAM = 'mode';
export const STAGE_PARAM = 'stage';
/** The `?mode=` value that forces the static display. */
const STATIC_MODE_VALUE = 'fallback';

/** Largest seed: the random source works on unsigned 32-bit integers. */
const MAX_SEED = 0xff_ff_ff_ff;
/** A decimal number written out ("0.5", ".5", "1"); `Number()` alone accepts "", "0x1" and "1e-1". */
const DECIMAL = /^(?:\d+(?:\.\d*)?|\.\d+)$/;
const DIGITS = /^\d+$/;

function parseFreeze(value: string | null): number | null {
  if (value === null || !DECIMAL.test(value)) {
    return null;
  }
  const progress = Number(value);
  return progress <= 1 ? progress : null;
}

function parseSeed(value: string | null): number | null {
  if (value === null || !DIGITS.test(value)) {
    return null;
  }
  const seed = Number(value);
  return seed <= MAX_SEED ? seed : null;
}

/** The member of `ids` equal to `value`, or null. */
function oneOf<T extends string>(ids: readonly T[], value: string | null): T | null {
  return ids.find((id) => id === value) ?? null;
}

export function parseDevParams(params: URLSearchParams): DevParams {
  const transition = params.get(TRANSITION_PARAM);
  return {
    transition: isPageMoveId(transition) ? transition : null,
    freeze: parseFreeze(params.get(FREEZE_PARAM)),
    seed: parseSeed(params.get(SEED_PARAM)),
    space: oneOf(SPACE_IDS, params.get(SPACE_PARAM)),
    background: oneOf(BACKGROUND_IDS, params.get(BACKGROUND_PARAM)),
    forceStatic: params.get(MODE_PARAM) === STATIC_MODE_VALUE,
    stage: oneOf(STAGE_MODES, params.get(STAGE_PARAM)),
  };
}
