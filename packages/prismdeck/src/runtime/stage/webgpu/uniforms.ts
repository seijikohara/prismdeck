/**
 * Uniforms that change from draw to draw, in one ring buffer per device. Every draw of a
 * frame reads its uniforms when the frame's one command buffer runs, so overwriting one block
 * per draw would hand every draw the last value. Each draw pushes its block to the next
 * aligned offset of the ring instead and binds it there as a dynamic offset. A frame starts at
 * offset 0 again: `queue.writeBuffer()` runs in queue order, after the previous frame's
 * submit, so the next frame's writes never reach the draws before them.
 */

/** `offset` rounded up to a multiple of `alignment`. */
export function alignedOffset(offset: number, alignment: number): number {
  return Math.ceil(offset / alignment) * alignment;
}

export class UniformRing {
  /** The buffer the draws' bind groups bind, each at its dynamic offset. */
  readonly buffer: GPUBuffer;
  readonly #device: GPUDevice;
  readonly #alignment: number;
  readonly #size: number;
  #offset = 0;

  /** `bytesPerFrame`: what the draws of a frame push at most, alignment included. */
  constructor(device: GPUDevice, bytesPerFrame: number) {
    this.#device = device;
    this.#alignment = device.limits.minUniformBufferOffsetAlignment;
    this.#size = bytesPerFrame;
    this.buffer = device.createBuffer({
      label: 'prismdeck uniforms',
      size: bytesPerFrame,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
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
    this.#device.queue.writeBuffer(this.buffer, offset, data);
    this.#offset = offset + data.byteLength;
    return offset;
  }
}
