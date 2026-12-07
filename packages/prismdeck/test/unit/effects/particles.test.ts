import { fakeGpu, stubGpuGlobals } from '../../fakes/gpu.ts';
import {
  ARRIVE_FIRST,
  ARRIVE_SPAN,
  DEPART_SPAN,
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
  PARTICLES_TOTAL_STEPS,
  createParticles,
} from '../../../src/runtime/effects/matter/particles.ts';
import COMMON from '../../../src/runtime/effects/matter/shaders/matter-common.wgsl?raw';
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
  expect(prepared).toContain('copy particles counts');
  expect(prepared.at(-1)).toBe('submit 1');
  expect(effect.cellMap()?.label).toBe(`particles cell map ${grid.columns}×${grid.rows}`);
  await vi.waitFor(() => {
    expect(marks).toHaveBeenCalledWith(PARTICLES_MARK, {
      detail: expect.objectContaining({ sourceCells: 90, destinationCells: 120, particles: 120 }),
    });
  });
});

test('the simulation steps from the steps done to those of the progress, none when frozen', async () => {
  const { gpu, calls, effect } = await particlesOn();
  effect.prepare(effectState(gpu));
  const steps = (): number[] =>
    calls.writes
      .filter(({ buffer }) => buffer === 'particles uniforms')
      .map(({ data }) => new Uint32Array(Float32Array.from(data).buffer)[73] ?? -1);
  const dispatches = (from: number): number =>
    calls.log.slice(from).filter((line) => line === 'compute particles simulate').length;

  let start = calls.log.length;
  effect.simulate(gpu.device.createCommandEncoder(), 0.5);
  expect(dispatches(start)).toBe(1);
  expect(steps().at(-1)).toBe(PARTICLES_TOTAL_STEPS / 2);
  start = calls.log.length;
  effect.simulate(gpu.device.createCommandEncoder(), 0.5);
  expect(dispatches(start)).toBe(0);
  expect(steps().at(-1)).toBe(0);
  effect.simulate(gpu.device.createCommandEncoder(), 1);
  expect(steps().at(-1)).toBe(PARTICLES_TOTAL_STEPS / 2);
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

/** The value of WGSL constant `name` in matter-common.wgsl. */
function wgslConstant(name: string): number {
  const match = new RegExp(`const ${name}: [fu]32 = ([0-9.]+)u?;`).exec(COMMON);
  if (match?.[1] === undefined) {
    throw new Error(`matter-common.wgsl declares no ${name}`);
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
});
