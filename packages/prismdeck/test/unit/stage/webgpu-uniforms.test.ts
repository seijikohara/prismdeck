import { FAKE_UNIFORM_ALIGNMENT, GPU_GLOBALS, fakeGpu, stubGpuGlobals } from '../../fakes/gpu.ts';
import { UniformRing, alignedOffset } from '../../../src/runtime/stage/webgpu/uniforms.ts';

const ALIGNMENT = FAKE_UNIFORM_ALIGNMENT;

beforeEach(() => {
  stubGpuGlobals();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

test('rounds an offset up to the alignment', () => {
  expect(alignedOffset(0, 256)).toBe(0);
  expect(alignedOffset(1, 256)).toBe(256);
  expect(alignedOffset(256, 256)).toBe(256);
  expect(alignedOffset(257, 256)).toBe(512);
});

test('pushes each block at the next 256-byte aligned offset and restarts per frame', () => {
  const { gpu, calls } = fakeGpu();
  const ring = new UniformRing(gpu.device, 4 * ALIGNMENT);
  ring.begin();
  expect(ring.push(new Float32Array([1, 2]))).toBe(0);
  // 320 bytes: past one alignment, so the next block skips to the third.
  expect(ring.push(new Float32Array(80).fill(3))).toBe(ALIGNMENT);
  expect(ring.push(new Float32Array([4]))).toBe(3 * ALIGNMENT);
  expect(calls.writes.map(({ offset }) => offset)).toEqual([0, ALIGNMENT, 3 * ALIGNMENT]);
  expect(calls.writes[0]?.data).toEqual([1, 2]);
  ring.begin();
  expect(ring.push(new Float32Array(4))).toBe(0);
});

test('makes one uniform buffer of the size asked for', () => {
  const { gpu, calls } = fakeGpu();
  const ring = new UniformRing(gpu.device, 4 * ALIGNMENT);
  expect(calls.log).toEqual(['buffer prismdeck uniforms']);
  expect(ring.buffer.size).toBe(4 * ALIGNMENT);
  const { UNIFORM, COPY_DST } = GPU_GLOBALS.GPUBufferUsage;
  expect(ring.buffer.usage).toBe(UNIFORM | COPY_DST);
});

test('grows to the size reserved, destroys its old buffer and remakes what binds it, never shrinking', () => {
  const { gpu, calls } = fakeGpu();
  const ring = new UniformRing(gpu.device, 2 * ALIGNMENT);
  const first = ring.buffer;
  const rebound: GPUBuffer[] = [];
  ring.onGrow(() => {
    rebound.push(ring.buffer);
  });
  expect(ring.reserve(ALIGNMENT)).toBe(false);
  expect(ring.reserve(2 * ALIGNMENT)).toBe(false);
  expect(ring.buffer).toBe(first);
  expect(rebound).toEqual([]);

  expect(ring.reserve(3 * ALIGNMENT)).toBe(true);
  expect(ring.buffer).not.toBe(first);
  expect(ring.buffer.size).toBe(3 * ALIGNMENT);
  expect(rebound).toEqual([ring.buffer]);
  expect(calls.log).toEqual([
    'buffer prismdeck uniforms',
    'buffer prismdeck uniforms',
    'destroy prismdeck uniforms',
  ]);
  ring.begin();
  for (let block = 0; block < 3; block += 1) {
    ring.push(new Float32Array(4));
  }
  expect(() => ring.push(new Float32Array(4))).toThrow(RangeError);
});

test('throws when a frame pushes more than it holds', () => {
  const { gpu } = fakeGpu();
  const ring = new UniformRing(gpu.device, 2 * ALIGNMENT);
  ring.begin();
  ring.push(new Float32Array(4));
  ring.push(new Float32Array(4));
  expect(() => ring.push(new Float32Array(4))).toThrow(RangeError);
});
