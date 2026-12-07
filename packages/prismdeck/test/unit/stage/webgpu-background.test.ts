import { fakeGpu, stubGpuGlobals } from '../../fakes/gpu.ts';
import { PRESETS } from '../../../src/config/presets.ts';
import { BACKGROUND_IDS } from '../../../src/deck-data.ts';
import {
  type AccentUniforms,
  SPECTRUM_COLORS,
} from '../../../src/runtime/stage/accent-uniforms.ts';
import { type Vec3, luminance, raiseEncoded } from '../../../src/runtime/stage/color.ts';
import { BACKGROUND_MAX_LUMINANCE } from '../../../src/runtime/stage/constants.ts';
import {
  BACKGROUND_DITHER,
  BACKGROUND_EMIT_LUMINANCE,
  BACKGROUND_FRAME_BYTES,
  BACKGROUND_STEADY_BYTES,
  BackgroundPass,
  backgroundKey,
} from '../../../src/runtime/stage/webgpu/background.ts';
import { PipelineCache } from '../../../src/runtime/stage/webgpu/pipelines.ts';
import { LDR_FORMAT } from '../../../src/runtime/stage/webgpu/textures.ts';
import { UniformRing } from '../../../src/runtime/stage/webgpu/uniforms.ts';

const ACCENT: AccentUniforms = { colorA: [1, 2, 3], colorB: [4, 5, 6], spectrumMix: 0.25 };
const SIZE = { width: 960, height: 540 };
const UNIFORM_BYTES = 4096;
const SPECTRUM_SIZE = PRESETS.neon.colors.spectrum.length;
/** Floats of one spectrum color in the steady block: a vec4f each. */
const SPECTRUM_STRIDE = 4;

beforeEach(() => {
  stubGpuGlobals();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

/** A BackgroundPass of `aurora` on a fake device, with its pipeline built when `built`. */
async function auroraPass(built: boolean) {
  const { gpu, calls } = fakeGpu();
  const { device } = gpu;
  const pipelines = new PipelineCache(device);
  const uniforms = new UniformRing(device, UNIFORM_BYTES);
  const background = new BackgroundPass(device, pipelines, uniforms, 'aurora');
  if (built) {
    await pipelines.build(backgroundKey('aurora', LDR_FORMAT));
  }
  const encoder = device.createCommandEncoder();
  const view = device.createTexture({
    label: 'target',
    size: [1, 1],
    format: LDR_FORMAT,
    usage: 0,
  });
  const pass = encoder.beginRenderPass({
    colorAttachments: [{ view: view.createView(), loadOp: 'clear', storeOp: 'store' }],
  });
  return { background, pass, calls };
}

/** `color` scaled by `factor`. */
function scaled(color: Vec3, factor: number): Vec3 {
  return [color[0] * factor, color[1] * factor, color[2] * factor];
}

test('every variant has a program of its own that writes without blending', () => {
  const programs = new Set(BACKGROUND_IDS.map((id) => backgroundKey(id, LDR_FORMAT).program));
  expect(programs.size).toBe(BACKGROUND_IDS.length);
  for (const id of BACKGROUND_IDS) {
    const key = backgroundKey(id, LDR_FORMAT);
    expect(key).toMatchObject({ blend: 'replace', format: LDR_FORMAT, depth: null });
    expect(key.program.code).toContain('@vertex\nfn fullscreen(');
    expect(key.program.code).toContain(`const SPECTRUM_SIZE: u32 = ${SPECTRUM_SIZE}u;`);
    expect(key.program.code).toContain('fn emit(');
    expect(key.program.code.match(/@fragment\s+fn background\(/g)).toHaveLength(1);
    expect([key.program.vertexEntry, key.program.fragmentEntry]).toEqual([
      'fullscreen',
      'background',
    ]);
  }
});

test('every background pixel stays at or below the luminance cap after dithering', () => {
  // The shader writes luminance up to BACKGROUND_EMIT_LUMINANCE; the dither and the 8-bit
  // store raise an encoded channel by under one code value. A gray rises most.
  const gray: Vec3 = [1, 1, 1];
  expect(
    luminance(raiseEncoded(scaled(gray, BACKGROUND_EMIT_LUMINANCE), BACKGROUND_DITHER)),
  ).toBeCloseTo(BACKGROUND_MAX_LUMINANCE, 12);
  const hues: readonly Vec3[] = [...SPECTRUM_COLORS, [1 / 0.2126, 0, 0], [0, 0, 1 / 0.0722]];
  for (const hue of hues) {
    const pixel = raiseEncoded(scaled(hue, BACKGROUND_EMIT_LUMINANCE), BACKGROUND_DITHER);
    expect(luminance(pixel)).toBeLessThanOrEqual(BACKGROUND_MAX_LUMINANCE);
  }
});

test('the spectrum and the cap are written once, when the pass is made', async () => {
  const { calls } = await auroraPass(false);
  const steady = calls.writes.filter(({ buffer }) => buffer === 'prismdeck background steady');
  expect(steady).toHaveLength(1);
  const data = steady[0]?.data ?? [];
  expect(data).toHaveLength(BACKGROUND_STEADY_BYTES / Float32Array.BYTES_PER_ELEMENT);
  SPECTRUM_COLORS.forEach((color, index) => {
    const at = SPECTRUM_STRIDE * index;
    expect(data.slice(at, at + 3)).toEqual(color.map((value) => Math.fround(value)));
  });
  expect(data[SPECTRUM_STRIDE * SPECTRUM_SIZE]).toBe(Math.fround(BACKGROUND_EMIT_LUMINANCE));
});

test('the background pass draws only into an ldr target and writes its frame block to the ring', async () => {
  const { background, pass, calls } = await auroraPass(true);
  const start = calls.log.length;
  expect(background.draw(pass, LDR_FORMAT, SIZE, 2500, ACCENT, { x: 0.25, y: 0.125 })).toBe(true);
  const frames = calls.writes.filter(({ buffer }) => buffer === 'prismdeck uniforms');
  expect(frames).toHaveLength(1);
  // size, pointer counted from the bottom, colorA and time in s, colorB and spectrumMix.
  expect(frames[0]?.data).toEqual([960, 540, 0.25, 0.875, 1, 2, 3, 2.5, 4, 5, 6, 0.25]);
  expect(frames[0]?.data).toHaveLength(BACKGROUND_FRAME_BYTES / Float32Array.BYTES_PER_ELEMENT);
  expect(calls.log.slice(start)).toEqual([
    '  pipeline background aurora (replace|rgba8unorm|none)',
    '  draw 3',
  ]);
  for (const format of ['bgra8unorm', 'rgba16float'] as const) {
    expect(() => background.draw(pass, format, SIZE, 0, ACCENT, { x: 0, y: 0 })).toThrow(format);
  }
  expect(calls.log.slice(start)).toHaveLength(2);
});

test('the background pass draws nothing while its pipeline is not built', async () => {
  const { background, pass, calls } = await auroraPass(false);
  const start = calls.log.length;
  expect(background.draw(pass, LDR_FORMAT, SIZE, 0, ACCENT, { x: 0, y: 0 })).toBe(false);
  expect(calls.writes.filter(({ buffer }) => buffer === 'prismdeck uniforms')).toEqual([]);
  expect(calls.log.slice(start)).toEqual([]);
});
