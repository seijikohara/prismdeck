/**
 * GPU time of the stage's frames, from timestamp queries, on a device with the
 * 'timestamp-query' feature. Each frame takes a slot of a query set, its passes write their
 * beginning and end into it, and the frame resolves the slot into a buffer of its own, read
 * back without blocking after the submit. A frame that finds every slot waiting for its
 * readback goes untimed, and so does a frame none of whose passes renders into the canvas.
 * Each timed frame with valid timestamps (`frameGpuTime`) is reported as the User Timing
 * measure GPU_FRAME_MEASURE, which performance tests read and DevTools shows.
 */

/**
 * The User Timing measure of a timed frame: it starts when the frame was submitted and lasts
 * the frame's GPU time. Only the latest one stays in the performance timeline; a
 * PerformanceObserver sees them all.
 */
export const GPU_FRAME_MEASURE = 'prismdeck-gpu-frame';

/** Passes of a frame that are timed; the passes after them are not. */
const TIMED_PASSES_PER_FRAME = 64;
/** Frames whose readback can be pending at once. */
const SLOTS = 8;
/** Each pass writes a timestamp at its beginning and its end. */
const QUERIES_PER_PASS = 2;
const QUERIES_PER_SLOT = QUERIES_PER_PASS * TIMED_PASSES_PER_FRAME;
/** Bytes of one timestamp, a u64 of nanoseconds. */
const TIMESTAMP_BYTES = 8;
const SLOT_BYTES = QUERIES_PER_SLOT * TIMESTAMP_BYTES;
/** `resolveQuerySet` writes at offsets that are multiples of this. */
const QUERY_RESOLVE_ALIGNMENT = 256;
const SLOT_STRIDE = Math.ceil(SLOT_BYTES / QUERY_RESOLVE_ALIGNMENT) * QUERY_RESOLVE_ALIGNMENT;
const NANOSECONDS_PER_MS = 1e6;
/**
 * What `resolveQuerySet` writes for a query that no pass wrote. Chrome 158 now and then reads
 * back the first of two passes without its end.
 */
const UNWRITTEN_TIMESTAMP = 0n;

/** A frame being timed: its slot, its passes so far, and whether one rendered into the canvas. */
export interface TimedFrame {
  readonly slot: number;
  passes: number;
  reachesCanvas: boolean;
}

/** Where a timed pass renders: the canvas, or one of the backend's targets. */
export type TimedPassTarget = 'canvas' | 'target';

/** Whether `begin` to `end` (ns) is a valid span: both written, not running backwards. */
function validSpan(begin: bigint | undefined, end: bigint | undefined): boolean {
  return (
    begin !== undefined &&
    end !== undefined &&
    begin !== UNWRITTEN_TIMESTAMP &&
    end !== UNWRITTEN_TIMESTAMP &&
    end >= begin
  );
}

/**
 * The GPU time of a frame of `passes` passes from its timestamps (the beginning and the end of
 * each pass, in order): from the beginning of the first pass to the end of the last. Null when
 * the frame has no pass, or any pass's span is unwritten, missing or runs backwards. Chrome
 * quantizes timestamps (65,536 ns on Chrome 158), so a valid frame shorter than that is 0 ms.
 */
export function frameGpuTime(
  timestamps: BigUint64Array,
  passes: number,
): { readonly ms: number } | null {
  if (passes === 0) {
    return null;
  }
  for (let pass = 0; pass < passes; pass += 1) {
    const at = QUERIES_PER_PASS * pass;
    if (!validSpan(timestamps[at], timestamps[at + 1])) {
      return null;
    }
  }
  const begin = timestamps[0];
  const end = timestamps[QUERIES_PER_PASS * passes - 1];
  if (begin === undefined || end === undefined || !validSpan(begin, end)) {
    return null;
  }
  return { ms: Number(end - begin) / NANOSECONDS_PER_MS };
}

/** Whether `frame` is read back and reported: it has a pass and reaches the canvas. */
function readsBack(frame: TimedFrame): boolean {
  return frame.passes > 0 && frame.reachesCanvas;
}

/**
 * Timestamp queries around the passes of a frame, read back without blocking. The frames and
 * the timestamp writes of their passes are made once per slot, so a frame being recorded
 * allocates none of them.
 */
export class GpuTimer {
  readonly #querySet: GPUQuerySet;
  readonly #resolve: GPUBuffer;
  readonly #read: readonly GPUBuffer[];
  readonly #busy: boolean[];
  /** The frame of each slot, handed out again each time the slot is free. */
  readonly #frames: readonly TimedFrame[];
  /** The timestamp writes of each timed pass of each slot, by slot, then by pass. */
  readonly #writes: readonly (readonly GPURenderPassTimestampWrites[])[];
  /** When each slot's frame was submitted (`performance.now()`), set by `read`. */
  readonly #submittedAt: number[];
  /**
   * The timestamps of the readback being reported, copied out of its mapped range: one slot's
   * worth, shared by the slots, as the callback that copies a readback in reads it before it
   * returns.
   */
  readonly #timestamps = new BigUint64Array(QUERIES_PER_SLOT);
  /** The callbacks of each slot's readback, made once so that a frame makes none. */
  readonly #onMapped: readonly (() => void)[];
  readonly #onFailed: readonly (() => void)[];

  constructor(device: GPUDevice) {
    this.#querySet = device.createQuerySet({
      label: 'prismdeck frame timestamps',
      type: 'timestamp',
      count: QUERIES_PER_SLOT * SLOTS,
    });
    this.#resolve = device.createBuffer({
      label: 'prismdeck frame timestamps (resolved)',
      size: SLOT_STRIDE * SLOTS,
      usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC,
    });
    this.#read = Array.from({ length: SLOTS }, () =>
      device.createBuffer({
        label: 'prismdeck frame timestamps (read back)',
        size: SLOT_BYTES,
        usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
      }),
    );
    this.#busy = Array.from({ length: SLOTS }, () => false);
    this.#frames = Array.from({ length: SLOTS }, (_, slot) => ({
      slot,
      passes: 0,
      reachesCanvas: false,
    }));
    const querySet = this.#querySet;
    this.#writes = Array.from({ length: SLOTS }, (_, slot) =>
      Array.from({ length: TIMED_PASSES_PER_FRAME }, (__, pass) => {
        const base = QUERIES_PER_SLOT * slot + QUERIES_PER_PASS * pass;
        return { querySet, beginningOfPassWriteIndex: base, endOfPassWriteIndex: base + 1 };
      }),
    );
    this.#submittedAt = Array.from({ length: SLOTS }, () => 0);
    this.#onMapped = Array.from({ length: SLOTS }, (_, slot) => () => {
      this.#report(slot);
    });
    this.#onFailed = Array.from({ length: SLOTS }, (_, slot) => () => {
      this.#busy[slot] = false;
    });
  }

  /**
   * A frame to time, or null while every slot waits for its readback. The frame is its slot's,
   * void once the slot is freed (`read`, `cancel`).
   */
  begin(): TimedFrame | null {
    const slot = this.#busy.indexOf(false);
    const frame = this.#frames[slot];
    if (frame === undefined) {
      return null;
    }
    this.#busy[slot] = true;
    frame.passes = 0;
    frame.reachesCanvas = false;
    return frame;
  }

  /**
   * The timestamp writes of `frame`'s next pass, which renders into `into`; undefined past
   * TIMED_PASSES_PER_FRAME.
   */
  passWrites(frame: TimedFrame, into: TimedPassTarget): GPURenderPassTimestampWrites | undefined {
    if (into === 'canvas') {
      frame.reachesCanvas = true;
    }
    const writes = this.#writes[frame.slot]?.[frame.passes];
    if (writes === undefined) {
      return undefined;
    }
    frame.passes += 1;
    return writes;
  }

  /** Copies `frame`'s timestamps to its readback buffer, before the encoder finishes. */
  end(encoder: GPUCommandEncoder, frame: TimedFrame): void {
    const read = this.#read[frame.slot];
    if (!readsBack(frame) || read === undefined) {
      return;
    }
    const count = QUERIES_PER_PASS * frame.passes;
    const offset = SLOT_STRIDE * frame.slot;
    encoder.resolveQuerySet(
      this.#querySet,
      QUERIES_PER_SLOT * frame.slot,
      count,
      this.#resolve,
      offset,
    );
    encoder.copyBufferToBuffer(this.#resolve, offset, read, 0, count * TIMESTAMP_BYTES);
  }

  /**
   * After the submit at `submittedAt` (`performance.now()`): reads `frame` back and reports its
   * time as GPU_FRAME_MEASURE. A frame without a pass, one that does not reach the canvas, one
   * whose readback fails (a lost device), or one whose timestamps are invalid reports nothing.
   * The readback's callbacks are its slot's, made once.
   */
  read(frame: TimedFrame, submittedAt: number): void {
    const read = this.#read[frame.slot];
    const onMapped = this.#onMapped[frame.slot];
    const onFailed = this.#onFailed[frame.slot];
    if (
      !readsBack(frame) ||
      read === undefined ||
      onMapped === undefined ||
      onFailed === undefined
    ) {
      this.cancel(frame);
      return;
    }
    this.#submittedAt[frame.slot] = submittedAt;
    read
      .mapAsync(GPUMapMode.READ, 0, QUERIES_PER_PASS * frame.passes * TIMESTAMP_BYTES)
      .then(onMapped, onFailed);
  }

  /**
   * Copies the mapped timestamps of `slot`'s frame into the kept array, frees the slot and
   * reports the frame's time.
   */
  #report(slot: number): void {
    const frame = this.#frames[slot];
    const read = this.#read[slot];
    if (frame === undefined || read === undefined) {
      return;
    }
    const passes = frame.passes;
    const count = QUERIES_PER_PASS * passes;
    this.#timestamps.set(new BigUint64Array(read.getMappedRange(0, count * TIMESTAMP_BYTES)));
    read.unmap();
    this.cancel(frame);
    const time = frameGpuTime(this.#timestamps, passes);
    if (time !== null) {
      performance.clearMeasures(GPU_FRAME_MEASURE);
      performance.measure(GPU_FRAME_MEASURE, {
        start: this.#submittedAt[slot] ?? 0,
        duration: time.ms,
      });
    }
  }

  /** Frees `frame`'s slot: it was not submitted, or its readback is done. */
  cancel(frame: TimedFrame): void {
    this.#busy[frame.slot] = false;
  }
}
