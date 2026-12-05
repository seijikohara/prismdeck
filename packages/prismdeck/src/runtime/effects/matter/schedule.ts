/**
 * When the particles effect does what, as functions of the move's progress alone, so that
 * `?freeze=` and `?seed=` show the same frame every time. Pure: no GPU object.
 *
 * - The simulation runs in fixed steps tied to the progress (stepsAt): each frame advances it
 *   from the steps the frame before reached to the steps of its own progress.
 * - The particles are pulled toward their cells on the card flown to by targetWeight, and set
 *   there exactly where the weight is 1, so the last frame is the card at rest.
 * - The tone cap of the effect layer (`layer.ts`) applies by toneWeight, 0 at both ends, where
 *   the frames are the still frames.
 */
import { flightEnergy, smootherstep } from '../../stage/space/flights.ts';

/**
 * Progress from which targetWeight pulls the particles home: the handover of the view from the
 * card left to the card flown to (`card-pass.ts` liveCardOpacities). Before it, they fly free.
 */
const TARGET_PULL_START = 0.5;

function clamp01(value: number): number {
  return Math.min(Math.max(value, 0), 1);
}

/** The fixed steps of `total` that progress `t` has reached: 0 at 0, all at 1. */
export function stepsAt(t: number, total: number): number {
  return Math.floor(clamp01(t) * total);
}

/**
 * Weight of the particles' cells on the card flown to: 0 up to TARGET_PULL_START, then
 * smootherstep over the rest of the move, exactly 1 at 1, never decreasing.
 */
export function targetWeight(t: number): number {
  return smootherstep(clamp01((t - TARGET_PULL_START) / (1 - TARGET_PULL_START)));
}

/**
 * Weight of the tone cap: the move's energy (`flights.ts` flightEnergy), 0 at both ends with
 * zero slope there, so the compression grows as the particles fly out and fades as they land.
 */
export function toneWeight(t: number): number {
  return flightEnergy(t);
}
