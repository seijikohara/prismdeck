import { fakeGpu, stubGpuGlobals } from '../../fakes/gpu.ts';
import {
  GPU_FRAME_MEASURE,
  GpuTimer,
  frameGpuTime,
} from '../../../src/runtime/stage/webgpu/timer.ts';

const MS = 1_000_000n;
/** 2³² ns: a timestamp whose high word is 1 and whose low word is 0. */
const HIGH_WORD_NS = 2n ** 32n;
/** Nanoseconds far above 2⁵³ (about three years), where a double cannot hold every value. */
const LATE_NS = 100_000_000_000_000_000n;

/** `timestamps` as the timer reads a readback: two 32-bit words each, the low word first. */
function words(timestamps: readonly bigint[]): Uint32Array {
  return new Uint32Array(BigUint64Array.from(timestamps).buffer);
}

test('reports first begin to last end and rejects unwritten or backward timestamps', () => {
  expect(frameGpuTime(words([1_000_000n, 2_000_000n, 2_500_000n, 4_000_000n]), 2)).toBe(3);
  expect(frameGpuTime(words([0n, 2n, 3n, 4n]), 2)).toBeNull();
  expect(frameGpuTime(words([5n, 4n, 6n, 7n]), 2)).toBeNull();
});

test('reads each timestamp from both of its words, exactly at any size', () => {
  // The low word wraps between the two timestamps.
  expect(frameGpuTime(words([HIGH_WORD_NS - MS / 2n, HIGH_WORD_NS + MS + MS / 2n]), 1)).toBe(2);
  // A high word alone tells a later end from an earlier begin.
  expect(frameGpuTime(words([HIGH_WORD_NS + 5n, 6n]), 1)).toBeNull();
  // A timestamp with only its high word written is written.
  expect(frameGpuTime(words([HIGH_WORD_NS, HIGH_WORD_NS + 3n * MS]), 1)).toBe(3);
  expect(frameGpuTime(words([LATE_NS, LATE_NS + MS, LATE_NS + MS, LATE_NS + 4n * MS]), 2)).toBe(4);
});

test('rejects a frame without a pass or with timestamps missing', () => {
  expect(frameGpuTime(words([]), 0)).toBeNull();
  expect(frameGpuTime(words([MS, 2n * MS]), 2)).toBeNull();
});

test('keeps a frame shorter than the timestamp resolution as 0 ms', () => {
  expect(frameGpuTime(words([65_536n, 65_536n]), 1)).toBe(0);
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

  test('reads each frame of a slot back with the same callbacks and reports it with the same options', async () => {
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
    const measure = vi.spyOn(performance, 'measure');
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
    const [firstMeasure, secondMeasure] = measure.mock.calls;
    expect(measure).toHaveBeenCalledTimes(2);
    expect(secondMeasure?.[1]).toBe(firstMeasure?.[1]);
    expect(secondMeasure?.[1]).toEqual({ start: 200, duration: 2 });
    measure.mockRestore();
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
