/**
 * Uniforms that change from draw to draw, in one ring buffer per device. Every draw of a
 * frame reads its uniforms when the frame's one command buffer runs, so overwriting one block
 * per draw would hand every draw the last value. Each draw pushes its block to the next
 * aligned offset of the ring instead and binds it there as a dynamic offset. A frame starts at
 * offset 0 again: `queue.writeBuffer()` runs in queue order, after the previous frame's
 * submit, so the next frame's writes never reach the draws before them.
 *
 * The ring holds what the frames of a deck push at most, which grows with the deck's cards
 * (`backend.ts` frameUniformBlocks). A deck update that adds cards grows it (reserve): a new
 * buffer replaces the old one, and each pass that made a bind group of the old buffer makes it
 * again (onGrow), outside the frames.
 */

/** `offset` rounded up to a multiple of `alignment`. */
export function alignedOffset(offset: number, alignment: number): number {
  return Math.ceil(offset / alignment) * alignment;
}

export class UniformRing {
  readonly #device: GPUDevice;
  readonly #alignment: number;
  #buffer: GPUBuffer;
  #size: number;
  #offset = 0;
  /** What makes the bind groups of the buffer again after it grew. */
  readonly #rebinds: (() => void)[] = [];

  /** `bytesPerFrame`: what the draws of a frame push at most, alignment included. */
  constructor(device: GPUDevice, bytesPerFrame: number) {
    this.#device = device;
    this.#alignment = device.limits.minUniformBufferOffsetAlignment;
    this.#size = bytesPerFrame;
    this.#buffer = this.#make(bytesPerFrame);
  }

  /**
   * The buffer the draws' bind groups bind, each at its dynamic offset. A growth (reserve)
   * replaces it.
   */
  get buffer(): GPUBuffer {
    return this.#buffer;
  }

  /**
   * Calls `rebind` after each growth (reserve), once the new buffer replaced the old one: a
   * bind group of the old buffer reads nothing the frames push any more, so `rebind` makes it
   * again with `buffer`.
   */
  onGrow(rebind: () => void): void {
    this.#rebinds.push(rebind);
  }

  /**
   * Makes the ring hold `bytesPerFrame` when it holds less: a buffer of that size replaces the
   * old one, which is destroyed, and every onGrow callback runs. Never shrinks. Only outside a
   * frame, whose draws push into the buffer they bound. Returns whether the ring grew.
   */
  reserve(bytesPerFrame: number): boolean {
    if (bytesPerFrame <= this.#size) {
      return false;
    }
    const old = this.#buffer;
    this.#buffer = this.#make(bytesPerFrame);
    this.#size = bytesPerFrame;
    // Outside a frame: after the submits that read it, as `device.ts` Retirement destroys.
    old.destroy();
    for (const rebind of this.#rebinds) {
      rebind();
    }
    return true;
  }

  /** At the start of each frame. */
  begin(): void {
    this.#offset = 0;
  }

  /** Writes `data` for the next draw; returns its dynamic offset. Throws when the frame is full. */
  push(data: Float32Array): number {
    const offset = alignedOffset(this.#offset, this.#alignment);
    if (offset + data.byteLength > this.#size) {
      throw new RangeError(`A frame pushed more than ${this.#size} bytes of uniforms`);
    }
    this.#device.queue.writeBuffer(this.#buffer, offset, data);
    this.#offset = offset + data.byteLength;
    return offset;
  }

  #make(bytesPerFrame: number): GPUBuffer {
    return this.#device.createBuffer({
      label: 'prismdeck uniforms',
      size: bytesPerFrame,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
  }
}
