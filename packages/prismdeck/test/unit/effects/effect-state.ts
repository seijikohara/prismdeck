/**
 * The state of a particles move on fake GPU objects, for the effect's and the host's tests:
 * two card targets of a small stage, the cards one stage width apart, and a camera that
 * slides from one to the other.
 */
import type { EffectState, Target } from '../../../src/runtime/stage/backend.ts';
import { cardFrame } from '../../../src/runtime/stage/space/card-pass.ts';
import { NO_TURN, type Pose, lerpPose } from '../../../src/runtime/stage/space/math.ts';
import type { Gpu } from '../../../src/runtime/stage/webgpu/device.ts';

/** A small stage, so the grid stays small. */
const SMALL_STAGE = { width: 64, height: 36 };
/** Texels per CSS px of the card targets. */
export const SMALL_DENSITY = 1;

const FROM_POSE: Pose = { position: [0, 0, 0], rotation: NO_TURN, scale: 1 };
const TO_POSE: Pose = { position: [SMALL_STAGE.width * 2, 0, 0], rotation: NO_TURN, scale: 1 };

/** A card target of `gpu` laid out for the small stage, labeled `label`. */
function target(gpu: Gpu, label: string): Target {
  const frame = cardFrame(SMALL_STAGE, SMALL_DENSITY);
  const texture = gpu.device.createTexture({
    label,
    size: [frame.target.width, frame.target.height],
    format: 'rgba8unorm',
    usage: 0,
  });
  return { texture, ...frame.target };
}

/** The state of a particles move of `seed` between two card targets of `gpu`. */
export function effectState(gpu: Gpu, seed = 0.25): EffectState {
  return {
    id: 'particles',
    from: target(gpu, 'card from'),
    to: target(gpu, 'card to'),
    fromPose: FROM_POSE,
    toPose: TO_POSE,
    camera: (t) => lerpPose(FROM_POSE, TO_POSE, t),
    frame: cardFrame(SMALL_STAGE, SMALL_DENSITY),
    stage: SMALL_STAGE,
    seed,
  };
}
