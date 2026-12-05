/**
 * The screen-space transitions of the page moves (spec §7.6): `neon-burn`,
 * `pixel-disintegrate`, `glitch-slit`, `page-curl`, `liquid-ripple` and `scanline-wipe`. The
 * camera holds on the card it leaves; each frame the stage draws the view it leaves and the
 * view it moves to, each over the live background, into two targets, and one WGSL pass mixes
 * them onto the canvas. The camera cuts to the destination as the move ends.
 *
 * Each transition is a program of its own: the fullscreen triangle, the shared head
 * (`shaders/transition-head.wgsl`), its body, which defines `fn transition(uv: vec2f) ->
 * vec4f`, and the fragment entry point (TRANSITION_ENTRY), which shows the view left at
 * progress 0 and the view moved to at progress 1 whatever the body draws. The uniform block
 * comes from transitionUniforms.
 *
 * TransitionPass builds the pipelines after the still frame's (`build`), so no slide waits for
 * them; a move whose pipeline is not built yet flies the camera instead (`ready`). The bind
 * group of the two views is made as a move is readied (`prepare`), so a frame makes no GPU
 * object.
 */
import { PRESETS } from '../../../config/presets.ts';
import { PAGE_MOVE_IDS, type PageMoveId } from '../../../deck-data.ts';
import { hexToSrgb } from '../../stage/color.ts';
import type { EffectColors } from '../../stage/hero-effects.ts';
import type { TexelSize } from '../../stage/texels.ts';
import { FULLSCREEN_VERTICES, linearClampSampler } from '../../stage/webgpu/common.ts';
import type { PipelineCache, PipelineKey, StageProgram } from '../../stage/webgpu/pipelines.ts';
import FULLSCREEN from '../../stage/webgpu/shaders/fullscreen.wgsl?raw';
import type { UniformRing } from '../../stage/webgpu/uniforms.ts';
import GLITCH_SLIT from './shaders/glitch-slit.wgsl?raw';
import LIQUID_RIPPLE from './shaders/liquid-ripple.wgsl?raw';
import NEON_BURN from './shaders/neon-burn.wgsl?raw';
import PAGE_CURL from './shaders/page-curl.wgsl?raw';
import PIXEL_DISINTEGRATE from './shaders/pixel-disintegrate.wgsl?raw';
import SCANLINE_WIPE from './shaders/scanline-wipe.wgsl?raw';
import HEAD from './shaders/transition-head.wgsl?raw';

/** The page moves drawn in screen space: every page move but `particles`. */
export type ScreenTransitionId = Exclude<PageMoveId, 'particles'>;

/** Whether `move` is a page move drawn in screen space. */
export function isScreenTransitionId(move: unknown): move is ScreenTransitionId {
  return move !== 'particles' && PAGE_MOVE_IDS.some((id) => id === move);
}

/** The screen-space transitions, in the order of PAGE_MOVE_IDS. */
export const SCREEN_TRANSITION_IDS: readonly ScreenTransitionId[] =
  PAGE_MOVE_IDS.filter(isScreenTransitionId);

/** The colors one side of a transition glows with: its slide's accents. */
export interface SideColor extends EffectColors {
  /** Whether the slide uses the full spectrum instead of its accent pair. */
  readonly spectrum: boolean;
}

/** The colors of a transition's two sides: the slide left and the slide moved to. */
export interface SideColors {
  readonly from: SideColor;
  readonly to: SideColor;
}

/** A point of the stage, 0..1 per axis, y down. */
interface StagePoint {
  readonly x: number;
  readonly y: number;
}

/** The stage's center. */
const STAGE_CENTER: StagePoint = { x: 0.5, y: 0.5 };

/**
 * Where each transition starts: the point a fire, a wave or a drop spreads from, the corner
 * nearest to which the page peels, and the half the scan line starts from.
 */
const TRANSITION_ORIGINS: Readonly<Record<ScreenTransitionId, StagePoint>> = {
  'neon-burn': STAGE_CENTER,
  'pixel-disintegrate': STAGE_CENTER,
  'glitch-slit': STAGE_CENTER,
  'page-curl': STAGE_CENTER,
  'liquid-ripple': STAGE_CENTER,
  'scanline-wipe': STAGE_CENTER,
};

/**
 * The stage height, in px, that the transitions' pixel-sized details (cells, embers, scan
 * lines, grain) are measured against: they scale with the stage like the slide's frame unit,
 * so a transition looks alike at every stage size and device pixel ratio. It is the height of
 * the fixed stage (`stage: 'fixed'`).
 */
export const REFERENCE_STAGE_HEIGHT_PX = 1080;

/** Bytes of the Transition uniform block of transition-head.wgsl. */
export const TRANSITION_UNIFORM_BYTES = 256;
const BLOCK_FLOATS = TRANSITION_UNIFORM_BYTES / Float32Array.BYTES_PER_ELEMENT;
/** Offsets of the block's members, in floats (the struct in transition-head.wgsl). */
const PROGRESS_AT = 0;
const RATIO_AT = 1;
const SEED_AT = 2;
const FROM_SPECTRUM_AT = 3;
const SIZE_AT = 4;
const ORIGIN_AT = 6;
const RESOLUTION_AT = 8;
const TO_SPECTRUM_AT = 10;
const FROM_A_AT = 12;
const FROM_B_AT = 16;
const TO_A_AT = 20;
const TO_B_AT = 24;
const SPECTRUM_AT = 28;
/** Floats of a vec4f in the block. */
const VEC4_FLOATS = 4;

/** The spectrum of the `neon` preset, sRGB-encoded 0..1 as the views hold their colors. */
const SPECTRUM_SRGB = PRESETS.neon.colors.spectrum.map((hex) => hexToSrgb(hex));

/** The WGSL body of each transition. */
export const TRANSITION_BODIES: Readonly<Record<ScreenTransitionId, string>> = {
  'neon-burn': NEON_BURN,
  'pixel-disintegrate': PIXEL_DISINTEGRATE,
  'glitch-slit': GLITCH_SLIT,
  'page-curl': PAGE_CURL,
  'liquid-ripple': LIQUID_RIPPLE,
  'scanline-wipe': SCANLINE_WIPE,
};

/**
 * The fragment entry point of every transition. The progress is clamped to 0..1; at 0 the
 * view left shows and at 1 the view moved to, untouched, so a move starts and ends on the
 * still frames whatever the body leaves behind; in between the body's color shows.
 * `select` rather than `mix` keeps a body's color out of the end frames even where it is not
 * a number. The canvas is opaque.
 */
const TRANSITION_ENTRY = `
@fragment
fn fs(@builtin(position) position: vec4f) -> @location(0) vec4f {
  let uv = position.xy / u.resolution;
  let progress = clamp(u.progress, 0.0, 1.0);
  let arrived = progress >= 1.0;
  let moving = progress > 0.0 && !arrived;
  let rest = select(getFromColor(uv), getToColor(uv), arrived);
  return vec4f(select(rest, transition(uv), moving).rgb, 1.0);
}
`;

/**
 * What the entry point (TRANSITION_ENTRY) shows at `progress`, for the CPU: `from` at 0 and
 * below, `to` at 1 and above, and `mixed`, the body's color, in between.
 */
export function transitionOutput<T>(progress: number, from: T, mixed: T, to: T): T {
  if (progress >= 1) {
    return to;
  }
  return progress > 0 ? mixed : from;
}

/** The complete WGSL of a transition body: the head, `body` and the entry point. */
export function transitionSource(body: string): string {
  return [
    `const SPECTRUM_SIZE = ${SPECTRUM_SRGB.length};`,
    FULLSCREEN,
    HEAD,
    body,
    TRANSITION_ENTRY,
  ].join('\n');
}

function transitionProgram(id: ScreenTransitionId): StageProgram {
  return {
    label: `transition ${id}`,
    code: transitionSource(TRANSITION_BODIES[id]),
    vertexEntry: 'fullscreen',
    fragmentEntry: 'fs',
    topology: 'triangle-list',
    groups: () => [
      [
        {
          binding: 0,
          visibility: GPUShaderStage.FRAGMENT,
          buffer: {
            type: 'uniform',
            hasDynamicOffset: true,
            minBindingSize: TRANSITION_UNIFORM_BYTES,
          },
        },
        { binding: 1, visibility: GPUShaderStage.FRAGMENT, sampler: { type: 'filtering' } },
      ],
      [
        { binding: 0, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } },
        { binding: 1, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } },
      ],
    ],
  };
}

/** One program per transition, made once. Their bind group layouts are alike. */
export const TRANSITION_PROGRAMS: Readonly<Record<ScreenTransitionId, StageProgram>> = {
  'neon-burn': transitionProgram('neon-burn'),
  'pixel-disintegrate': transitionProgram('pixel-disintegrate'),
  'glitch-slit': transitionProgram('glitch-slit'),
  'page-curl': transitionProgram('page-curl'),
  'liquid-ripple': transitionProgram('liquid-ripple'),
  'scanline-wipe': transitionProgram('scanline-wipe'),
};

/** The pipeline of transition `id` onto a target of `format`, replacing what it holds. */
function transitionKey(id: ScreenTransitionId, format: GPUTextureFormat): PipelineKey {
  return { program: TRANSITION_PROGRAMS[id], blend: 'replace', format, depth: null };
}

/**
 * The uniform block of transition `id` at `progress` (clamped to 0..1), drawn into a target of
 * `size` texels (the canvas), with `seed` in [0, 1) and the two sides' `colors`: the progress,
 * the stage's ratio, the seed, the stage in reference px (REFERENCE_STAGE_HEIGHT_PX tall), the
 * transition's origin, the target's size, both sides' accents and spectrum flags, and the
 * spectrum, at the offsets of transition-head.wgsl.
 */
export function transitionUniforms(
  id: ScreenTransitionId,
  progress: number,
  colors: SideColors,
  seed: number,
  size: TexelSize,
): Float32Array {
  const block = new Float32Array(BLOCK_FLOATS);
  const ratio = size.height > 0 ? size.width / size.height : 1;
  const origin = TRANSITION_ORIGINS[id];
  block[PROGRESS_AT] = Math.min(Math.max(progress, 0), 1);
  block[RATIO_AT] = ratio;
  block[SEED_AT] = seed;
  block[FROM_SPECTRUM_AT] = colors.from.spectrum ? 1 : 0;
  block.set([ratio * REFERENCE_STAGE_HEIGHT_PX, REFERENCE_STAGE_HEIGHT_PX], SIZE_AT);
  block.set([origin.x, origin.y], ORIGIN_AT);
  block.set([size.width, size.height], RESOLUTION_AT);
  block[TO_SPECTRUM_AT] = colors.to.spectrum ? 1 : 0;
  block.set(colors.from.a, FROM_A_AT);
  block.set(colors.from.b, FROM_B_AT);
  block.set(colors.to.a, TO_A_AT);
  block.set(colors.to.b, TO_B_AT);
  SPECTRUM_SRGB.forEach((color, index) => {
    block.set(color, SPECTRUM_AT + index * VEC4_FLOATS);
  });
  return block;
}

/** The transition whose bind group layouts the shared bind groups are made with. */
const LAYOUT_PROGRAM = TRANSITION_PROGRAMS['neon-burn'];
/** Bind group index of the uniform block and the sampler, and of the two views. */
const FRAME_GROUP = 0;
const VIEWS_GROUP = 1;

/** A pair of views and the bind group the transitions read them through. */
interface PreparedViews {
  readonly from: GPUTexture;
  readonly to: GPUTexture;
  readonly group: GPUBindGroup;
}

/**
 * Draws the screen-space transitions onto the canvas. Its bind groups are made with the
 * layouts of one transition and serve all six: their layouts are made from equal entries,
 * which WebGPU treats as group-equivalent.
 */
export class TransitionPass {
  readonly #device: GPUDevice;
  readonly #pipelines: PipelineCache;
  readonly #uniforms: UniformRing;
  /** The canvas's format: the only target the transitions draw into. */
  readonly #format: GPUTextureFormat;
  readonly #frameGroup: GPUBindGroup;
  /** The dynamic offset of the frame group, written per draw. */
  readonly #offsets = new Uint32Array(1);
  #views: PreparedViews | null = null;

  constructor(
    device: GPUDevice,
    pipelines: PipelineCache,
    uniforms: UniformRing,
    format: GPUTextureFormat,
  ) {
    this.#device = device;
    this.#pipelines = pipelines;
    this.#uniforms = uniforms;
    this.#format = format;
    this.#frameGroup = device.createBindGroup({
      label: 'prismdeck transition frame',
      layout: pipelines.bindGroupLayout(LAYOUT_PROGRAM, FRAME_GROUP),
      entries: [
        { binding: 0, resource: { buffer: uniforms.buffer, size: TRANSITION_UNIFORM_BYTES } },
        { binding: 1, resource: linearClampSampler(device, 'prismdeck transition') },
      ],
    });
  }

  /** Builds every transition's pipeline onto the canvas; rejects when one fails. */
  async build(): Promise<void> {
    await Promise.all(
      SCREEN_TRANSITION_IDS.map((id) => this.#pipelines.build(transitionKey(id, this.#format))),
    );
  }

  /** Whether transition `id` can draw: its pipeline is built. */
  ready(id: ScreenTransitionId): boolean {
    return this.#pipelines.get(transitionKey(id, this.#format)) !== null;
  }

  /**
   * Makes the bind group the transitions read `from` (the view left) and `to` (the view moved
   * to) through, before a move's first frame; the draws after it read them. Makes nothing when
   * the pair is the one prepared last.
   */
  prepare(from: GPUTexture, to: GPUTexture): void {
    const views = this.#views;
    if (views !== null && views.from === from && views.to === to) {
      return;
    }
    const group = this.#device.createBindGroup({
      label: 'prismdeck transition views',
      layout: this.#pipelines.bindGroupLayout(LAYOUT_PROGRAM, VIEWS_GROUP),
      entries: [
        { binding: 0, resource: from.createView() },
        { binding: 1, resource: to.createView() },
      ],
    });
    this.#views = { from, to, group };
  }

  /**
   * Draws transition `id` over all of `pass`, a pass into the canvas, with `uniforms`
   * (transitionUniforms), reading the views prepared last. Draws nothing, and pushes no
   * uniforms, while its pipeline is not built or no views are prepared.
   */
  draw(pass: GPURenderPassEncoder, id: ScreenTransitionId, uniforms: Float32Array): void {
    const pipeline = this.#pipelines.get(transitionKey(id, this.#format));
    const views = this.#views;
    if (pipeline === null || views === null) {
      return;
    }
    this.#offsets[0] = this.#uniforms.push(uniforms);
    pass.setPipeline(pipeline);
    pass.setBindGroup(FRAME_GROUP, this.#frameGroup, this.#offsets, 0, this.#offsets.length);
    pass.setBindGroup(VIEWS_GROUP, views.group);
    pass.draw(FULLSCREEN_VERTICES);
  }
}
