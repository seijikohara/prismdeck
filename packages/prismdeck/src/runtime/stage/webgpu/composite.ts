/**
 * CompositePass: draws a texture into a box of a pass's target (`shaders/composite.wgsl`),
 * blending over it. Each draw pushes its uniform block to the frame's ring (`uniforms.ts`) and
 * binds it at its dynamic offset; a texture's bind group is made as the texture is prepared
 * (on its first draw otherwise) and kept as long as the texture lives. A draw allocates nothing
 * once its texture has its group: it writes the preallocated block member by member, binds
 * through a preallocated offset array, and looks its pipeline up with the key kept for its
 * format.
 */
import type { Box, CompositeOptions, CssSize, UvMax } from '../backend.ts';
import { IDENTITY_MATRIX, QUAD_VERTICES, linearClampSampler } from './common.ts';
import {
  type PipelineCache,
  type PipelineKey,
  type StageProgram,
  keyPerFormat,
} from './pipelines.ts';
import COMPOSITE from './shaders/composite.wgsl?raw';
import QUAD from './shaders/quad.wgsl?raw';
import type { UniformRing } from './uniforms.ts';

/** Bytes of the Composite uniform block of composite.wgsl, padded to its 16-byte alignment. */
export const COMPOSITE_UNIFORM_BYTES = 112;
const BLOCK_FLOATS = COMPOSITE_UNIFORM_BYTES / Float32Array.BYTES_PER_ELEMENT;
/** Offsets of the block's members, in floats. */
const TRANSFORM_AT = 0;
const BOX_AT = 16;
const CANVAS_AT = 20;
const UV_MAX_AT = 22;
const OPACITY_AT = 24;

export const COMPOSITE_PROGRAM: StageProgram = {
  label: 'composite',
  code: [QUAD, COMPOSITE].join('\n'),
  vertexEntry: 'vs',
  fragmentEntry: 'fs',
  topology: 'triangle-strip',
  groups: () => [
    [
      {
        binding: 0,
        visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT,
        buffer: {
          type: 'uniform',
          hasDynamicOffset: true,
          minBindingSize: COMPOSITE_UNIFORM_BYTES,
        },
      },
      { binding: 1, visibility: GPUShaderStage.FRAGMENT, sampler: { type: 'filtering' } },
    ],
    [{ binding: 0, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } }],
  ],
};

/** The pipeline that composites over a target of `format`: one key object per format. */
export const compositeKey: (format: GPUTextureFormat) => PipelineKey = keyPerFormat((format) => ({
  program: COMPOSITE_PROGRAM,
  blend: 'over',
  format,
  depth: null,
}));

/** The options of a draw that names none: shared, so such a draw allocates none. */
const NO_OPTIONS: CompositeOptions = {};

/** Draws a texture into a box of a pass's target, blending over it. */
export class CompositePass {
  readonly #device: GPUDevice;
  readonly #pipelines: PipelineCache;
  readonly #uniforms: UniformRing;
  readonly #sampler: GPUSampler;
  /** The ring's block and the sampler; made again as the ring grows. */
  #frameGroup: GPUBindGroup;
  readonly #textureGroups = new WeakMap<GPUTexture, GPUBindGroup>();
  /** The block of the draw being recorded; `writeBuffer` copies it at once. */
  readonly #block = new Float32Array(BLOCK_FLOATS);
  /** The dynamic offset of the draw being recorded. */
  readonly #offsets = new Uint32Array(1);

  constructor(device: GPUDevice, pipelines: PipelineCache, uniforms: UniformRing) {
    this.#device = device;
    this.#pipelines = pipelines;
    this.#uniforms = uniforms;
    this.#sampler = linearClampSampler(device, 'prismdeck composite');
    this.#frameGroup = this.#makeFrameGroup();
    uniforms.onGrow(() => {
      this.#frameGroup = this.#makeFrameGroup();
    });
  }

  #makeFrameGroup(): GPUBindGroup {
    return this.#device.createBindGroup({
      label: 'prismdeck composite frame',
      layout: this.#pipelines.bindGroupLayout(COMPOSITE_PROGRAM, 0),
      entries: [
        {
          binding: 0,
          resource: { buffer: this.#uniforms.buffer, size: COMPOSITE_UNIFORM_BYTES },
        },
        { binding: 1, resource: this.#sampler },
      ],
    });
  }

  /**
   * Draws `texture` into `box` of `pass`, a pass into a target of `format` and `css` CSS px;
   * `uv` is the texture coordinate of the box's far corner. Returns whether it drew: nothing,
   * and no uniform block pushed, while the pipeline for `format` is not built yet, whatever the
   * format. The frame goes on without the draw, and the draws of later frames appear once the
   * build finishes.
   */
  draw(
    pass: GPURenderPassEncoder,
    format: GPUTextureFormat,
    texture: GPUTexture,
    box: Box,
    uv: UvMax,
    css: CssSize,
    options: CompositeOptions = NO_OPTIONS,
  ): boolean {
    const pipeline = this.#pipelines.get(compositeKey(format));
    if (pipeline === null) {
      return false;
    }
    const block = this.#block;
    block.set(options.transform ?? IDENTITY_MATRIX, TRANSFORM_AT);
    block[BOX_AT] = box.x;
    block[BOX_AT + 1] = box.y;
    block[BOX_AT + 2] = box.width;
    block[BOX_AT + 3] = box.height;
    block[CANVAS_AT] = css.width;
    block[CANVAS_AT + 1] = css.height;
    block[UV_MAX_AT] = uv.u;
    block[UV_MAX_AT + 1] = uv.v;
    block[OPACITY_AT] = options.opacity ?? 1;
    this.#offsets[0] = this.#uniforms.push(block);
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, this.#frameGroup, this.#offsets, 0, this.#offsets.length);
    pass.setBindGroup(1, this.#textureGroupOf(texture));
    pass.draw(QUAD_VERTICES);
    return true;
  }

  /** Makes the bind group `draw` reads `texture` through, so no frame that draws it makes one. */
  prepare(texture: GPUTexture): void {
    this.#textureGroupOf(texture);
  }

  #textureGroupOf(texture: GPUTexture): GPUBindGroup {
    let group = this.#textureGroups.get(texture);
    if (group === undefined) {
      group = this.#device.createBindGroup({
        label: 'prismdeck composite texture',
        layout: this.#pipelines.bindGroupLayout(COMPOSITE_PROGRAM, 1),
        entries: [{ binding: 0, resource: texture.createView() }],
      });
      this.#textureGroups.set(texture, group);
    }
    return group;
  }
}
