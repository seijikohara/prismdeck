/**
 * Mip chains on WebGPU, which has no generateMipmap: MipGenerator draws each level of a
 * texture from the level above it with a linear downsample (`shaders/mips.wgsl`), one render
 * pass per level, into the command encoder it is given.
 */
import { FULLSCREEN_VERTICES, TRANSPARENT, linearClampSampler } from './common.ts';
import type { PipelineCache, PipelineKey, StageProgram } from './pipelines.ts';
import FULLSCREEN from './shaders/fullscreen.wgsl?raw';
import MIPS from './shaders/mips.wgsl?raw';

export const MIPS_PROGRAM: StageProgram = {
  label: 'mips',
  code: [FULLSCREEN, MIPS].join('\n'),
  vertexEntry: 'fullscreen',
  fragmentEntry: 'downsample',
  topology: 'triangle-list',
  groups: () => [
    [
      { binding: 0, visibility: GPUShaderStage.FRAGMENT, sampler: { type: 'filtering' } },
      { binding: 1, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } },
    ],
  ],
};

/** The pipeline that draws a level of a texture of `format`; every texel is written, unblended. */
export function mipsKey(format: GPUTextureFormat): PipelineKey {
  return { program: MIPS_PROGRAM, blend: 'replace', format, depth: null };
}

/** What MipGenerator keeps of a texture: a view of each level, and a group reading each. */
interface Chain {
  readonly levels: readonly GPUTextureView[];
  /** `groups[i]` reads level i, to draw level i + 1. */
  readonly groups: readonly GPUBindGroup[];
}

/** Fills the mip chain of a texture made with every level, by one pass per level. */
export class MipGenerator {
  readonly #device: GPUDevice;
  readonly #pipelines: PipelineCache;
  readonly #sampler: GPUSampler;
  /** Kept as long as the texture lives: a target may fill its chain every frame. */
  readonly #chains = new WeakMap<GPUTexture, Chain>();

  constructor(device: GPUDevice, pipelines: PipelineCache) {
    this.#device = device;
    this.#pipelines = pipelines;
    this.#sampler = linearClampSampler(device, 'prismdeck mips');
  }

  /**
   * Records the passes that draw levels 1 and up of `texture` from level 0 into `encoder`,
   * each timed by `timestamps` when given. Draws nothing while the pipeline for the texture's
   * format is not built yet, whatever the format: the chain keeps what it held, and a later
   * call fills it once the build finishes.
   */
  generate(
    encoder: GPUCommandEncoder,
    texture: GPUTexture,
    timestamps?: () => GPURenderPassTimestampWrites | undefined,
  ): void {
    if (texture.mipLevelCount <= 1) {
      return;
    }
    const pipeline = this.#pipelines.get(mipsKey(texture.format));
    if (pipeline === null) {
      return;
    }
    const chain = this.#chainOf(texture);
    for (let level = 1; level < texture.mipLevelCount; level += 1) {
      const view = chain.levels[level];
      const group = chain.groups[level - 1];
      if (view === undefined || group === undefined) {
        throw new RangeError(`${texture.label} has no mip level ${level}`);
      }
      const timestampWrites = timestamps?.();
      const pass = encoder.beginRenderPass({
        label: 'prismdeck mip level',
        colorAttachments: [{ view, loadOp: 'clear', clearValue: TRANSPARENT, storeOp: 'store' }],
        ...(timestampWrites === undefined ? {} : { timestampWrites }),
      });
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, group);
      pass.draw(FULLSCREEN_VERTICES);
      pass.end();
    }
  }

  /**
   * Makes the views and bind groups `generate` fills the chain of `texture` with, so no frame
   * that fills it makes them; nothing for a texture of one level.
   */
  prepare(texture: GPUTexture): void {
    if (texture.mipLevelCount > 1) {
      this.#chainOf(texture);
    }
  }

  #chainOf(texture: GPUTexture): Chain {
    const known = this.#chains.get(texture);
    if (known !== undefined) {
      return known;
    }
    const levels = Array.from({ length: texture.mipLevelCount }, (_, level) =>
      texture.createView({ baseMipLevel: level, mipLevelCount: 1 }),
    );
    const layout = this.#pipelines.bindGroupLayout(MIPS_PROGRAM, 0);
    const groups = levels.slice(0, -1).map((upper) =>
      this.#device.createBindGroup({
        label: 'prismdeck mip level',
        layout,
        entries: [
          { binding: 0, resource: this.#sampler },
          { binding: 1, resource: upper },
        ],
      }),
    );
    const chain = { levels, groups };
    this.#chains.set(texture, chain);
    return chain;
  }
}
