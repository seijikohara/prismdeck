import { fakeGpu, stubGpuGlobals } from '../../fakes/gpu.ts';
import {
  GPU_FRAME_MEASURE,
  GpuTimer,
  frameGpuTime,
} from '../../../src/runtime/stage/webgpu/timer.ts';

const MS = 1_000_000n;

test('reports first begin to last end and rejects unwritten or backward timestamps', () => {
  expect(
    frameGpuTime(new BigUint64Array([1_000_000n, 2_000_000n, 2_500_000n, 4_000_000n]), 2),
  ).toEqual({ ms: 3 });
  expect(frameGpuTime(new BigUint64Array([0n, 2n, 3n, 4n]), 2)).toBeNull();
  expect(frameGpuTime(new BigUint64Array([5n, 4n, 6n, 7n]), 2)).toBeNull();
});

test('rejects a frame without a pass or with timestamps missing', () => {
  expect(frameGpuTime(new BigUint64Array(0), 0)).toBeNull();
  expect(frameGpuTime(new BigUint64Array([MS, 2n * MS]), 2)).toBeNull();
});

test('keeps a frame shorter than the timestamp resolution as 0 ms', () => {
  expect(frameGpuTime(new BigUint64Array([65_536n, 65_536n]), 1)).toEqual({ ms: 0 });
});

/** A timer whose readback buffers read `timestamps`, and the fake's calls. */
function timerReading(timestamps: BigUint64Array) {
  const { gpu, calls } = fakeGpu({ timestamps: true, readBack: timestamps.slice().buffer });
  return { timer: new GpuTimer(gpu.device), encoder: gpu.device.createCommandEncoder(), calls };
}

describe('GpuTimer', () => {
  beforeEach(() => {
    stubGpuGlobals();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    performance.clearMeasures(GPU_FRAME_MEASURE);
  });

  test('reports a frame that reaches the canvas as a measure of its GPU time', async () => {
    const { timer, encoder, calls } = timerReading(new BigUint64Array([MS, 3n * MS]));
    const frame = timer.begin();
    if (frame === null) {
      throw new Error('a new timer has a free slot');
    }
    expect(timer.passWrites(frame, 'canvas')).toMatchObject({
      beginningOfPassWriteIndex: 0,
      endOfPassWriteIndex: 1,
    });
    timer.end(encoder, frame);
    expect(calls.log.slice(-2)).toEqual(['resolve timestamps', 'copy timestamps']);
    timer.read(frame, 100);
    await vi.waitFor(() => {
      expect(performance.getEntriesByName(GPU_FRAME_MEASURE)).toHaveLength(1);
    });
    const [measure] = performance.getEntriesByName(GPU_FRAME_MEASURE);
    expect(measure?.startTime).toBe(100);
    expect(measure?.duration).toBe(2);
  });

  test('reads each frame of a slot back with the same callbacks into the same array', async () => {
    const { gpu } = fakeGpu({
      timestamps: true,
      readBack: new BigUint64Array([MS, 3n * MS]).buffer,
    });
    // Every readback maps through one promise, whose `then` notes the callbacks it is given.
    const mapped = Promise.resolve();
    const then = vi.spyOn(mapped, 'then');
    const createBuffer = gpu.device.createBuffer.bind(gpu.device);
    vi.spyOn(gpu.device, 'createBuffer').mockImplementation((descriptor) => {
      const buffer = createBuffer(descriptor);
      Reflect.set(buffer, 'mapAsync', () => mapped);
      return buffer;
    });
    const timer = new GpuTimer(gpu.device);
    const encoder = gpu.device.createCommandEncoder();
    const copy = vi.spyOn(BigUint64Array.prototype, 'set');
    for (const submittedAt of [100, 200]) {
      const frame = timer.begin();
      if (frame === null) {
        throw new Error('the slot is free again after its readback');
      }
      expect(frame.slot).toBe(0);
      timer.passWrites(frame, 'canvas');
      timer.end(encoder, frame);
      timer.read(frame, submittedAt);
      // oxlint-disable-next-line no-await-in-loop -- the slot is free once its readback is reported
      await vi.waitFor(() => {
        expect(performance.getEntriesByName(GPU_FRAME_MEASURE)[0]?.startTime).toBe(submittedAt);
      });
    }
    const [first, second] = then.mock.calls;
    expect(then).toHaveBeenCalledTimes(2);
    expect(second?.[0]).toBe(first?.[0]);
    expect(second?.[1]).toBe(first?.[1]);
    expect(copy).toHaveBeenCalledTimes(2);
    expect(copy.mock.contexts[1]).toBe(copy.mock.contexts[0]);
    copy.mockRestore();
  });

  test('neither resolves nor reports a frame that does not reach the canvas, and frees its slot', () => {
    const { timer, encoder, calls } = timerReading(new BigUint64Array([MS, 3n * MS]));
    const frame = timer.begin();
    if (frame === null) {
      throw new Error('a new timer has a free slot');
    }
    timer.passWrites(frame, 'target');
    timer.end(encoder, frame);
    timer.read(frame, 0);
    expect(calls.log.filter((line) => line.startsWith('resolve'))).toEqual([]);
    expect(timer.begin()?.slot).toBe(frame.slot);
  });

  test('times no frame while every slot waits for its readback', () => {
    const { timer } = timerReading(new BigUint64Array(0));
    const frames = Array.from({ length: 64 }, () => timer.begin());
    // Eight slots: the first eight frames take one each, and the 56 after them go untimed.
    expect(frames.slice(0, 8).map((frame) => frame?.slot)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    expect(frames.slice(8).filter((frame) => frame === null)).toHaveLength(56);
  });
});
