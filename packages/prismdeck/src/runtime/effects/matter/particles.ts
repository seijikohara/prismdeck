/**
 * The particles effect of the page move `particles`, which flies the `swoop` camera arc: the
 * page left turns into particles, one for each visible cell of its card target, which lift off
 * its card in a wave, fly through the deck's space on a curl-noise flow, and land on the cells
 * of the page flown to, in a second wave, on its card.
 *
 * - prepare(), once per move: the cells of both card targets (`particle-cells.ts`
 *   particleGrid) are classified, listed and turned into particles, and the cells' times and
 *   whether a particle carries each of them (`particle-cells.ts` rankCarried) written into the
 *   cell map the cards' mask reads (`shaders/particles-prepare.wgsl`), in buffers kept for the
 *   next move of the same grid. The bind groups of the move are made here too, so its frames
 *   make no GPU object.
 * - simulate(), each frame: the flow advances from the steps done toward stepsAt(t,
 *   PARTICLES_TOTAL_STEPS), at most PARTICLES_MAX_STEPS_PER_FRAME of them, in one compute pass
 *   (`shaders/particles-simulate.wgsl`), and the frame's camera, the move's camera at t, goes
 *   into the Matter block.
 * - draw(), each frame: a quad per particle into the effect layer, as many as the preparation
 *   counted (an indirect draw, `shaders/particles-draw.wgsl`); then the same quads again into
 *   the layer's depth alone, where their light shows (`place`), so the cards drawn among the
 *   layer sort against the particles, which add light and so write no depth as they draw.
 *
 * Each prepared move reports its grid and how many particles it flies as the User Timing mark
 * PARTICLES_MARK, once the GPU has counted them: prepare() copies the counts out and maps them
 * after its submit, through one of two read-back buffers, so a move prepared while the read of
 * the move before is pending marks its own counts too.
 */
import type { EffectState } from '../../stage/backend.ts';
import { type DeckCamera, deckCamera, deckCameraStorage } from '../../stage/space/card-pass.ts';
import { type Vec3, rotateVector, scaled } from '../../stage/space/math.ts';
import { linearClampSampler } from '../../stage/webgpu/common.ts';
import type { Gpu } from '../../stage/webgpu/device.ts';
import type {
  ComputeProgram,
  PipelineCache,
  PipelineKey,
  StageProgram,
} from '../../stage/webgpu/pipelines.ts';
import SHARED from '../../stage/webgpu/shaders/shared.wgsl?raw';
import type { CellGrid } from './cells.ts';
import { seedBits } from './cells.ts';
import type { MatterEffect } from './effect.ts';
import { LAYER_COLOR_FORMAT, LAYER_DEPTH_FORMAT, effectLayerSize } from './layer.ts';
import {
  CELL_MAP_FORMAT,
  MATTER_AT,
  MATTER_UNIFORM_BYTES,
  MatterBlock,
  cellMapUsage,
  matterEntry,
  storageEntry,
  storageUsage,
} from './matter-gpu.ts';
import { MAX_PARTICLES, particleGrid } from './particle-cells.ts';
import { stepsAt, stepsToRun, targetWeight } from './schedule.ts';
import BLOCK from './shaders/matter-block.wgsl?raw';
import COMMON from './shaders/matter-common.wgsl?raw';
import GLOW from './shaders/glow.wgsl?raw';
import DRAW from './shaders/particles-draw.wgsl?raw';
import PREPARE from './shaders/particles-prepare.wgsl?raw';
import SIMULATE from './shaders/particles-simulate.wgsl?raw';

/**
 * The fixed steps of a whole move: one about every 15 ms of its 1,800 ms, about one a frame at
 * 60 Hz, short enough that the pull home (particles-simulate.wgsl HOME_RATE) stays stable.
 */
export const PARTICLES_TOTAL_STEPS = 120;

/**
 * Most fixed steps one frame runs: a frame up to 60 ms long (four steps of 15 ms, about four
 * frames at 60 Hz) runs every step it is behind. After a longer stall, or a first frame far
 * into the move under `?freeze=`, the frames that follow run the rest, so no frame runs more
 * than this many steps of the simulation.
 */
export const PARTICLES_MAX_STEPS_PER_FRAME = 4;

/**
 * The User Timing mark of each prepared move: its detail holds the grid and the counts of the
 * preparation (the visible cells of each page, and the particles it flies).
 */
export const PARTICLES_MARK = 'prismdeck-effect-particles';

/** The flow's lengths are counted in half stage heights times FLOW_SPREAD. */
const FLOW_UNITS_PER_STAGE_HEIGHT = 2;
/**
 * How far the flow's eddies, its speeds and the lift reach, in half stage heights: the camera
 * pulls back to show several cards mid-move, and the flow reads at that distance.
 */
const FLOW_SPREAD = 3;
/**
 * The push a cell gets as it lifts off, and the wind it drifts on, in units of the flow per
 * progress unit, in the frame of the card left (x right, y down, z toward its viewer).
 */
const LIFT: Vec3 = [0.6, -0.35, 3.2];
const WIND: Vec3 = [0.6, -0.1, 0];
/**
 * Brightness of a glowing particle relative to its cell's mean color, so the cloud reads at
 * the distance the camera pulls back to. The layer's tone cap compresses where it adds up.
 */
const GLOW_GAIN = 1.5;

/** Bytes of the Counts block of matter-common.wgsl, and where its draw arguments start. */
const COUNTS_BYTES = 32;
const DRAW_ARGUMENTS_OFFSET = 16;
/** The counts read back for PARTICLES_MARK: visible cells of each page, and particles. */
const COUNTS_READ_BYTES = 12;
/**
 * The buffers the counts are read back through: a move prepared while the read of the move
 * before is pending reads through the other one. A move prepared while both reads are pending
 * reads none and marks nothing.
 */
const COUNTS_READ_BUFFERS = 2;
/** Bytes of a Particle record, a link (vec2u), a cell's color (u32), index (u32) and times. */
const PARTICLE_BYTES = 32;
const LINK_BYTES = 8;
const CELL_COLOR_BYTES = 4;
const CELL_INDEX_BYTES = 4;
const CELL_TIMES_BYTES = 8;
/** Bytes per column of `lines`: the visible cells of each page, and where its list starts. */
const LINE_BYTES = 16;
/** The pages a move reads: the card left and the card flown to. */
const PAGES = 2;
/** The workgroup sizes of particles-prepare.wgsl and particles-simulate.wgsl. */
const CLASSIFY_WORKGROUP = 8;
const LINE_WORKGROUP = 64;
const PARTICLE_WORKGROUP = 256;

const PREPARE_ENTRIES = [
  'classify',
  'countLines',
  'scanLines',
  'compactLines',
  'initParticles',
] as const;
type PrepareEntry = (typeof PREPARE_ENTRIES)[number];
const ADVANCE = 'advance';
/** The compute pass of each frame's steps: one descriptor, so a frame allocates none. */
const SIMULATE_PASS: GPUComputePassDescriptor = { label: 'particles simulate' };

/** The particles' shaders, each after the shared chunk, the Matter block and the common head. */
const HEAD = [SHARED, BLOCK, COMMON];

/** The preparation: classify, list and count the cells, and make the particles. */
const PREPARE_PROGRAM: ComputeProgram = {
  label: 'particles prepare',
  code: [...HEAD, PREPARE].join('\n'),
  groups: () => [
    [
      matterEntry(GPUShaderStage.COMPUTE),
      // Read texel by texel (textureLoad).
      {
        binding: 1,
        visibility: GPUShaderStage.COMPUTE,
        texture: { sampleType: 'unfilterable-float' },
      },
      {
        binding: 2,
        visibility: GPUShaderStage.COMPUTE,
        texture: { sampleType: 'unfilterable-float' },
      },
      storageEntry(3),
      storageEntry(4),
      storageEntry(5),
      storageEntry(6),
      storageEntry(7),
      storageEntry(8),
      storageEntry(9),
      {
        binding: 10,
        visibility: GPUShaderStage.COMPUTE,
        storageTexture: { access: 'write-only', format: CELL_MAP_FORMAT },
      },
    ],
  ],
};

/** The flow of each frame. */
const SIMULATE_PROGRAM: ComputeProgram = {
  label: 'particles simulate',
  code: [...HEAD, SIMULATE].join('\n'),
  groups: () => [
    [
      matterEntry(GPUShaderStage.COMPUTE),
      storageEntry(1),
      storageEntry(2, true),
      storageEntry(3, true),
    ],
  ],
};

/** The code of the particles' draw, both of whose programs read the one bind group. */
const DRAW_CODE = [...HEAD, GLOW, DRAW].join('\n');

/** The bind group of the particles' draw: the cards' targets and what the preparation filled. */
function drawGroups(): readonly (readonly GPUBindGroupLayoutEntry[])[] {
  const vertex = GPUShaderStage.VERTEX;
  const fragment = GPUShaderStage.FRAGMENT;
  return [
    [
      matterEntry(vertex | fragment),
      { binding: 1, visibility: fragment, sampler: { type: 'filtering' } },
      { binding: 2, visibility: fragment, texture: { sampleType: 'float' } },
      { binding: 3, visibility: fragment, texture: { sampleType: 'float' } },
      { binding: 4, visibility: vertex, buffer: { type: 'read-only-storage' } },
      { binding: 5, visibility: vertex, buffer: { type: 'read-only-storage' } },
      { binding: 6, visibility: vertex, buffer: { type: 'read-only-storage' } },
    ],
  ];
}

/** The particles' quads into the effect layer. */
const DRAW_PROGRAM: StageProgram = {
  label: 'particles draw',
  code: DRAW_CODE,
  vertexEntry: 'vs',
  fragmentEntry: 'fs',
  topology: 'triangle-strip',
  groups: drawGroups,
};

/** The same quads into the effect layer's depth, where their light shows. */
const PLACE_PROGRAM: StageProgram = {
  label: 'particles place',
  code: DRAW_CODE,
  vertexEntry: 'vs',
  fragmentEntry: 'place',
  topology: 'triangle-strip',
  groups: drawGroups,
};

/** Every program of the particles: the browser tests compile each. */
export const PARTICLES_PROGRAMS: {
  readonly prepare: ComputeProgram;
  readonly simulate: ComputeProgram;
  readonly draw: StageProgram;
  readonly place: StageProgram;
} = {
  prepare: PREPARE_PROGRAM,
  simulate: SIMULATE_PROGRAM,
  draw: DRAW_PROGRAM,
  place: PLACE_PROGRAM,
};

/**
 * The pipeline that draws the particles into the effect layer, 'over' its color: sprites that
 * glow add light, so none hides another behind it, and none writes the layer's depth.
 */
const PARTICLES_DRAW_KEY: PipelineKey = {
  program: DRAW_PROGRAM,
  blend: 'over',
  format: LAYER_COLOR_FORMAT,
  depth: LAYER_DEPTH_FORMAT,
  depthWrite: false,
};

/**
 * The pipeline that places the particles in the effect layer's depth after they are drawn: it
 * writes the depth of the nearest particle whose light shows at a texel and no color.
 */
const PARTICLES_PLACE_KEY: PipelineKey = {
  program: PLACE_PROGRAM,
  blend: 'over',
  format: LAYER_COLOR_FORMAT,
  depth: LAYER_DEPTH_FORMAT,
  colorWrite: false,
};

/** What every move uses, whatever its grid: made on the first prepare(). */
interface SharedBuffers {
  /** The Matter block, written by the preparation and by each frame. */
  readonly uniform: GPUBuffer;
  /** The Counts block, which the draw reads its arguments from. */
  readonly counts: GPUBuffer;
  /** Where the counts are read back for PARTICLES_MARK, COUNTS_READ_BUFFERS of them. */
  readonly reads: readonly GPUBuffer[];
  /** The sampler the particles read the card targets with, as the cards' faces do. */
  readonly sampler: GPUSampler;
}

/** What a grid's preparation fills, made for its columns and rows. */
interface GridStorage {
  readonly columns: number;
  readonly rows: number;
  readonly cellColor: GPUBuffer;
  readonly lines: GPUBuffer;
  readonly lists: GPUBuffer;
  readonly times: GPUBuffer;
  readonly cellMap: GPUTexture;
}

/** The particles' records and links, for up to `capacity` particles. */
interface ParticleStorage {
  readonly capacity: number;
  readonly particles: GPUBuffer;
  readonly links: GPUBuffer;
}

/** A move prepared, until the next prepare() or dispose(). */
interface PreparedMove {
  readonly state: EffectState;
  readonly grid: CellGrid;
  readonly capacity: number;
  readonly shared: SharedBuffers;
  readonly simulateGroup: GPUBindGroup;
  readonly drawGroup: GPUBindGroup;
  /** The fixed steps the frames recorded so far. */
  stepsDone: number;
}

class ParticlesEffect implements MatterEffect {
  readonly id = 'particles';
  readonly uses = { environment: false, edgeAa: false } as const;
  readonly built: Promise<void>;
  readonly #gpu: Gpu;
  readonly #pipelines: PipelineCache;
  readonly #block = new MatterBlock();
  readonly #cameraStorage = deckCameraStorage();
  #shared: SharedBuffers | null = null;
  #grid: GridStorage | null = null;
  #particles: ParticleStorage | null = null;
  #move: PreparedMove | null = null;
  /** The read-back buffers (SharedBuffers.reads) whose map is pending. */
  readonly #reading = new Set<GPUBuffer>();

  constructor(gpu: Gpu, pipelines: PipelineCache) {
    this.#gpu = gpu;
    this.#pipelines = pipelines;
    this.built = Promise.all([
      ...PREPARE_ENTRIES.map((entry) => pipelines.buildCompute(PREPARE_PROGRAM, entry)),
      pipelines.buildCompute(SIMULATE_PROGRAM, ADVANCE),
      pipelines.build(PARTICLES_DRAW_KEY),
      pipelines.build(PARTICLES_PLACE_KEY),
    ]).then(() => undefined);
  }

  ready(): boolean {
    const pipelines = this.#pipelines;
    return (
      PREPARE_ENTRIES.every((entry) => pipelines.getCompute(PREPARE_PROGRAM, entry) !== null) &&
      pipelines.getCompute(SIMULATE_PROGRAM, ADVANCE) !== null &&
      pipelines.get(PARTICLES_DRAW_KEY) !== null &&
      pipelines.get(PARTICLES_PLACE_KEY) !== null
    );
  }

  prepare(state: EffectState): void {
    this.#move = null;
    const layer = effectLayerSize(state.frame);
    const density = state.stage.width > 0 ? layer.width / state.stage.width : 1;
    const grid = particleGrid(state.frame.target, density);
    const capacity = Math.min(MAX_PARTICLES, grid.columns * grid.rows);
    const shared = this.#sharedBuffers();
    const storage = this.#gridStorage(grid);
    const particles = this.#particleStorage(capacity);
    const block = this.#block;
    block.cards(state.fromPose, state.toPose, state.stage, state.frame);
    this.#writeMove(state, grid, capacity);
    this.#writeFrame(state, 0, 0, 0);
    block.write(this.#gpu.device.queue, shared.uniform);

    const device = this.#gpu.device;
    const fromView = state.from.texture.createView();
    const toView = state.to.texture.createView();
    const prepareGroup = device.createBindGroup({
      label: 'particles prepare',
      layout: this.#pipelines.bindGroupLayout(PREPARE_PROGRAM, 0),
      entries: [
        { binding: 0, resource: { buffer: shared.uniform } },
        { binding: 1, resource: fromView },
        { binding: 2, resource: toView },
        { binding: 3, resource: { buffer: storage.cellColor } },
        { binding: 4, resource: { buffer: storage.lines } },
        { binding: 5, resource: { buffer: storage.lists } },
        { binding: 6, resource: { buffer: shared.counts } },
        { binding: 7, resource: { buffer: particles.particles } },
        { binding: 8, resource: { buffer: particles.links } },
        { binding: 9, resource: { buffer: storage.times } },
        { binding: 10, resource: storage.cellMap.createView() },
      ],
    });
    const encoder = device.createCommandEncoder({ label: 'particles prepare' });
    const pass = encoder.beginComputePass({ label: 'particles prepare' });
    pass.setBindGroup(0, prepareGroup);
    const lineGroups = Math.ceil((PAGES * grid.columns) / LINE_WORKGROUP);
    const dispatches: readonly (readonly [PrepareEntry, number, number, number])[] = [
      [
        'classify',
        Math.ceil(grid.columns / CLASSIFY_WORKGROUP),
        Math.ceil(grid.rows / CLASSIFY_WORKGROUP),
        PAGES,
      ],
      ['countLines', lineGroups, 1, 1],
      ['scanLines', 1, 1, 1],
      // One invocation per column, both pages: it writes the column's texels of the cell map.
      ['compactLines', Math.ceil(grid.columns / LINE_WORKGROUP), 1, 1],
      ['initParticles', Math.ceil(capacity / PARTICLE_WORKGROUP), 1, 1],
    ];
    for (const [entry, x, y, z] of dispatches) {
      pass.setPipeline(this.#computePipeline(PREPARE_PROGRAM, entry));
      pass.dispatchWorkgroups(x, y, z);
    }
    pass.end();
    const read = shared.reads.find((buffer) => !this.#reading.has(buffer)) ?? null;
    if (read !== null) {
      this.#reading.add(read);
      encoder.copyBufferToBuffer(shared.counts, 0, read, 0, COUNTS_READ_BYTES);
    }
    const move: PreparedMove = {
      state,
      grid,
      capacity,
      shared,
      simulateGroup: device.createBindGroup({
        label: 'particles simulate',
        layout: this.#pipelines.bindGroupLayout(SIMULATE_PROGRAM, 0),
        entries: [
          { binding: 0, resource: { buffer: shared.uniform } },
          { binding: 1, resource: { buffer: particles.particles } },
          { binding: 2, resource: { buffer: particles.links } },
          { binding: 3, resource: { buffer: shared.counts } },
        ],
      }),
      drawGroup: device.createBindGroup({
        label: 'particles draw',
        layout: this.#pipelines.bindGroupLayout(DRAW_PROGRAM, 0),
        entries: [
          { binding: 0, resource: { buffer: shared.uniform } },
          { binding: 1, resource: shared.sampler },
          { binding: 2, resource: fromView },
          { binding: 3, resource: toView },
          { binding: 4, resource: { buffer: storage.cellColor } },
          { binding: 5, resource: { buffer: particles.particles } },
          { binding: 6, resource: { buffer: particles.links } },
        ],
      }),
      stepsDone: 0,
    };
    device.queue.submit([encoder.finish()]);
    this.#move = move;
    if (read !== null) {
      this.#readCounts(read, grid);
    }
  }

  simulate(encoder: GPUCommandEncoder, t: number): void {
    const move = this.#prepared();
    const first = move.stepsDone;
    const count = stepsToRun(
      first,
      stepsAt(t, PARTICLES_TOTAL_STEPS),
      PARTICLES_MAX_STEPS_PER_FRAME,
    );
    this.#writeFrame(move.state, t, first, count);
    this.#block.write(this.#gpu.device.queue, move.shared.uniform);
    if (count === 0) {
      return;
    }
    const pass = encoder.beginComputePass(SIMULATE_PASS);
    pass.setPipeline(this.#computePipeline(SIMULATE_PROGRAM, ADVANCE));
    pass.setBindGroup(0, move.simulateGroup);
    pass.dispatchWorkgroups(Math.ceil(move.capacity / PARTICLE_WORKGROUP));
    pass.end();
    move.stepsDone = first + count;
  }

  draw(pass: GPURenderPassEncoder, _t: number): void {
    const move = this.#prepared();
    const draw = this.#pipelines.get(PARTICLES_DRAW_KEY);
    const place = this.#pipelines.get(PARTICLES_PLACE_KEY);
    if (draw === null || place === null) {
      return;
    }
    // The colors first, tested against the cleared depth alone; then the depth.
    this.#drawWith(pass, draw, move);
    this.#drawWith(pass, place, move);
  }

  /** One indirect draw of every particle of `move` with `pipeline`. */
  #drawWith(pass: GPURenderPassEncoder, pipeline: GPURenderPipeline, move: PreparedMove): void {
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, move.drawGroup);
    pass.drawIndirect(move.shared.counts, DRAW_ARGUMENTS_OFFSET);
  }

  cellMap(): GPUTexture | null {
    return this.#grid?.cellMap ?? null;
  }

  dispose(): void {
    this.#move = null;
    const shared = this.#shared;
    const grid = this.#grid;
    const particles = this.#particles;
    this.#shared = null;
    this.#grid = null;
    this.#particles = null;
    // A read back in progress fails with its buffer and ends the read.
    for (const read of shared?.reads ?? []) {
      read.destroy();
    }
    shared?.uniform.destroy();
    shared?.counts.destroy();
    if (grid !== null) {
      for (const buffer of [grid.cellColor, grid.lines, grid.lists, grid.times]) {
        buffer.destroy();
      }
      grid.cellMap.destroy();
    }
    particles?.particles.destroy();
    particles?.links.destroy();
  }

  #prepared(): PreparedMove {
    const move = this.#move;
    if (move === null) {
      throw new Error('The particles effect was recorded without a prepared move');
    }
    return move;
  }

  #computePipeline(program: ComputeProgram, entry: string): GPUComputePipeline {
    const pipeline = this.#pipelines.getCompute(program, entry);
    if (pipeline === null) {
      throw new Error(`The particles effect ran ${entry} before its pipeline was built`);
    }
    return pipeline;
  }

  /** Writes the members of the Matter block a move fixes: its flow, its grid and its seed. */
  #writeMove(state: EffectState, grid: CellGrid, capacity: number): void {
    const { floats, words } = this.#block;
    const unit = (state.stage.height / FLOW_UNITS_PER_STAGE_HEIGHT) * FLOW_SPREAD;
    const { rotation } = state.fromPose;
    floats.set(scaled(rotateVector(rotation, LIFT), unit), MATTER_AT.lift);
    floats.set(scaled(rotateVector(rotation, WIND), unit), MATTER_AT.wind);
    floats[MATTER_AT.stage + 2] = unit;
    floats[MATTER_AT.stage + 3] = GLOW_GAIN;
    words[MATTER_AT.grid] = grid.columns;
    words[MATTER_AT.grid + 1] = grid.rows;
    words[MATTER_AT.grid + 2] = grid.columns * grid.rows;
    words[MATTER_AT.grid + 3] = seedBits(state.seed);
    words[MATTER_AT.steps + 2] = capacity;
    floats[MATTER_AT.timing + 1] = 1 / PARTICLES_TOTAL_STEPS;
  }

  /** Writes the members of the Matter block a frame at progress `t` sets. */
  #writeFrame(state: EffectState, t: number, firstStep: number, steps: number): void {
    const { floats, words } = this.#block;
    const camera: DeckCamera = deckCamera(state.camera(t), state.stage, this.#cameraStorage);
    this.#block.camera(camera);
    words[MATTER_AT.steps] = firstStep;
    words[MATTER_AT.steps + 1] = steps;
    floats[MATTER_AT.timing] = t;
    floats[MATTER_AT.timing + 2] = targetWeight(t);
  }

  #sharedBuffers(): SharedBuffers {
    if (this.#shared === null) {
      const device = this.#gpu.device;
      this.#shared = {
        uniform: device.createBuffer({
          label: 'particles uniforms',
          size: MATTER_UNIFORM_BYTES,
          usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
        }),
        counts: device.createBuffer({
          label: 'particles counts',
          size: COUNTS_BYTES,
          usage: storageUsage() | GPUBufferUsage.INDIRECT,
        }),
        reads: Array.from({ length: COUNTS_READ_BUFFERS }, (_, index) =>
          device.createBuffer({
            label: `particles counts (read back ${index + 1})`,
            size: COUNTS_READ_BYTES,
            usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
          }),
        ),
        // Mipmapped as the cards' faces are read, so a particle shows its texels alike.
        sampler: linearClampSampler(device, 'particles', 'linear'),
      };
    }
    return this.#shared;
  }

  /**
   * The buffers and the cell map of `grid`, made anew when its columns or rows change. Called
   * outside any frame, after the frames that used the old ones were submitted.
   */
  #gridStorage(grid: CellGrid): GridStorage {
    const made = this.#grid;
    if (made !== null && made.columns === grid.columns && made.rows === grid.rows) {
      return made;
    }
    this.#grid = null;
    if (made !== null) {
      for (const buffer of [made.cellColor, made.lines, made.lists, made.times]) {
        buffer.destroy();
      }
      made.cellMap.destroy();
    }
    const device = this.#gpu.device;
    const cells = grid.columns * grid.rows;
    const buffer = (label: string, size: number): GPUBuffer =>
      device.createBuffer({ label: `particles ${label}`, size, usage: storageUsage() });
    const storage: GridStorage = {
      columns: grid.columns,
      rows: grid.rows,
      cellColor: buffer('cell colors', PAGES * cells * CELL_COLOR_BYTES),
      lines: buffer('lines', grid.columns * LINE_BYTES),
      lists: buffer('lists', PAGES * cells * CELL_INDEX_BYTES),
      times: buffer('cell times', cells * CELL_TIMES_BYTES),
      cellMap: device.createTexture({
        label: `particles cell map ${grid.columns}×${grid.rows}`,
        size: [grid.columns, grid.rows],
        format: CELL_MAP_FORMAT,
        usage: cellMapUsage(),
      }),
    };
    this.#grid = storage;
    return storage;
  }

  /** The records of `capacity` particles, made anew when more are needed. */
  #particleStorage(capacity: number): ParticleStorage {
    const made = this.#particles;
    if (made !== null && made.capacity >= capacity) {
      return made;
    }
    this.#particles = null;
    made?.particles.destroy();
    made?.links.destroy();
    const device = this.#gpu.device;
    const storage: ParticleStorage = {
      capacity,
      particles: device.createBuffer({
        label: 'particles',
        size: capacity * PARTICLE_BYTES,
        usage: storageUsage(),
      }),
      links: device.createBuffer({
        label: 'particles links',
        size: capacity * LINK_BYTES,
        usage: storageUsage(),
      }),
    };
    this.#particles = storage;
    return storage;
  }

  /**
   * Maps the counts the preparation copied into `read`, once submitted, and marks
   * PARTICLES_MARK; `read` is free for another move's read afterwards.
   */
  #readCounts(read: GPUBuffer, grid: CellGrid): void {
    read.mapAsync(GPUMapMode.READ).then(
      () => {
        const [sourceCells = 0, destinationCells = 0, particles = 0] = new Uint32Array(
          read.getMappedRange().slice(0),
        );
        read.unmap();
        this.#reading.delete(read);
        performance.mark(PARTICLES_MARK, {
          detail: { ...grid, sourceCells, destinationCells, particles },
        });
      },
      () => {
        this.#reading.delete(read);
      },
    );
  }
}

/** The particles effect of `gpu`'s device, which starts building its pipelines at once. */
export function createParticles(gpu: Gpu, pipelines: PipelineCache): MatterEffect {
  return new ParticlesEffect(gpu, pipelines);
}
