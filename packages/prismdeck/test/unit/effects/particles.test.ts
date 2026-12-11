import { type FakeCalls, fakeGpu, stubGpuGlobals } from '../../fakes/gpu.ts';
import {
  ARRIVE_FIRST,
  ARRIVE_SPAN,
  DEPART_SPAN,
  UNCARRIED_FADE_SPAN,
} from '../../../src/runtime/effects/matter/cells.ts';
import {
  MAX_PARTICLES,
  WAVE_ACROSS,
  WAVE_JITTER,
  WAVE_NOISE_SCALE,
  WAVE_RAGGED,
  WAVE_SLANT,
  WAVE_START,
  particleGrid,
} from '../../../src/runtime/effects/matter/particle-cells.ts';
import {
  PARTICLES_MARK,
  PARTICLES_MAX_STEPS_PER_FRAME,
  PARTICLES_TOTAL_STEPS,
  createParticles,
} from '../../../src/runtime/effects/matter/particles.ts';
import COMMON from '../../../src/runtime/effects/matter/shaders/matter-common.wgsl?raw';
import CARD_MASK from '../../../src/runtime/stage/webgpu/shaders/card-mask.wgsl?raw';
import { PipelineCache } from '../../../src/runtime/stage/webgpu/pipelines.ts';
import { SMALL_DENSITY, effectState } from './effect-state.ts';

/** The counts the fake device reads back: visible cells of each page, then particles. */
const COUNTS = Uint32Array.of(90, 120, 120);

beforeEach(() => {
  stubGpuGlobals();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** A particles effect on fake GPU objects, its pipelines built. */
async function particlesOn() {
  const { gpu, calls } = fakeGpu({ readBack: COUNTS.buffer });
  const effect = createParticles(gpu, new PipelineCache(gpu.device));
  await effect.built;
  return { gpu, calls, effect };
}

test('the preparation lists the cells, makes the particles and submits on its own', async () => {
  const { gpu, calls, effect } = await particlesOn();
  const state = effectState(gpu);
  const grid = particleGrid(state.frame.target, SMALL_DENSITY);
  const marks = vi.spyOn(performance, 'mark');
  const start = calls.log.length;
  effect.prepare(state);
  const prepared = calls.log.slice(start);
  expect(prepared.filter((line) => line.startsWith('  pipeline'))).toEqual([
    '  pipeline particles prepare (classify)',
    '  pipeline particles prepare (countLines)',
    '  pipeline particles prepare (scanLines)',
    '  pipeline particles prepare (compactLines)',
    '  pipeline particles prepare (initParticles)',
  ]);
  expect(prepared).toContain(
    `  dispatch ${Math.ceil(grid.columns / 8)}×${Math.ceil(grid.rows / 8)}×2`,
  );
  // One invocation per column lists the column's cells of both pages and writes its texels.
  const compact = prepared.indexOf('  pipeline particles prepare (compactLines)');
  expect(prepared[compact + 1]).toBe(`  dispatch ${Math.ceil(grid.columns / 64)}×1×1`);
  expect(prepared).toContain('copy particles counts');
  expect(prepared.at(-1)).toBe('submit 1');
  expect(effect.cellMap()?.label).toBe(`particles cell map ${grid.columns}×${grid.rows}`);
  // Per cell: the times, and whether a particle carries it off the card left and onto the card
  // flown to.
  expect(effect.cellMap()?.format).toBe('rgba32float');
  await vi.waitFor(() => {
    expect(marks).toHaveBeenCalledWith(PARTICLES_MARK, {
      detail: expect.objectContaining({ sourceCells: 90, destinationCells: 120, particles: 120 }),
    });
  });
});

test('a move prepared while the move before reads its counts back still marks its own', async () => {
  const { gpu, calls, effect } = await particlesOn();
  // The maps of the read-back buffers stay pending until the test settles them.
  const pending: (() => void)[] = [];
  const createBuffer = gpu.device.createBuffer.bind(gpu.device);
  vi.spyOn(gpu.device, 'createBuffer').mockImplementation((descriptor) => {
    const buffer = createBuffer(descriptor);
    if (descriptor.label?.includes('read back') === true) {
      vi.spyOn(buffer, 'mapAsync').mockImplementation(
        () =>
          new Promise<undefined>((resolve) => {
            pending.push(() => {
              resolve(undefined);
            });
          }),
      );
    }
    return buffer;
  });
  const marks = vi.spyOn(performance, 'mark');
  const start = calls.log.length;
  effect.prepare(effectState(gpu));
  effect.prepare(effectState(gpu, 0.75));
  expect(calls.log.slice(start).filter((line) => line === 'copy particles counts')).toHaveLength(2);
  expect(pending).toHaveLength(2);
  for (const settle of pending) {
    settle();
  }
  await vi.waitFor(() => {
    expect(marks.mock.calls.filter(([name]) => name === PARTICLES_MARK)).toHaveLength(2);
  });
});

/** The words of the Matter block each frame wrote: its first step, and the steps it ran. */
const FIRST_STEP_WORD = 72;
const STEPS_WORD = 73;

/** The (first step, steps run) each write of the particles' uniforms holds, in order. */
function stepsWritten(calls: FakeCalls): (readonly [number, number])[] {
  return calls.writes
    .filter(({ buffer }) => buffer === 'particles uniforms')
    .map(({ data }) => {
      const words = new Uint32Array(Float32Array.from(data).buffer);
      return [words[FIRST_STEP_WORD] ?? -1, words[STEPS_WORD] ?? -1] as const;
    });
}

test('the simulation steps from the steps done to those of the progress, none when frozen', async () => {
  const { gpu, calls, effect } = await particlesOn();
  effect.prepare(effectState(gpu));
  const dispatches = (from: number): number =>
    calls.log.slice(from).filter((line) => line === 'compute particles simulate').length;

  // 0.025 and 0.05 of the move: 3 and 6 steps reached, each within a frame's most.
  let start = calls.log.length;
  effect.simulate(gpu.device.createCommandEncoder(), 0.025);
  expect(dispatches(start)).toBe(1);
  expect(stepsWritten(calls).at(-1)).toEqual([0, 3]);
  start = calls.log.length;
  effect.simulate(gpu.device.createCommandEncoder(), 0.025);
  expect(dispatches(start)).toBe(0);
  expect(stepsWritten(calls).at(-1)).toEqual([3, 0]);
  effect.simulate(gpu.device.createCommandEncoder(), 0.05);
  expect(stepsWritten(calls).at(-1)).toEqual([3, 3]);
});

test('after a stall a frame runs at most PARTICLES_MAX_STEPS_PER_FRAME steps, the later frames the rest', async () => {
  const { gpu, calls, effect } = await particlesOn();
  effect.prepare(effectState(gpu));
  // The first frame of the move comes at 0.9 (a stall, or `?freeze=0.9`): 108 steps are due.
  const due = Math.floor(0.9 * PARTICLES_TOTAL_STEPS);
  const ran: number[] = [];
  let done = 0;
  while (done < due && ran.length <= due) {
    effect.simulate(gpu.device.createCommandEncoder(), 0.9);
    const [first = -1, count = 0] = stepsWritten(calls).at(-1) ?? [];
    expect(first).toBe(done);
    ran.push(count);
    done += count;
  }
  expect(Math.max(...ran)).toBe(PARTICLES_MAX_STEPS_PER_FRAME);
  expect(done).toBe(due);
  expect(ran).toHaveLength(Math.ceil(due / PARTICLES_MAX_STEPS_PER_FRAME));
  effect.simulate(gpu.device.createCommandEncoder(), 0.9);
  expect(stepsWritten(calls).at(-1)).toEqual([due, 0]);
});

test('the draw lights the particles, then places them in the layer’s depth, from the counts', async () => {
  const { gpu, calls, effect } = await particlesOn();
  effect.prepare(effectState(gpu));
  const encoder = gpu.device.createCommandEncoder();
  const view = gpu.device
    .createTexture({ label: 'layer', size: [8, 8], format: 'rgba16float', usage: 0 })
    .createView();
  const pass = encoder.beginRenderPass({
    colorAttachments: [{ view, loadOp: 'clear', storeOp: 'store' }],
  });
  const start = calls.log.length;
  effect.draw(pass, 0.5);
  expect(calls.log.slice(start)).toEqual([
    '  pipeline particles draw (over|rgba16float|depth24plus|no-depth-write)',
    '  draw indirect particles counts at 16',
    '  pipeline particles place (over|rgba16float|depth24plus|no-color-write)',
    '  draw indirect particles counts at 16',
  ]);
});

test('a second move of the same grid reuses the buffers and the cell map', async () => {
  const { gpu, effect } = await particlesOn();
  effect.prepare(effectState(gpu));
  const buffers = vi.spyOn(gpu.device, 'createBuffer');
  const textures = vi.spyOn(gpu.device, 'createTexture');
  const state = effectState(gpu, 0.75);
  textures.mockClear();
  effect.prepare(state);
  expect(buffers).not.toHaveBeenCalled();
  expect(textures).not.toHaveBeenCalled();
});

/** The value of WGSL constant `name` in `code`, matter-common.wgsl unless given. */
function wgslConstant(name: string, code = COMMON): number {
  const match = new RegExp(`const ${name}: [fu]32 = ([0-9.]+)u?;`).exec(code);
  if (match?.[1] === undefined) {
    throw new Error(`The WGSL declares no ${name}`);
  }
  return Number(match[1]);
}

test('the WGSL times the cells with the constants of particle-cells.ts', () => {
  const constants = {
    DEPART_SPAN,
    ARRIVE_FIRST,
    ARRIVE_SPAN,
    WAVE_START,
    WAVE_ACROSS,
    WAVE_SLANT,
    WAVE_RAGGED,
    WAVE_JITTER,
    WAVE_NOISE_SCALE,
  };
  for (const [name, value] of Object.entries(constants)) {
    expect({ name, value: wgslConstant(name) }).toEqual({ name, value });
  }
  expect(MAX_PARTICLES).toBe(200_000);
  // The cards' mask fades the cells no particle carries over the span of cells.ts.
  expect(wgslConstant('UNCARRIED_FADE_SPAN', CARD_MASK)).toBe(UNCARRIED_FADE_SPAN);
});
