import { FAKE_CANVAS_FORMAT, fakeGpu, stubGpuGlobals } from '../../fakes/gpu.ts';
import {
  EffectLayer,
  LAYER_COLOR_FORMAT,
  LAYER_DEPTH_FORMAT,
  LayerCompositePass,
  TONE_CAP,
  TONE_KNEE,
  effectLayerBytes,
  effectLayerSize,
  layerCompositeKey,
} from '../../../src/runtime/effects/matter/layer.ts';
import { transitionFrameSize } from '../../../src/runtime/stage/space/flight-controller.ts';
import { cardFrame } from '../../../src/runtime/stage/space/card-pass.ts';
import { PipelineCache } from '../../../src/runtime/stage/webgpu/pipelines.ts';
import { UniformRing } from '../../../src/runtime/stage/webgpu/uniforms.ts';

const STAGE = { width: 1920, height: 1080 };
/** Bytes in a megabyte, as the spec counts them. */
const MEGABYTE = 1e6;

beforeEach(() => {
  stubGpuGlobals();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

test('the layer at 1920x1080 and ratio 2 takes 2880x1620 and 56 MB in all', () => {
  const backing = { width: STAGE.width * 2, height: STAGE.height * 2 };
  const density = transitionFrameSize(backing, STAGE).width / STAGE.width;
  const size = effectLayerSize(cardFrame(STAGE, density));
  expect(size).toEqual({ width: 2880, height: 1620 });
  expect(effectLayerBytes(size)).toBe(2880 * 1620 * (8 + 4));
  expect(Math.round(effectLayerBytes(size) / MEGABYTE)).toBe(56);
});

test('the layer makes its color and depth once per size and retires them when the size changes', () => {
  const { gpu, calls } = fakeGpu();
  const retired: string[] = [];
  const layer = new EffectLayer(
    gpu.device,
    (texture) => retired.push(texture.label),
    vi.fn<(error: unknown) => void>(),
  );
  layer.ensure({ width: 32, height: 18 });
  layer.ensure({ width: 32, height: 18 });
  expect(calls.log.filter((line) => line.startsWith('texture'))).toEqual([
    'texture prismdeck effect layer 32×18',
    'texture prismdeck effect layer 32×18 depth',
  ]);
  expect(layer.color.format).toBe(LAYER_COLOR_FORMAT);
  expect(layer.depth.format).toBe(LAYER_DEPTH_FORMAT);
  layer.ensure({ width: 16, height: 9 });
  expect(retired).toEqual(['prismdeck effect layer 32×18', 'prismdeck effect layer 32×18 depth']);
});

test('the composite pushes the size, the tone, the knee and the cap, and draws nothing until built', async () => {
  const { gpu, calls } = fakeGpu({ holdBuilds: true });
  const pipelines = new PipelineCache(gpu.device);
  const uniforms = new UniformRing(gpu.device, 4096);
  const composite = new LayerCompositePass(gpu.device, pipelines, uniforms);
  const layer = gpu.device.createTexture({
    label: 'layer',
    size: [32, 18],
    format: LAYER_COLOR_FORMAT,
    usage: 0,
  });
  const encoder = gpu.device.createCommandEncoder();
  const view = gpu.device
    .createTexture({ label: 'canvas', size: [32, 18], format: 'bgra8unorm', usage: 0 })
    .createView();
  const pass = encoder.beginRenderPass({
    colorAttachments: [{ view, loadOp: 'load', storeOp: 'store' }],
  });
  const start = calls.log.length;
  composite.draw(pass, FAKE_CANVAS_FORMAT, layer, { width: 64, height: 36 }, 0.5);
  expect(calls.log.slice(start)).toEqual([]);

  const built = pipelines.build(layerCompositeKey(FAKE_CANVAS_FORMAT));
  calls.finishBuilds();
  await built;
  composite.draw(pass, FAKE_CANVAS_FORMAT, layer, { width: 64, height: 36 }, 0.5);
  expect(calls.log.slice(start).filter((line) => line.startsWith('  '))).toEqual([
    `  pipeline effect layer composite (over|${FAKE_CANVAS_FORMAT}|none)`,
    '  draw 3',
  ]);
  expect(calls.writes.at(-1)?.data.slice(0, 5)).toEqual([
    64,
    36,
    0.5,
    Math.fround(TONE_KNEE),
    TONE_CAP,
  ]);
});
