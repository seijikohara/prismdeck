import { fakeGpu } from '../../fakes/gpu.ts';
import {
  PipelineCache,
  type PipelineKey,
  type StageProgram,
  keyPerFormat,
} from '../../../src/runtime/stage/webgpu/pipelines.ts';

const PROGRAM: StageProgram = {
  label: 'test',
  code: '// test',
  vertexEntry: 'vs',
  fragmentEntry: 'fs',
  topology: 'triangle-strip',
  // Plain numbers: Node has no GPUShaderStage, and the cache only passes them on.
  groups: () => [
    [{ binding: 0, visibility: 1, buffer: { type: 'uniform', hasDynamicOffset: true } }],
    [{ binding: 0, visibility: 2, texture: { sampleType: 'float' } }],
  ],
};

function key(change: Partial<PipelineKey> = {}): PipelineKey {
  return { program: PROGRAM, blend: 'over', format: 'rgba8unorm', depth: null, ...change };
}

test('builds a pipeline once per key, asynchronously, and draws nothing until it is built', async () => {
  const { gpu, calls } = fakeGpu({ holdBuilds: true });
  const cache = new PipelineCache(gpu.device);
  const first = cache.build(key());
  expect(cache.build(key())).toBe(first);
  expect(calls.builds).toHaveLength(1);
  expect(calls.builds[0]?.descriptor.label).toBe('test (over|rgba8unorm|none)');
  expect(cache.get(key())).toBeNull();
  calls.finishBuilds();
  const pipeline = await first;
  expect(cache.get(key())).toBe(pipeline);
});

test('looks pipelines up by program, blend, format and depth', () => {
  const { gpu, calls } = fakeGpu({ holdBuilds: true });
  const cache = new PipelineCache(gpu.device);
  void cache.build(key());
  void cache.build(key({ blend: 'additive' }));
  void cache.build(key({ format: 'bgra8unorm' }));
  void cache.build(key({ depth: 'depth24plus' }));
  void cache.build(key({ program: { ...PROGRAM, label: 'other' } }));
  expect(calls.builds).toHaveLength(5);
});

test('keeps one key per format, which looks up the pipeline built for an equal key', async () => {
  const keyOf = keyPerFormat((format) => key({ format }));
  expect(keyOf('rgba8unorm')).toBe(keyOf('rgba8unorm'));
  expect(keyOf('bgra8unorm')).not.toBe(keyOf('rgba8unorm'));
  expect(keyOf('bgra8unorm')).toEqual(key({ format: 'bgra8unorm' }));
  const { gpu } = fakeGpu();
  const cache = new PipelineCache(gpu.device);
  const pipeline = await cache.build(key());
  expect(cache.get(keyOf('rgba8unorm'))).toBe(pipeline);
  expect(cache.get(keyOf('rgba8unorm'))).toBe(pipeline);
  expect(cache.get(keyOf('bgra8unorm'))).toBeNull();
});

test('names nothing it was not asked to build', () => {
  const { gpu } = fakeGpu();
  expect(new PipelineCache(gpu.device).get(key())).toBeNull();
});

test('makes a program’s module and layouts once for all its pipelines', () => {
  const { gpu, calls } = fakeGpu({ holdBuilds: true });
  const cache = new PipelineCache(gpu.device);
  void cache.build(key());
  void cache.build(key({ format: 'bgra8unorm' }));
  const group = cache.bindGroupLayout(PROGRAM, 1);
  expect(cache.bindGroupLayout(PROGRAM, 1)).toBe(group);
  const [first, second] = calls.builds.map(({ descriptor }) => descriptor);
  expect(first?.layout).toBe(second?.layout);
  expect(first?.vertex.module).toBe(second?.vertex.module);
  expect(() => cache.bindGroupLayout(PROGRAM, 2)).toThrow(RangeError);
});

test('blends premultiplied color by the key’s blend', () => {
  const { gpu, calls } = fakeGpu({ holdBuilds: true });
  const cache = new PipelineCache(gpu.device);
  for (const blend of ['replace', 'over', 'multiply', 'additive'] as const) {
    void cache.build(key({ blend }));
  }
  const blends = calls.builds.map(
    ({ descriptor }) => [...(descriptor.fragment?.targets ?? [])][0]?.blend,
  );
  expect(blends[0]).toBeUndefined();
  expect(blends[1]).toEqual({
    color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
    alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
  });
  expect(blends[2]).toEqual({
    color: { srcFactor: 'zero', dstFactor: 'src', operation: 'add' },
    alpha: { srcFactor: 'zero', dstFactor: 'src', operation: 'add' },
  });
  expect(blends[3]).toEqual({
    color: { srcFactor: 'one', dstFactor: 'one', operation: 'add' },
    alpha: { srcFactor: 'one', dstFactor: 'one', operation: 'add' },
  });
});

test('tests and writes depth when the key names a depth format', () => {
  const { gpu, calls } = fakeGpu({ holdBuilds: true });
  const cache = new PipelineCache(gpu.device);
  void cache.build(key());
  void cache.build(key({ depth: 'depth24plus' }));
  expect(calls.builds[0]?.descriptor.depthStencil).toBeUndefined();
  expect(calls.builds[1]?.descriptor.depthStencil).toEqual({
    format: 'depth24plus',
    depthWriteEnabled: true,
    depthCompare: 'less',
  });
});

test('forgets a build that failed, so it can be asked for again', async () => {
  const { gpu, calls } = fakeGpu({ holdBuilds: true });
  const cache = new PipelineCache(gpu.device);
  const failure = new Error('the shader failed');
  const first = cache.build(key());
  calls.finishBuilds(failure);
  await expect(first).rejects.toBe(failure);
  expect(cache.get(key())).toBeNull();
  void cache.build(key());
  expect(calls.builds).toHaveLength(2);
});
