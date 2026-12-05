import { FAKE_CANVAS_FORMAT, fakeGpu, stubGpuGlobals } from '../../fakes/gpu.ts';
import {
  COMPOSITE_PROGRAM,
  COMPOSITE_UNIFORM_BYTES,
  CompositePass,
  compositeKey,
} from '../../../src/runtime/stage/webgpu/composite.ts';
import { PipelineCache } from '../../../src/runtime/stage/webgpu/pipelines.ts';
import { UniformRing } from '../../../src/runtime/stage/webgpu/uniforms.ts';

const LDR: GPUTextureFormat = 'rgba8unorm';
const STILL_FORMATS = [FAKE_CANVAS_FORMAT, LDR];
const BOX = { x: 10, y: 20, width: 300, height: 200 };
const CSS = { width: 1920, height: 1080 };

beforeEach(() => {
  stubGpuGlobals();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

/** A CompositePass on a fake device whose still-frame pipelines are built when `built`. */
async function compositeOf(built: boolean) {
  const fake = fakeGpu({ holdBuilds: !built });
  const pipelines = new PipelineCache(fake.gpu.device);
  const builds = STILL_FORMATS.map((format) => pipelines.build(compositeKey(format)));
  if (built) {
    await Promise.all(builds);
  }
  const uniforms = new UniformRing(fake.gpu.device, 4 * 256);
  uniforms.begin();
  const pass = new CompositePass(fake.gpu.device, pipelines, uniforms);
  const texture = fake.gpu.device.createTexture({
    label: 'snapshot',
    size: [300, 200],
    format: LDR,
    usage: 0,
  });
  const recorder = fake.gpu.device
    .createCommandEncoder()
    .beginRenderPass({ label: 'test', colorAttachments: [] });
  fake.calls.log.length = 0;
  return { ...fake, pass, texture, recorder };
}

test('composites a texture into its box once its pipeline is built', async () => {
  const { pass, texture, recorder, calls } = await compositeOf(true);
  expect(
    pass.draw(recorder, FAKE_CANVAS_FORMAT, texture, BOX, { u: 0.5, v: 0.25 }, CSS, {
      opacity: 0.75,
    }),
  ).toBe(true);
  expect(calls.log).toEqual(['  pipeline composite (over|bgra8unorm|none)', '  draw 4']);
  const block = calls.writes.at(-1)?.data ?? [];
  expect(block).toHaveLength(COMPOSITE_UNIFORM_BYTES / Float32Array.BYTES_PER_ELEMENT);
  // The identity transform, then the box, the canvas size, uvMax and the opacity.
  expect(block.slice(0, 16)).toEqual([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  expect(block.slice(16, 25)).toEqual([10, 20, 300, 200, 1920, 1080, 0.5, 0.25, 0.75]);
});

test('draws nothing while the pipeline of a still frame format is not built', async () => {
  const { pass, texture, recorder, calls } = await compositeOf(false);
  for (const format of STILL_FORMATS) {
    expect(pass.draw(recorder, format, texture, BOX, { u: 1, v: 1 }, CSS)).toBe(false);
  }
  expect(calls.log).toEqual([]);
});

test('draws nothing, without throwing, for a format whose pipeline was never built', async () => {
  const { pass, texture, recorder, calls } = await compositeOf(true);
  expect(pass.draw(recorder, 'rgba16float', texture, BOX, { u: 1, v: 1 }, CSS)).toBe(false);
  expect(calls.log).toEqual([]);
  expect(calls.writes).toEqual([]);
});

test('joins the stage quad and the composite shader', () => {
  expect(COMPOSITE_PROGRAM.code).toMatch(/fn quadVertex\(/);
  expect(COMPOSITE_PROGRAM.code).toMatch(/@fragment\s+fn fs\(/);
  expect(COMPOSITE_PROGRAM.topology).toBe('triangle-strip');
});
