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
    this.enter();
    try {
      draw();
    } finally {
      this.leave();
    }
  }

  /**
   * Starts a pass; throws when another pass records already. Each enter that returns is paired
   * with a `leave`, in a `finally`, as `pass` pairs them; a caller that records pass after pass
   * passes no closure.
   */
  enter(): void {
    if (this.#inPass) {
      throw new Error('A pass was started while another pass records');
    }
    this.#inPass = true;
  }

  /** Ends the pass `enter` started. */
  leave(): void {
    this.#inPass = false;
  }

  /** Throws when a pass records: `name` may only be called outside a pass. */
  outside(name: string): void {
    if (this.#inPass) {
      throw new Error(`${name}() was called while a pass records; it is only for outside one`);
    }
  }
}
