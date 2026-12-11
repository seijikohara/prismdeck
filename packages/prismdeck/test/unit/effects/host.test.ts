import { FAKE_CANVAS_FORMAT, fakeGpu, stubGpuGlobals } from '../../fakes/gpu.ts';
import { GpuEffectHost } from '../../../src/runtime/effects/matter/host.ts';
import { effectLayerSize } from '../../../src/runtime/effects/matter/layer.ts';
import { CardsPass } from '../../../src/runtime/stage/webgpu/cards.ts';
import { PipelineCache } from '../../../src/runtime/stage/webgpu/pipelines.ts';
import { UniformRing } from '../../../src/runtime/stage/webgpu/uniforms.ts';
import { effectState } from './effect-state.ts';

beforeEach(() => {
  stubGpuGlobals();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

/** A host on fake GPU objects, and what they note. */
function hostOn(options: { readonly holdBuilds?: boolean } = {}) {
  const { gpu, calls } = fakeGpu(options);
  const pipelines = new PipelineCache(gpu.device);
  const uniforms = new UniformRing(gpu.device, 64 * 1024);
  const retired: string[] = [];
  const report = vi.fn<(error: unknown) => void>();
  const host = new GpuEffectHost(
    gpu,
    pipelines,
    uniforms,
    new CardsPass(gpu, pipelines, uniforms),
    (texture) => retired.push(texture.label),
    report,
  );
  return { gpu, calls, host, retired, report };
}

test('the host is ready for particles only once every pipeline it started is built', async () => {
  const { calls, host } = hostOn({ holdBuilds: true });
  expect(host.ready('particles')).toBe(false);
  const built = host.build();
  await Promise.resolve();
  expect(host.ready('particles')).toBe(false);
  const labels = [...calls.builds, ...calls.computeBuilds].map(
    ({ descriptor }) => descriptor.label,
  );
  expect(labels).toContain(`effect layer composite (over|${FAKE_CANVAS_FORMAT}|none)`);
  expect(labels).toContain(`card masked face (over|${FAKE_CANVAS_FORMAT}|none)`);
  expect(labels).toContain('particles simulate (advance)');
  calls.finishBuilds();
  await built;
  expect(host.ready('particles')).toBe(true);
});

test('the host allocates the layer when the move is prepared, not in its first frame', async () => {
  const { gpu, calls, host } = hostOn();
  await host.build();
  const state = effectState(gpu);
  const layer = effectLayerSize(state.frame);
  const textures = vi.spyOn(gpu.device, 'createTexture');
  const buffers = vi.spyOn(gpu.device, 'createBuffer');
  const groups = vi.spyOn(gpu.device, 'createBindGroup');
  const encoders = vi.spyOn(gpu.device, 'createCommandEncoder');

  const prepared = calls.log.length;
  host.prepare(state);
  // The live cards' faces are readied too: the frames that draw them make no group.
  expect(groups.mock.calls.filter(([{ label }]) => label === 'card face texture')).toHaveLength(2);
  const preparing = calls.log.slice(prepared);
  expect(preparing).toContain(`texture prismdeck effect layer ${layer.width}×${layer.height}`);
  expect(preparing).toContain(
    `texture prismdeck effect layer ${layer.width}×${layer.height} depth`,
  );
  // The layer is used first in the preparation's submit, cleared as a frame clears it.
  expect(preparing.some((line) => line.startsWith('render prismdeck effect layer'))).toBe(true);
  expect(preparing.filter((line) => line.startsWith('submit'))).not.toHaveLength(0);

  const made = [textures, buffers, groups].map((spy) => spy.mock.calls.length);
  const encoded = encoders.mock.calls.length;
  for (const t of [0, 0.5, 0.75]) {
    const encoder = gpu.device.createCommandEncoder({ label: 'frame' });
    const frame = host.record(encoder, t);
    expect(frame.cards.progress).toBe(t);
    expect(frame.cards.cells).not.toBeNull();
  }
  expect([textures, buffers, groups].map((spy) => spy.mock.calls.length)).toEqual(made);
  // The frames above made their own encoders; the host made none of its own.
  expect(encoders.mock.calls.length - encoded).toBe(3);
});

test('the host refuses to prepare an effect that is not ready and to record without a move', async () => {
  const { gpu, host } = hostOn({ holdBuilds: true });
  expect(() => {
    host.prepare(effectState(gpu));
  }).toThrow('before it was ready');
  const encoder = gpu.device.createCommandEncoder();
  expect(() => host.record(encoder, 0.5)).toThrow('without being prepared');
});

test('free() ends the move and frees the effect’s storage and the layer, which the next move makes anew', async () => {
  const { gpu, calls, host, retired } = hostOn();
  await host.build();
  const state = effectState(gpu);
  const layer = effectLayerSize(state.frame);
  const layerTextures = [
    `prismdeck effect layer ${layer.width}×${layer.height}`,
    `prismdeck effect layer ${layer.width}×${layer.height} depth`,
  ];
  host.prepare(state);
  const start = calls.log.length;
  host.free();
  const freed = calls.log.slice(start);
  for (const buffer of ['particles uniforms', 'particles counts', 'particles', 'particles links']) {
    expect(freed).toContain(`destroy ${buffer}`);
  }
  expect(freed.some((line) => line.startsWith('destroy particles cell map'))).toBe(true);
  expect(retired).toEqual(layerTextures);
  expect(() => host.record(gpu.device.createCommandEncoder(), 0.5)).toThrow(
    'without being prepared',
  );
  // The pipelines stay: the next move prepares at once and makes what it needs anew.
  expect(host.ready('particles')).toBe(true);
  const again = calls.log.length;
  host.prepare(state);
  const remade = calls.log.slice(again);
  expect(remade).toContain('buffer particles counts');
  expect(remade).toEqual(expect.arrayContaining(layerTextures.map((label) => `texture ${label}`)));
  expect(host.record(gpu.device.createCommandEncoder(), 0.5).cards.progress).toBe(0.5);
});

test('the host records the steps, then the layer, and ends the move on release', async () => {
  const { gpu, calls, host } = hostOn();
  await host.build();
  host.prepare(effectState(gpu));
  const start = calls.log.length;
  host.record(gpu.device.createCommandEncoder(), 0.5);
  const frame = calls.log.slice(start);
  const compute = frame.indexOf('compute particles simulate');
  const layer = frame.findIndex((line) => line.startsWith('render prismdeck effect layer'));
  expect(compute).toBeGreaterThanOrEqual(0);
  expect(layer).toBeGreaterThan(compute);
  host.release();
  expect(() => host.record(gpu.device.createCommandEncoder(), 0.6)).toThrow(
    'without being prepared',
  );
});
