/**
 * The pass rules of the stage backend: a pass is never nested, and the calls that record
 * passes of their own (`FrameRecorder.generateMips`, `StageBackend.createTarget`) come only
 * outside a pass. A broken rule throws, so the stage fails over instead of drawing into the
 * wrong target.
 */
export class PassGuard {
  #inPass = false;

  /** Whether a pass records now. */
  get inPass(): boolean {
    return this.#inPass;
  }

  /** Records `draw` as a pass; throws when another pass records already. */
  pass(draw: () => void): void {
    if (this.#inPass) {
      throw new Error('A pass was started while another pass records');
    }
    this.#inPass = true;
    try {
      draw();
    } finally {
      this.#inPass = false;
    }
  }

  /** Throws when a pass records: `name` may only be called outside a pass. */
  outside(name: string): void {
    if (this.#inPass) {
      throw new Error(`${name}() was called while a pass records; it is only for outside one`);
    }
  }
}
