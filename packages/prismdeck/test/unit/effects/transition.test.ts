import { FAKE_CANVAS_FORMAT, fakeGpu, stubGpuGlobals } from '../../fakes/gpu.ts';
import { PAGE_MOVE_IDS } from '../../../src/deck-data.ts';
import { PRESETS } from '../../../src/config/presets.ts';
import { hexToSrgb } from '../../../src/runtime/stage/color.ts';
import { PipelineCache } from '../../../src/runtime/stage/webgpu/pipelines.ts';
import { UniformRing } from '../../../src/runtime/stage/webgpu/uniforms.ts';
import {
  REFERENCE_STAGE_HEIGHT_PX,
  SCREEN_TRANSITION_IDS,
  type SideColors,
  TRANSITION_BODIES,
  TRANSITION_PROGRAMS,
  TRANSITION_UNIFORM_BYTES,
  TransitionPass,
  isScreenTransitionId,
  transitionOutput,
  transitionSource,
  transitionUniforms,
} from '../../../src/runtime/effects/transitions/transition.ts';

const COLORS: SideColors = {
  from: { a: [1, 0, 0], b: [0, 1, 0], spectrum: false },
  to: { a: [0, 0, 1], b: [1, 1, 0], spectrum: true },
};
const CANVAS = { width: 1920, height: 1080 };

/** The progress the uniform block of a glitch-slit frame at `progress` carries. */
function progressCarried(progress: number): number {
  return transitionUniforms('glitch-slit', progress, COLORS, 0.5, CANVAS)[0] ?? Number.NaN;
}

/** What the entry point shows at `progress`, after its CPU reference. */
function shownAt(progress: number): string {
  return transitionOutput(progress, 'from', 'mixed', 'to');
}

/** How many times `pattern` (global) matches `code`. */
function count(code: string, pattern: RegExp): number {
  return code.match(pattern)?.length ?? 0;
}

/** The members of `block` from `start` up to `end`, as plain numbers. */
function members(block: Float32Array, start: number, end: number): number[] {
  return Array.from(block.subarray(start, end));
}

beforeEach(() => {
  stubGpuGlobals();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

test('the screen-space transitions are the page moves but particles', () => {
  expect(SCREEN_TRANSITION_IDS).toEqual(PAGE_MOVE_IDS.filter((id) => id !== 'particles'));
  expect(isScreenTransitionId('neon-burn')).toBe(true);
  expect(isScreenTransitionId('particles')).toBe(false);
  expect(isScreenTransitionId('grand-tour')).toBe(false);
});

test('page-curl samples the page leaving only on its face, so no text shows mirrored', () => {
  // `uv0` is the point of the page leaving under the curled underside and the flipped part;
  // sampling it there would draw that page's text mirrored.
  const samples = TRANSITION_BODIES['page-curl'].match(/getFromColor\(\s*(\w+)\s*\)/g) ?? [];
  expect(samples.length).toBeGreaterThan(0);
  expect(samples.filter((call) => /\(\s*uv0\s*\)/.test(call))).toEqual([]);
});

test('every transition body defines fn transition(uv: vec2f) -> vec4f', () => {
  const programs = SCREEN_TRANSITION_IDS.map((id) => {
    const code = transitionSource(TRANSITION_BODIES[id]);
    return {
      id,
      defines: /^fn transition\(uv: vec2f\) -> vec4f \{$/m.test(TRANSITION_BODIES[id]),
      transitions: count(code, /^fn transition\(/gm),
      fragments: count(code, /^@fragment\s+fn fs\(/gm),
      vertices: count(code, /^@vertex\s+fn fullscreen\(/gm),
      program: TRANSITION_PROGRAMS[id].code === code,
    };
  });
  expect(programs).toEqual(
    SCREEN_TRANSITION_IDS.map((id) => ({
      id,
      defines: true,
      transitions: 1,
      fragments: 1,
      vertices: 1,
      program: true,
    })),
  );
});

test('progress 0 shows the departing view and 1 the destination view', () => {
  // The uniforms carry the progress as it is within 0..1, and clamp it outside.
  expect([0, 0.375, 1, -0.25, 1.5].map(progressCarried)).toEqual([0, 0.375, 1, 0, 1]);
  // The entry point clamps the progress again and picks the views at the ends.
  const entry = transitionSource('');
  expect(entry).toMatch(/let progress = clamp\(u\.progress, 0\.0, 1\.0\);/);
  expect(entry).toMatch(/select\(rest, transition\(uv\), moving\)/);
  // The CPU reference of the entry point's choice.
  expect([-1, 0, 0.5, 1, 2].map(shownAt)).toEqual(['from', 'from', 'mixed', 'to', 'to']);
});

test('the uniform block holds the progress, the stage, the seed and both sides’ colors', () => {
  const block = transitionUniforms('neon-burn', 0.25, COLORS, 0.75, CANVAS);
  expect(block.byteLength).toBe(TRANSITION_UNIFORM_BYTES);
  const ratio = CANVAS.width / CANVAS.height;
  // progress, ratio, seed, fromSpectrum
  expect(members(block, 0, 4)).toEqual([0.25, Math.fround(ratio), 0.75, 0]);
  // size (reference px), origin, resolution, toSpectrum
  expect(members(block, 4, 11)).toEqual([
    Math.fround(ratio * REFERENCE_STAGE_HEIGHT_PX),
    REFERENCE_STAGE_HEIGHT_PX,
    0.5,
    0.5,
    CANVAS.width,
    CANVAS.height,
    1,
  ]);
  // fromA, fromB, toA, toB
  expect(members(block, 12, 15)).toEqual([1, 0, 0]);
  expect(members(block, 16, 19)).toEqual([0, 1, 0]);
  expect(members(block, 20, 23)).toEqual([0, 0, 1]);
  expect(members(block, 24, 27)).toEqual([1, 1, 0]);
  // The spectrum, sRGB-encoded.
  const spectrum = PRESETS.neon.colors.spectrum.map((hex) => hexToSrgb(hex).map(Math.fround));
  spectrum.forEach((color, index) => {
    expect(members(block, 28 + index * 4, 31 + index * 4)).toEqual(color);
  });
});

test('a block written into a reused block keeps that buffer and the values of a new block', () => {
  const into = new Float32Array(TRANSITION_UNIFORM_BYTES / Float32Array.BYTES_PER_ELEMENT);
  into.fill(Number.NaN);
  const fresh = [...transitionUniforms('page-curl', 0.4, COLORS, 0.3, CANVAS)];
  const first = transitionUniforms('page-curl', 0.4, COLORS, 0.3, CANVAS, into);
  const swapped = { from: COLORS.to, to: COLORS.from };
  const other = transitionUniforms(
    'neon-burn',
    0.9,
    swapped,
    0.8,
    { width: 800, height: 600 },
    into,
  );
  const again = transitionUniforms('page-curl', 0.4, COLORS, 0.3, CANVAS, into);
  expect([first, other, again].map((block) => block === into)).toEqual([true, true, true]);
  expect([...again]).toEqual(fresh);
});

/** A TransitionPass on a fake device, and the fakes' calls. */
function transitionPassOn(holdBuilds = false) {
  const fake = fakeGpu({ holdBuilds });
  const { device } = fake.gpu;
  const pipelines = new PipelineCache(device);
  const uniforms = new UniformRing(device, 4 * 256);
  const pass = new TransitionPass(device, pipelines, uniforms, FAKE_CANVAS_FORMAT);
  const view = (label: string): GPUTexture =>
    device.createTexture({ label, size: [16, 9], format: 'rgba8unorm', usage: 0 });
  const recorder = device
    .createCommandEncoder()
    .beginRenderPass({ label: 'test', colorAttachments: [] });
  return { ...fake, device, pass, uniforms, view, recorder };
}

/**
 * Counts, from now on, the calls of `device` and of `textures` that make a GPU object.
 */
function objectsMade(device: GPUDevice, textures: readonly GPUTexture[]): () => number {
  const spies = [
    vi.spyOn(device, 'createBindGroup'),
    vi.spyOn(device, 'createBindGroupLayout'),
    vi.spyOn(device, 'createBuffer'),
    vi.spyOn(device, 'createPipelineLayout'),
    vi.spyOn(device, 'createRenderPipelineAsync'),
    vi.spyOn(device, 'createSampler'),
    vi.spyOn(device, 'createShaderModule'),
    vi.spyOn(device, 'createTexture'),
    ...textures.map((texture) => vi.spyOn(texture, 'createView')),
  ];
  for (const spy of spies) {
    spy.mockClear();
  }
  return () => spies.reduce((sum, spy) => sum + spy.mock.calls.length, 0);
}

test('preparing a move makes the bind group once; frames create no GPU objects', async () => {
  const { device, pass, uniforms, view, recorder, calls } = transitionPassOn();
  await pass.build();
  const from = view('from');
  const to = view('to');
  const bindGroups = vi.spyOn(device, 'createBindGroup');
  pass.prepare(from, to);
  pass.prepare(from, to);
  expect(bindGroups).toHaveBeenCalledTimes(1);

  const made = objectsMade(device, [from, to]);
  calls.log.length = 0;
  for (const [frame, id] of SCREEN_TRANSITION_IDS.entries()) {
    uniforms.begin();
    pass.draw(
      recorder,
      id,
      transitionUniforms(id, frame / SCREEN_TRANSITION_IDS.length, COLORS, 0.5, CANVAS),
    );
  }
  expect(made()).toBe(0);
  expect(calls.log).toEqual(
    SCREEN_TRANSITION_IDS.flatMap((id) => [
      `  pipeline transition ${id} (replace|${FAKE_CANVAS_FORMAT}|none)`,
      '  draw 3',
    ]),
  );
  const pushed = calls.writes.filter(({ buffer }) => buffer === 'prismdeck uniforms');
  expect(pushed).toHaveLength(SCREEN_TRANSITION_IDS.length);
  expect(pushed[0]?.data).toHaveLength(TRANSITION_UNIFORM_BYTES / Float32Array.BYTES_PER_ELEMENT);
});

test('a TransitionPass makes no GPU object until it builds', async () => {
  const { device } = fakeGpu().gpu;
  const pipelines = new PipelineCache(device);
  const uniforms = new UniformRing(device, 4 * 256);
  const made = objectsMade(device, []);
  const pass = new TransitionPass(device, pipelines, uniforms, FAKE_CANVAS_FORMAT);
  expect(made()).toBe(0);
  await pass.build();
  expect(made()).toBeGreaterThan(0);
});

test('a transition is ready once its pipeline is built and draws nothing before', async () => {
  const { pass, view, recorder, calls, uniforms } = transitionPassOn(true);
  const building = pass.build();
  expect(SCREEN_TRANSITION_IDS.map((id) => pass.ready(id))).toEqual(
    SCREEN_TRANSITION_IDS.map(() => false),
  );
  pass.prepare(view('from'), view('to'));
  calls.log.length = 0;
  uniforms.begin();
  pass.draw(recorder, 'page-curl', transitionUniforms('page-curl', 0.5, COLORS, 0, CANVAS));
  expect(calls.log).toEqual([]);
  expect(calls.writes.filter(({ buffer }) => buffer === 'prismdeck uniforms')).toEqual([]);

  calls.finishBuilds();
  await building;
  expect(SCREEN_TRANSITION_IDS.every((id) => pass.ready(id))).toBe(true);
});

test('a transition draws nothing before a pair of views is prepared', async () => {
  const { pass, recorder, calls, uniforms } = transitionPassOn();
  await pass.build();
  calls.log.length = 0;
  uniforms.begin();
  pass.draw(recorder, 'neon-burn', transitionUniforms('neon-burn', 0.5, COLORS, 0, CANVAS));
  expect(calls.log).toEqual([]);
});
