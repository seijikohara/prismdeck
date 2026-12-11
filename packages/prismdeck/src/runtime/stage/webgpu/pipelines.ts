/**
 * The render pipelines of one device, built asynchronously (`createRenderPipelineAsync`) and
 * looked up by shader program × blend × target format × depth, and the compute pipelines of
 * the page moves' effects (`createComputePipelineAsync`), looked up by program × entry point.
 * A pass draws only with a pipeline that is built already, and a draw whose pipeline is not
 * built draws nothing: the
 * backend builds the still frame's pipelines before the first slide shows (`ready`), so no
 * frame waits for a compile. A restored device builds its pipelines anew in a cache of its own.
 *
 * Each pass keeps one PipelineKey object per target format (keyPerFormat), and the cache names
 * a key's variant once per key object, so a draw that looks its pipeline up allocates nothing.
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

/**
 * A WGSL compute program of the stage: its entry points share its bind groups (one pipeline
 * layout), each built into a pipeline of its own. One object per program, as StageProgram.
 */
export interface ComputeProgram {
  readonly label: string;
  readonly code: string;
  /** The entries of each bind group, in group order, read when first needed (StageProgram). */
  readonly groups: () => readonly (readonly GPUBindGroupLayoutEntry[])[];
}

/** How a draw combines its premultiplied color with its target; 'replace' writes it as it is. */
type PipelineBlend = 'replace' | 'over' | 'multiply' | 'additive';

export interface PipelineKey {
  readonly program: StageProgram;
  readonly blend: PipelineBlend;
  /** The format of the pass's color target. */
  readonly format: GPUTextureFormat;
  /**
   * The pass's depth format, or null without depth. With depth, draws test 'less' and write
   * their depth, unless `depthWrite` is false: light that adds up hides nothing behind it.
   */
  readonly depth: GPUTextureFormat | null;
  readonly depthWrite?: boolean;
  /** False for a draw that writes the depth alone: no channel of the color is written. */
  readonly colorWrite?: boolean;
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
/** The GPUColorWrite flags of no channel. */
const NO_COLOR_WRITE = 0;

/** The shader and bind groups of a program, render or compute. */
type ProgramSource = Pick<StageProgram, 'label' | 'code' | 'groups'>;

/** What the cache made of a program once: its module, bind group layouts and pipeline layout. */
interface ProgramObjects {
  readonly module: GPUShaderModule;
  readonly groups: readonly GPUBindGroupLayout[];
  readonly layout: GPUPipelineLayout;
}

/** A pipeline being built or built. */
interface Entry<Pipeline> {
  readonly build: Promise<Pipeline>;
  pipeline: Pipeline | null;
}

/** The variant name of each key object asked about so far (variantKey). */
const VARIANT_NAMES = new WeakMap<PipelineKey, string>();

/**
 * The name of the variant of `key`'s program that `key` asks for: its blend, format and depth.
 * Built once per key object, so a lookup with a key that a pass keeps builds no string.
 */
function variantKey(key: PipelineKey): string {
  const known = VARIANT_NAMES.get(key);
  if (known !== undefined) {
    return known;
  }
  const depthWrite = key.depth !== null && key.depthWrite === false ? '|no-depth-write' : '';
  const colorWrite = key.colorWrite === false ? '|no-color-write' : '';
  const name = `${key.blend}|${key.format}|${key.depth ?? 'none'}${depthWrite}${colorWrite}`;
  VARIANT_NAMES.set(key, name);
  return name;
}

/**
 * `key` kept per target format: the function returns the same PipelineKey object for a format
 * each time, made on the first call for that format, so a draw that looks its pipeline up with
 * it allocates no key.
 */
export function keyPerFormat(
  key: (format: GPUTextureFormat) => PipelineKey,
): (format: GPUTextureFormat) => PipelineKey {
  const keys = new Map<GPUTextureFormat, PipelineKey>();
  return (format) => {
    let kept = keys.get(format);
    if (kept === undefined) {
      kept = key(format);
      keys.set(format, kept);
    }
    return kept;
  };
}

/** Starts `build` into an entry of `variants` named `name`, forgotten again when it fails. */
function entryOf<Pipeline>(
  variants: Map<string, Entry<Pipeline>>,
  name: string,
  build: Promise<Pipeline>,
): Entry<Pipeline> {
  const entry: Entry<Pipeline> = { build, pipeline: null };
  variants.set(name, entry);
  build.then(
    (pipeline) => {
      entry.pipeline = pipeline;
    },
    () => {
      variants.delete(name);
    },
  );
  return entry;
}

export class PipelineCache {
  readonly #device: GPUDevice;
  readonly #programs = new Map<ProgramSource, ProgramObjects>();
  /** Per program, the pipelines by variantKey. */
  readonly #entries = new Map<StageProgram, Map<string, Entry<GPURenderPipeline>>>();
  /** Per compute program, the pipelines by entry point. */
  readonly #computeEntries = new Map<ComputeProgram, Map<string, Entry<GPUComputePipeline>>>();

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
        targets: [
          {
            format: key.format,
            ...(blend === undefined ? {} : { blend }),
            ...(key.colorWrite === false ? { writeMask: NO_COLOR_WRITE } : {}),
          },
        ],
      },
      primitive: { topology: key.program.topology },
      ...(key.depth === null
        ? {}
        : {
            depthStencil: {
              format: key.depth,
              depthWriteEnabled: key.depthWrite !== false,
              depthCompare: DEPTH_COMPARE,
            },
          }),
    });
    return entryOf(variants, name, build).build;
  }

  /**
   * Starts building entry point `entryPoint` of compute program `program`, once; resolves
   * with it, or rejects with the error of a failed build, which the cache forgets so that it
   * can be asked for again.
   */
  buildCompute(program: ComputeProgram, entryPoint: string): Promise<GPUComputePipeline> {
    let variants = this.#computeEntries.get(program);
    if (variants === undefined) {
      variants = new Map();
      this.#computeEntries.set(program, variants);
    }
    const existing = variants.get(entryPoint);
    if (existing !== undefined) {
      return existing.build;
    }
    const objects = this.#objectsOf(program);
    const build = this.#device.createComputePipelineAsync({
      label: `${program.label} (${entryPoint})`,
      layout: objects.layout,
      compute: { module: objects.module, entryPoint },
    });
    return entryOf(variants, entryPoint, build).build;
  }

  /**
   * The pipeline of `key` once built; null while it builds, or when it was never asked for.
   * Builds no string for a key object it has named before (variantKey).
   */
  get(key: PipelineKey): GPURenderPipeline | null {
    return this.#entries.get(key.program)?.get(variantKey(key))?.pipeline ?? null;
  }

  /** Entry point `entryPoint` of `program` once built; null while it builds or never asked for. */
  getCompute(program: ComputeProgram, entryPoint: string): GPUComputePipeline | null {
    return this.#computeEntries.get(program)?.get(entryPoint)?.pipeline ?? null;
  }

  /** The layout of bind group `group` of `program`, shared by all its pipelines. */
  bindGroupLayout(program: StageProgram | ComputeProgram, group: number): GPUBindGroupLayout {
    const layout = this.#objectsOf(program).groups[group];
    if (layout === undefined) {
      throw new RangeError(`${program.label} has no bind group ${group}`);
    }
    return layout;
  }

  #objectsOf(program: ProgramSource): ProgramObjects {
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
