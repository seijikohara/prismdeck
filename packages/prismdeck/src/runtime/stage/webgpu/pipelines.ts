/**
 * The render pipelines of one device, built asynchronously (`createRenderPipelineAsync`) and
 * looked up by shader program × blend × target format × depth. A pass draws only with a
 * pipeline that is built already, and a draw whose pipeline is not built draws nothing: the
 * backend builds the still frame's pipelines before the first slide shows (`ready`), so no
 * frame waits for a compile. A restored device builds its pipelines anew in a cache of its own.
 */

/**
 * A WGSL program of the stage: a vertex and a fragment entry point drawn as `topology`,
 * without vertex buffers. One object per program: the cache knows a program by its identity.
 */
export interface StageProgram {
  readonly label: string;
  readonly code: string;
  readonly vertexEntry: string;
  readonly fragmentEntry: string;
  readonly topology: GPUPrimitiveTopology;
  /**
   * The entries of each bind group, in group order. A function, so that the shader stage flags,
   * which Node lacks, are read when the cache first needs them, not at module evaluation.
   */
  readonly groups: () => readonly (readonly GPUBindGroupLayoutEntry[])[];
}

/** How a draw combines its premultiplied color with its target; 'replace' writes it as it is. */
export type PipelineBlend = 'replace' | 'over' | 'multiply' | 'additive';

export interface PipelineKey {
  readonly program: StageProgram;
  readonly blend: PipelineBlend;
  /** The format of the pass's color target. */
  readonly format: GPUTextureFormat;
  /** The pass's depth format, or null without depth. With depth, draws test 'less' and write. */
  readonly depth: GPUTextureFormat | null;
}

const BLEND_STATES: Readonly<Record<PipelineBlend, GPUBlendState | undefined>> = {
  replace: undefined,
  over: {
    color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
    alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
  },
  // The target scaled by the color, channel by channel.
  multiply: {
    color: { srcFactor: 'zero', dstFactor: 'src', operation: 'add' },
    alpha: { srcFactor: 'zero', dstFactor: 'src', operation: 'add' },
  },
  additive: {
    color: { srcFactor: 'one', dstFactor: 'one', operation: 'add' },
    alpha: { srcFactor: 'one', dstFactor: 'one', operation: 'add' },
  },
};

const DEPTH_COMPARE: GPUCompareFunction = 'less';

/** What the cache made of a program once: its module, bind group layouts and pipeline layout. */
interface ProgramObjects {
  readonly module: GPUShaderModule;
  readonly groups: readonly GPUBindGroupLayout[];
  readonly layout: GPUPipelineLayout;
}

/** A pipeline being built or built. */
interface Entry {
  readonly build: Promise<GPURenderPipeline>;
  pipeline: GPURenderPipeline | null;
}

function variantKey(key: PipelineKey): string {
  return `${key.blend}|${key.format}|${key.depth ?? 'none'}`;
}

export class PipelineCache {
  readonly #device: GPUDevice;
  readonly #programs = new Map<StageProgram, ProgramObjects>();
  /** Per program, the pipelines by variantKey. */
  readonly #entries = new Map<StageProgram, Map<string, Entry>>();

  constructor(device: GPUDevice) {
    this.#device = device;
  }

  /**
   * Starts building the pipeline of `key`, once; resolves with it, or rejects with the error
   * of a failed build, which the cache forgets so that it can be asked for again.
   */
  build(key: PipelineKey): Promise<GPURenderPipeline> {
    let variants = this.#entries.get(key.program);
    if (variants === undefined) {
      variants = new Map();
      this.#entries.set(key.program, variants);
    }
    const name = variantKey(key);
    const existing = variants.get(name);
    if (existing !== undefined) {
      return existing.build;
    }
    const objects = this.#objectsOf(key.program);
    const blend = BLEND_STATES[key.blend];
    const build = this.#device.createRenderPipelineAsync({
      label: `${key.program.label} (${name})`,
      layout: objects.layout,
      vertex: { module: objects.module, entryPoint: key.program.vertexEntry },
      fragment: {
        module: objects.module,
        entryPoint: key.program.fragmentEntry,
        targets: [{ format: key.format, ...(blend === undefined ? {} : { blend }) }],
      },
      primitive: { topology: key.program.topology },
      ...(key.depth === null
        ? {}
        : {
            depthStencil: {
              format: key.depth,
              depthWriteEnabled: true,
              depthCompare: DEPTH_COMPARE,
            },
          }),
    });
    const entry: Entry = { build, pipeline: null };
    variants.set(name, entry);
    const forget = variants;
    build.then(
      (pipeline) => {
        entry.pipeline = pipeline;
      },
      () => {
        forget.delete(name);
      },
    );
    return build;
  }

  /** The pipeline of `key` once built; null while it builds, or when it was never asked for. */
  get(key: PipelineKey): GPURenderPipeline | null {
    return this.#entries.get(key.program)?.get(variantKey(key))?.pipeline ?? null;
  }

  /** The layout of bind group `group` of `program`, shared by all its pipelines. */
  bindGroupLayout(program: StageProgram, group: number): GPUBindGroupLayout {
    const layout = this.#objectsOf(program).groups[group];
    if (layout === undefined) {
      throw new RangeError(`${program.label} has no bind group ${group}`);
    }
    return layout;
  }

  #objectsOf(program: StageProgram): ProgramObjects {
    const known = this.#programs.get(program);
    if (known !== undefined) {
      return known;
    }
    const device = this.#device;
    const module = device.createShaderModule({ label: program.label, code: program.code });
    const groups = program.groups().map((entries, index) =>
      device.createBindGroupLayout({
        label: `${program.label} group ${index}`,
        entries: [...entries],
      }),
    );
    const layout = device.createPipelineLayout({ label: program.label, bindGroupLayouts: groups });
    const objects = { module, groups, layout };
    this.#programs.set(program, objects);
    return objects;
  }
}
