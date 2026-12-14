/**
 * The motion of the animated background, free of any graphics API: the size of its
 * half-resolution target, its animation clock, the eased pointer its parallax follows, and
 * the blend from one slide's accent to the next.
 */
import type { AccentPair } from '../../deck-data.ts';
import {
  type AccentUniforms,
  type WritableAccentUniforms,
  accentUniforms,
  mixAccentUniforms,
} from './accent-uniforms.ts';
import {
  BACKGROUND_ACCENT_MIX_MS,
  BACKGROUND_RESOLUTION_SCALE,
  BACKGROUND_STILL_TIME_MS,
  MAX_DEVICE_PIXEL_RATIO,
} from './constants.ts';

/** A pointer position across the stage: 0..1 from the left edge and from the top edge. */
export interface PointerPosition {
  readonly x: number;
  readonly y: number;
}

/** A pointer position that an eased pointer writes as it advances (followPointer). */
export interface MutablePointer {
  x: number;
  y: number;
}

/** The pointer before it first moves, and in every still frame. */
export const CENTER: PointerPosition = { x: 0.5, y: 0.5 };

/** Time constant of the eased pointer that the parallax follows. */
const POINTER_SMOOTHING_MS = 900;

/** The longest animation step of one frame, so the motion does not jump after a stall. */
export const MAX_FRAME_STEP_MS = 100;

/**
 * The background target's size in texels: half the device resolution, the pixel ratio capped.
 * Written into `out` and returned, so a frame that keeps `out` allocates nothing; a new object
 * without it.
 */
export function backgroundBufferSize(
  cssWidth: number,
  cssHeight: number,
  dpr: number,
  out: { width: number; height: number } = { width: 0, height: 0 },
): { width: number; height: number } {
  const scale = Math.min(dpr, MAX_DEVICE_PIXEL_RATIO) * BACKGROUND_RESOLUTION_SCALE;
  out.width = Math.max(1, Math.round(cssWidth * scale));
  out.height = Math.max(1, Math.round(cssHeight * scale));
  return out;
}

/** Eased progress (0..1) of an accent blend `elapsedMs` after it started. */
export function accentMixProgress(elapsedMs: number): number {
  const t = Math.min(Math.max(elapsedMs / BACKGROUND_ACCENT_MIX_MS, 0), 1);
  return t * t * (3 - 2 * t);
}

/**
 * `current` moved toward `target` for `elapsedMs` with time constant `timeConstantMs`, the
 * same distance at any frame rate. Written into `out` and returned; a new object without it.
 * `out` may be `current` itself, so a pointer advanced frame by frame allocates nothing.
 */
export function followPointer(
  current: PointerPosition,
  target: PointerPosition,
  elapsedMs: number,
  timeConstantMs: number = POINTER_SMOOTHING_MS,
  out: MutablePointer = { x: 0, y: 0 },
): PointerPosition {
  const amount = 1 - Math.exp(-elapsedMs / timeConstantMs);
  const x = current.x + (target.x - current.x) * amount;
  const y = current.y + (target.y - current.y) * amount;
  out.x = x;
  out.y = y;
  return out;
}

/** The clock, the pointer and the colors of the background, advanced frame by frame. */
export class BackgroundMotion {
  #timeMs = BACKGROUND_STILL_TIME_MS;
  #lastFrameMs: number | null = null;
  /** The eased pointer, written in place as frames advance. */
  readonly #pointer: MutablePointer = { x: CENTER.x, y: CENTER.y };
  #pointerTarget: PointerPosition = CENTER;
  /** The colors on screen when the current blend started, its target, and its start. */
  #from: AccentUniforms | null = null;
  #to: AccentUniforms | null = null;
  #toKey = '';
  #mixStartMs = 0;

  /** The background's animation time. */
  get timeMs(): number {
    return this.#timeMs;
  }

  /** The eased pointer that the parallax follows: one object, which each advance moves. */
  get pointer(): PointerPosition {
    return this.#pointer;
  }

  /** Where the pointer is. */
  get pointerTarget(): PointerPosition {
    return this.#pointerTarget;
  }

  /** The colors the current blend ends on, or null before the first slide. */
  get target(): AccentUniforms | null {
    return this.#to;
  }

  /**
   * Blends to the colors of a slide (`spectrum` is the slide's `spectrum` flag) from time
   * `now`. A blend cut short continues from the colors on screen, which the new blend keeps in
   * a block of its own; without `blend`, and for the first slide, the colors change at once.
   * Returns false when the colors are the target already.
   */
  recolor(accent: AccentPair, spectrum: boolean, now: number, blend: boolean): boolean {
    const key = `${accent.a} ${accent.b} ${String(spectrum)}`;
    if (key === this.#toKey) {
      return false;
    }
    const target = accentUniforms(accent, spectrum);
    this.#from = this.#to === null || !blend ? target : this.accentAt(now);
    this.#to = target;
    this.#toKey = key;
    this.#mixStartMs = now;
    return true;
  }

  /**
   * The colors at time `now`, or null before the first slide. At either end of a blend they are
   * the blend's own block, which stays as it is. Between them they are written into `into`
   * when it is given, so a frame that keeps `into` allocates nothing; a new block without it,
   * for a caller that keeps the colors beyond the frame, such as a move that starts from them.
   */
  accentAt(now: number, into?: WritableAccentUniforms): AccentUniforms | null {
    if (this.#to === null) {
      return null;
    }
    if (this.#from === null) {
      return this.#to;
    }
    return mixAccentUniforms(this.#from, this.#to, accentMixProgress(now - this.#mixStartMs), into);
  }

  /** Sets where the pointer is; the eased pointer follows it as frames advance. */
  pointTo(target: PointerPosition): void {
    this.#pointerTarget = target;
  }

  /**
   * Advances the clock and the eased pointer to the frame at `now`. Returns the step in ms:
   * 0 for the first frame after a pause, MAX_FRAME_STEP_MS at most.
   */
  advance(now: number): number {
    const last = this.#lastFrameMs ?? now;
    const step = Math.min(Math.max(now - last, 0), MAX_FRAME_STEP_MS);
    this.#lastFrameMs = now;
    this.#timeMs += step;
    followPointer(this.#pointer, this.#pointerTarget, step, POINTER_SMOOTHING_MS, this.#pointer);
    return step;
  }

  /** Forgets the last frame, so the clock does not jump over a pause such as a hidden tab. */
  pause(): void {
    this.#lastFrameMs = null;
  }

  /** The still frame: BACKGROUND_STILL_TIME_MS, the centered pointer, the blend finished. */
  hold(): void {
    this.#timeMs = BACKGROUND_STILL_TIME_MS;
    this.#pointer.x = CENTER.x;
    this.#pointer.y = CENTER.y;
    this.#from = this.#to;
    this.#lastFrameMs = null;
  }
}
