/**
 * BackgroundPass: the animated background of the stage. One fullscreen fragment shader per
 * background (`shaders/bg-*.wgsl` after `shaders/shared.wgsl` and `shaders/bg-common.wgsl`),
 * colored by the slide's accent and capped in brightness. It covers the whole target of its
 * pass with opaque pixels. The stage draws it into its half-resolution background target, an
 * 'ldr' target, the one format whose pipeline the backend builds: a draw into any other format
 * throws. Each draw writes its frame block in place and pushes it to the frame's ring
 * (`uniforms.ts`); the spectrum and the cap, which never change, sit in a buffer of their own,
 * written once.
 */
import { PRESETS } from '../../../config/presets.ts';
import type { BackgroundId } from '../../../deck-data.ts';
import { type AccentUniforms, SPECTRUM_COLORS } from '../accent-uniforms.ts';
import type { PointerPosition } from '../background-motion.ts';
import { luminanceUnderDither } from '../color.ts';
import { BACKGROUND_MAX_LUMINANCE } from '../constants.ts';
import type { TexelSize } from '../texels.ts';
import { FULLSCREEN_VERTICES } from './common.ts';
import {
  type PipelineCache,
  type PipelineKey,
  type StageProgram,
  keyPerFormat,
} from './pipelines.ts';
import AURORA from './shaders/bg-aurora.wgsl?raw';
import BOKEH from './shaders/bg-bokeh.wgsl?raw';
import COMMON from './shaders/bg-common.wgsl?raw';
import NEBULA from './shaders/bg-nebula.wgsl?raw';
import FULLSCREEN from './shaders/fullscreen.wgsl?raw';
import SHARED from './shaders/shared.wgsl?raw';
import { LDR_FORMAT } from './textures.ts';
import type { UniformRing } from './uniforms.ts';

/**
 * How far an encoded channel of a background pixel can rise above what the shader computes:
 * one 8-bit code value. The dither moves a channel by up to half of one, and the rgba8unorm
 * store rounds by up to half of one more.
 */
export const BACKGROUND_DITHER: number = 1 / 255;

/**
 * The luminance the shader scales its cap to: low enough that no stored pixel, dither and
 * rounding included, exceeds BACKGROUND_MAX_LUMINANCE.
 */
export const BACKGROUND_EMIT_LUMINANCE: number = luminanceUnderDither(
  BACKGROUND_MAX_LUMINANCE,
  BACKGROUND_DITHER,
);

const FLOAT_BYTES = Float32Array.BYTES_PER_ELEMENT;
/** Bytes of the BackgroundFrame uniform block of bg-common.wgsl. */
export const BACKGROUND_FRAME_BYTES = 48;
/** Offsets of the frame block's members, in floats. */
const FRAME_AT = {
  width: 0,
  height: 1,
  pointerX: 2,
  pointerY: 3,
  colorA: 4,
  time: 7,
  colorB: 8,
  spectrumMix: 11,
} as const;

const SPECTRUM_SIZE = PRESETS.neon.colors.spectrum.length;
/** Floats of one spectrum color in the BackgroundSteady block: a vec4f per color. */
const SPECTRUM_STRIDE = 4;
/** Offset of `maxLuminance` in the BackgroundSteady block, in floats: after the spectrum. */
const MAX_LUMINANCE_AT = SPECTRUM_STRIDE * SPECTRUM_SIZE;
/** Uniform blocks are sized in multiples of 16 bytes. */
const UNIFORM_BLOCK_ALIGNMENT = 16;
/** Bytes of the BackgroundSteady uniform block of bg-common.wgsl. */
export const BACKGROUND_STEADY_BYTES: number =
  Math.ceil(((MAX_LUMINANCE_AT + 1) * FLOAT_BYTES) / UNIFORM_BLOCK_ALIGNMENT) *
  UNIFORM_BLOCK_ALIGNMENT;

const MS_PER_SECOND = 1000;

const VARIANT_SHADERS: Readonly<Record<BackgroundId, string>> = {
  aurora: AURORA,
  nebula: NEBULA,
  bokeh: BOKEH,
};

/**
 * The program of background `id`: the fullscreen triangle, the chunk shared with the
 * transitions, the shared head and the variant.
 */
function backgroundProgram(id: BackgroundId): StageProgram {
  return {
    label: `background ${id}`,
    code: [
      FULLSCREEN,
      `const SPECTRUM_SIZE: u32 = ${SPECTRUM_SIZE}u;`,
      SHARED,
      COMMON,
      VARIANT_SHADERS[id],
    ].join('\n'),
    vertexEntry: 'fullscreen',
    fragmentEntry: 'background',
    topology: 'triangle-list',
    groups: () => [
      [
        {
          binding: 0,
          visibility: GPUShaderStage.FRAGMENT,
          buffer: {
            type: 'uniform',
            hasDynamicOffset: true,
            minBindingSize: BACKGROUND_FRAME_BYTES,
          },
        },
        {
          binding: 1,
          visibility: GPUShaderStage.FRAGMENT,
          buffer: { type: 'uniform', minBindingSize: BACKGROUND_STEADY_BYTES },
        },
      ],
    ],
  };
}

/** One program per background: the pipeline cache knows a program by its identity. */
const BACKGROUND_PROGRAMS: Readonly<Record<BackgroundId, StageProgram>> = {
  aurora: backgroundProgram('aurora'),
  nebula: backgroundProgram('nebula'),
  bokeh: backgroundProgram('bokeh'),
};

/** The keys of background `id`, one per format. */
function backgroundKeys(id: BackgroundId): (format: GPUTextureFormat) => PipelineKey {
  // Every pixel is written opaque: there is nothing to blend with.
  return keyPerFormat((format) => ({
    program: BACKGROUND_PROGRAMS[id],
    blend: 'replace',
    format,
    depth: null,
  }));
}

const BACKGROUND_KEYS: Readonly<Record<BackgroundId, (format: GPUTextureFormat) => PipelineKey>> = {
  aurora: backgroundKeys('aurora'),
  nebula: backgroundKeys('nebula'),
  bokeh: backgroundKeys('bokeh'),
};

/** The pipeline that draws background `id` into a target of `format`: one key per pair. */
export function backgroundKey(id: BackgroundId, format: GPUTextureFormat): PipelineKey {
  return BACKGROUND_KEYS[id](format);
}

/** The BackgroundSteady block: the spectrum at unit luminance, then the cap. */
function steadyBlock(): Float32Array {
  const block = new Float32Array(BACKGROUND_STEADY_BYTES / FLOAT_BYTES);
  SPECTRUM_COLORS.forEach((color, index) => {
    block.set(color, SPECTRUM_STRIDE * index);
  });
  block[MAX_LUMINANCE_AT] = BACKGROUND_EMIT_LUMINANCE;
  return block;
}

/**
 * Draws one background over the whole target of a pass: the background it was made with, or
 * the one `use` names later.
 */
export class BackgroundPass {
  readonly #device: GPUDevice;
  readonly #pipelines: PipelineCache;
  readonly #uniforms: UniformRing;
  /** The spectrum and the cap, which every background reads. */
  readonly #steady: GPUBuffer;
  #id: BackgroundId;
  /** The group of the background drawn; made again as the ring grows. */
  #group: GPUBindGroup;
  /** The block of the draw being recorded; `writeBuffer` copies it at once. */
  readonly #block = new Float32Array(BACKGROUND_FRAME_BYTES / FLOAT_BYTES);
  /** The dynamic offset of the draw being recorded, kept so that a draw allocates nothing. */
  readonly #offsets = new Uint32Array(1);

  constructor(
    device: GPUDevice,
    pipelines: PipelineCache,
    uniforms: UniformRing,
    id: BackgroundId,
  ) {
    this.#device = device;
    this.#pipelines = pipelines;
    this.#uniforms = uniforms;
    this.#id = id;
    this.#steady = device.createBuffer({
      label: 'prismdeck background steady',
      size: BACKGROUND_STEADY_BYTES,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    device.queue.writeBuffer(this.#steady, 0, steadyBlock());
    this.#group = this.#groupOf(id);
    uniforms.onGrow(() => {
      this.#group = this.#groupOf(this.#id);
    });
  }

  /** The background that `draw` draws. */
  get id(): BackgroundId {
    return this.#id;
  }

  /**
   * Draws background `id` from the next draw on. Makes its bind group, so it is called outside
   * a frame; its pipeline is built by the caller, and `draw` draws nothing until it is.
   */
  use(id: BackgroundId): void {
    if (id !== this.#id) {
      this.#group = this.#groupOf(id);
      this.#id = id;
    }
  }

  /** The bind group of background `id`, for the layout of its program. */
  #groupOf(id: BackgroundId): GPUBindGroup {
    return this.#device.createBindGroup({
      label: `prismdeck background ${id}`,
      layout: this.#pipelines.bindGroupLayout(BACKGROUND_PROGRAMS[id], 0),
      entries: [
        { binding: 0, resource: { buffer: this.#uniforms.buffer, size: BACKGROUND_FRAME_BYTES } },
        { binding: 1, resource: { buffer: this.#steady } },
      ],
    });
  }

  /**
   * Draws one frame of the background over `pass`, a pass into a target of `format` and
   * `size` texels: `timeMs` is the animation time, `accent` the colors, and `pointer` drives
   * the parallax. Returns whether it drew: nothing, and no block pushed, while the pipeline is
   * not built. Throws for a format other than LDR_FORMAT, whose pipeline is never built.
   */
  draw(
    pass: GPURenderPassEncoder,
    format: GPUTextureFormat,
    size: TexelSize,
    timeMs: number,
    accent: AccentUniforms,
    pointer: PointerPosition,
  ): boolean {
    if (format !== LDR_FORMAT) {
      throw new Error(`The background draws into ${LDR_FORMAT} targets only, not ${format}`);
    }
    const pipeline = this.#pipelines.get(backgroundKey(this.#id, format));
    if (pipeline === null) {
      return false;
    }
    const block = this.#block;
    block[FRAME_AT.width] = size.width;
    block[FRAME_AT.height] = size.height;
    block[FRAME_AT.pointerX] = pointer.x;
    // The shader counts y up from the bottom (bg-common.wgsl).
    block[FRAME_AT.pointerY] = 1 - pointer.y;
    block.set(accent.colorA, FRAME_AT.colorA);
    block[FRAME_AT.time] = timeMs / MS_PER_SECOND;
    block.set(accent.colorB, FRAME_AT.colorB);
    block[FRAME_AT.spectrumMix] = accent.spectrumMix;
    this.#offsets[0] = this.#uniforms.push(block);
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, this.#group, this.#offsets, 0, 1);
    pass.draw(FULLSCREEN_VERTICES);
    return true;
  }
}
