/**
 * The GPU side of the particles effect that is not the effect's own logic: the Matter block
 * its shaders read at binding 0 of group 0 (`shaders/matter-block.wgsl`), packed by
 * MatterBlock; the bind group layout entries and the usages of its buffers and cell map; the
 * depth the effect layer holds; and the matrices that place a frame's camera and a card
 * target's uv in the deck's world (`stage/space/math.ts`: CSS px, y down, the CSS
 * perspective).
 */
import type { CssSize } from '../../stage/backend.ts';
import { CAMERA_NEAR_W } from '../../stage/constants.ts';
import type { CardFrame, DeckCamera } from '../../stage/space/card-pass.ts';
import {
  type Mat4,
  type MutableVec3,
  type Pose,
  type Vec3,
  inversePoseInto,
  multiply,
  mutablePose,
  poseMatrix,
  rotateVectorInto,
  translation,
} from '../../stage/space/math.ts';

/**
 * The format of an effect's cell map: per texel, the (depart, arrive) of the cell over that
 * part of the card target (`cells.ts`), as 32-bit floats, so the mask compares the values the
 * effect computed, then 1 where a particle carries the cell off the card left and 1 where one
 * carries it onto the card flown to, 0 where none does (`particle-cells.ts` rankCarried).
 */
export const CELL_MAP_FORMAT: GPUTextureFormat = 'rgba32float';

/** Bytes of the Matter block of matter-block.wgsl, padded to its 16-byte alignment. */
export const MATTER_UNIFORM_BYTES = 336;
/** Offsets of the Matter block's members, in 32-bit words, in the order it declares them. */
export const MATTER_AT = {
  viewProjection: 0,
  fromCard: 16,
  toCard: 32,
  cameraRight: 48,
  cameraDown: 52,
  lift: 56,
  wind: 60,
  stage: 64,
  grid: 68,
  steps: 72,
  timing: 76,
  depth: 80,
} as const;

/**
 * The perspective w past which the particles are clipped away: far beyond any card the camera
 * shows. The effect layer's depth runs from CAMERA_NEAR_W (0) to it (1).
 */
const MATTER_FAR_W = 100;

/** The effect layer's depth at MATTER_FAR_W: what it is cleared to where no particle lies. */
export const LAYER_FAR_DEPTH = 1;

/**
 * How much farther than the particles at a pixel a card's surface must lie, in the layer's
 * depth, to be drawn behind them: above the rounding of a 24-bit depth and of the 32-bit floats
 * both sides are worked out in, and far below a CSS px of depth on any stage, so a card the
 * particles lie on (as they lift off or land) stays before them.
 */
const LAYER_DEPTH_TOLERANCE = 1e-6;

/** The scale that takes MATTER_FAR_W to LAYER_FAR_DEPTH (LAYER_DEPTH_TERMS). */
const LAYER_DEPTH_SCALE = LAYER_FAR_DEPTH / (1 - CAMERA_NEAR_W / MATTER_FAR_W);

/**
 * The terms the cards drawn among the layer work its depth out with (`CardEffect.layerDepth`,
 * `stage/webgpu/shaders/card-layer.wgsl` layerDepthOf): the near limit's perspective w, the
 * scale, the tolerance and an unused 0. A point at perspective w lies at depth
 * (1 − near / w) · scale: 0 at CAMERA_NEAR_W and LAYER_FAR_DEPTH at MATTER_FAR_W, as
 * matter-block.wgsl clipOf writes it from the first two (Matter.depth).
 */
export const LAYER_DEPTH_TERMS: Float32Array = Float32Array.of(
  CAMERA_NEAR_W,
  LAYER_DEPTH_SCALE,
  LAYER_DEPTH_TOLERANCE,
  0,
);

/** A storage buffer entry of a program's group, read and written or read only. */
export function storageEntry(
  binding: number,
  readOnly = false,
  visibility: number = GPUShaderStage.COMPUTE,
): GPUBindGroupLayoutEntry {
  return { binding, visibility, buffer: { type: readOnly ? 'read-only-storage' : 'storage' } };
}

/** The Matter block, at binding 0 of each program, seen by the stages in `visibility`. */
export function matterEntry(visibility: number): GPUBindGroupLayoutEntry {
  return {
    binding: 0,
    visibility,
    buffer: { type: 'uniform', minBindingSize: MATTER_UNIFORM_BYTES },
  };
}

/** The usage of a buffer the shaders read and write, and copy out of. */
export function storageUsage(): GPUBufferUsageFlags {
  return GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC;
}

/**
 * The usage of a cell map: written by the preparation, read by the cards' mask, and copied out
 * of (the browser tests read it back).
 */
export function cellMapUsage(): GPUTextureUsageFlags {
  return (
    GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_SRC
  );
}

/** Floats of a 4×4 matrix. */
const MAT4_FLOATS = 16;

/** Scratch space of viewProjection, written by each call, so a frame allocates nothing. */
const centerScratch = new Float32Array(MAT4_FLOATS);
const centeredScratch = new Float32Array(MAT4_FLOATS);
const inverseScratch = new Float32Array(MAT4_FLOATS);
const inversePoseScratch = mutablePose();

/** Canvas CSS px (homogeneous) from the world, through `camera`, into `out`. */
function viewProjection(camera: DeckCamera, out: Mat4): Mat4 {
  const { stage } = camera;
  const centered = multiply(
    camera.projection,
    translation(stage.width / 2, stage.height / 2, 0, centerScratch),
    centeredScratch,
  );
  const inverse = poseMatrix(inversePoseInto(camera.pose, inversePoseScratch), inverseScratch);
  return multiply(centered, inverse, out);
}

/**
 * The world from a card target's uv (its top-left at 0, its bleed included), on the card at
 * `pose` the size of `stage`, whose target lays out `box` of its unit square.
 */
function cardUvMatrix(
  pose: Pose,
  stage: CssSize,
  box: CardFrame['box'],
  out: Mat4 = new Float32Array(MAT4_FLOATS),
): Mat4 {
  const { width, height } = stage;
  // uv -> CSS px about the card's center: through the box, then the card's size.
  const onCard = Float32Array.of(
    box.width * width,
    0,
    0,
    0,
    0,
    box.height * height,
    0,
    0,
    0,
    0,
    1,
    0,
    (box.x - 0.5) * width,
    (box.y - 0.5) * height,
    0,
    1,
  );
  return multiply(poseMatrix(pose), onCard, out);
}

/** The screen's x and y axes in the world. */
const SCREEN_RIGHT: Vec3 = [1, 0, 0];
const SCREEN_DOWN: Vec3 = [0, 1, 0];

/** Writes the 3 components of `v` into `floats` at `at`. */
function writeVec3(floats: Float32Array, at: number, v: Vec3): void {
  floats[at] = v[0];
  floats[at + 1] = v[1];
  floats[at + 2] = v[2];
}

/**
 * The Matter block of the particles effect, packed as matter-block.wgsl lays it out, in one
 * buffer reused move after move: `cards` writes what a move fixes, `camera` what each frame
 * changes, and the effect writes its own members through `floats` and `words` at MATTER_AT.
 */
export class MatterBlock {
  readonly #block = new ArrayBuffer(MATTER_UNIFORM_BYTES);
  readonly floats: Float32Array = new Float32Array(this.#block);
  readonly words: Uint32Array = new Uint32Array(this.#block);
  readonly #matrix = new Float32Array(MAT4_FLOATS);
  /** A screen axis turned into the world, written again for each frame's camera. */
  readonly #axis: MutableVec3 = [0, 0, 0];

  /** Sets both cards' uv matrices, the stage's size (stage.xy) and the depth range. */
  cards(fromPose: Pose, toPose: Pose, stage: CssSize, frame: Pick<CardFrame, 'box'>): void {
    const { floats } = this;
    floats.set(cardUvMatrix(fromPose, stage, frame.box, this.#matrix), MATTER_AT.fromCard);
    floats.set(cardUvMatrix(toPose, stage, frame.box, this.#matrix), MATTER_AT.toCard);
    floats[MATTER_AT.stage] = stage.width;
    floats[MATTER_AT.stage + 1] = stage.height;
    floats[MATTER_AT.depth] = LAYER_DEPTH_TERMS[0] ?? 0;
    floats[MATTER_AT.depth + 1] = LAYER_DEPTH_TERMS[1] ?? 0;
  }

  /**
   * Sets the frame's camera: its view projection and its screen axes in the world, through
   * matrices and vectors kept for it, so a frame allocates nothing.
   */
  camera(camera: DeckCamera): void {
    const { floats } = this;
    const { rotation } = camera.pose;
    floats.set(viewProjection(camera, this.#matrix), MATTER_AT.viewProjection);
    writeVec3(floats, MATTER_AT.cameraRight, rotateVectorInto(rotation, SCREEN_RIGHT, this.#axis));
    writeVec3(floats, MATTER_AT.cameraDown, rotateVectorInto(rotation, SCREEN_DOWN, this.#axis));
  }

  /** Writes the block into `buffer` on `queue`. */
  write(queue: GPUQueue, buffer: GPUBuffer): void {
    queue.writeBuffer(buffer, 0, this.floats);
  }
}
