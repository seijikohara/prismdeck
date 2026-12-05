/**
 * What the stage needs of its graphics backend. The canvas renderer decides what is drawn
 * and in which order; a StageBackend records it as passes into targets and owns how:
 * shaders, pipelines, blending, how a target's rows run, and how its device is lost and
 * restored. prismdeck draws with WebGPU only (`webgpu/backend.ts`); the interface keeps the
 * stage's logic free of pipelines and command encoders.
 *
 * Textures and targets hold their top in row 0. Colors are premultiplied by alpha.
 */
import type { TexelSize, TextureExtent } from './texels.ts';

/** A rectangle in CSS px. */
export interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** A size in CSS px. */
export interface CssSize {
  readonly width: number;
  readonly height: number;
}

/** Texture coordinates of the far corner of the part of a texture a draw reads. */
export interface UvMax {
  readonly u: number;
  readonly v: number;
}

/** A premultiplied color, each channel 0..1. */
export type Rgba = readonly [number, number, number, number];

/** 'ldr': rgba8unorm. 'hdr': rgba16float. */
export type TexelFormat = 'ldr' | 'hdr';

/** A texture the stage renders into, sized in texels. */
export interface Target {
  readonly texture: GPUTexture;
  readonly width: number;
  readonly height: number;
}

export interface TargetOptions {
  /** Keep a full mip chain, filled by `FrameRecorder.generateMips`. False when omitted. */
  readonly mipmaps?: boolean;
  /** 'ldr' when omitted. */
  readonly format?: TexelFormat;
}

/** The latest snapshot of a drawable element, in a texture of the backend. */
export interface ElementSnapshot {
  readonly texture: GPUTexture;
  readonly extent: TextureExtent;
  /**
   * Counts uploads, so passes derived from the texture know when to rebuild. It keeps counting
   * past `reset()`, so a version seen before a reset never names a later upload.
   */
  readonly version: number;
}

/** The textures of drawable elements, keyed by element, owned by one backend. */
export interface ElementTextureStore {
  /**
   * Copies the element's latest snapshot; returns whether what its texture shows changed.
   * Copies nothing and returns false while the device is lost.
   */
  upload(element: Element, options: { readonly mipmaps: boolean }): boolean;
  /** The snapshot to draw, or null while the element shows nothing. */
  snapshot(element: Element): ElementSnapshot | null;
  /** Frees the element's texture, so its next upload allocates it anew. */
  release(element: Element): void;
  /** Forgets every texture, as a lost device takes them with it. */
  reset(): void;
}

export interface StageBackend {
  /** Resolves once the pipelines of the still frame are built; rejects when a build fails. */
  readonly ready: Promise<void>;
  readonly store: ElementTextureStore;
  /**
   * A target of `size` texels. Only outside a pass; throws while the device is lost. An
   * allocation the device reports as failed later goes to `onError`.
   */
  createTarget(size: TexelSize, options?: TargetOptions): Target;
  /** Records one frame into one command encoder and submits it once; draws nothing while lost. */
  frame(record: (frame: FrameRecorder) => void): void;
  /**
   * Adds `callback`, called once each time the device is lost, unless `dispose()` destroyed it.
   * The targets and element textures go with the device.
   */
  onLost(callback: () => void): void;
  /**
   * Adds `callback`, called with an error the device reports after the call that caused it
   * returned (an uncaptured error, a failed allocation); the stage cannot go on drawing.
   */
  onError(callback: (error: unknown) => void): void;
  /**
   * After a loss: a new adapter and device, the canvas configured for it and the still frame's
   * pipelines built. Resolves true once the backend draws again (at once when it was not
   * lost), and false when no adapter or device comes or the backend was disposed. Rejects when
   * a pipeline of the new device fails to build.
   */
  restore(): Promise<boolean>;
  /** Unconfigures the canvas and destroys the device in a task of its own. */
  dispose(): void;
}

export interface FrameRecorder {
  /**
   * One render pass over all of `target` (the canvas's current texture for 'canvas'), cleared
   * to `load.clear` or kept. Never nested.
   */
  pass(
    target: Target | 'canvas',
    load: { readonly clear: Rgba } | 'keep',
    draw: (pass: PassRecorder) => void,
  ): void;
  /** Fills the mip chain of a target made with `mipmaps` from its level 0; only outside a pass. */
  generateMips(target: Target): void;
}

export interface CompositeOptions {
  /** 0..1; 1 when omitted. */
  readonly opacity?: number;
  /**
   * Maps the box's local CSS px to the target's CSS px (homogeneous, column-major 4×4); the
   * identity when omitted.
   */
  readonly transform?: Float32Array;
}

/** A draw the backend does not offer yet: calling it throws `Error('not available')`. */
export type UnavailableDraw = (...args: readonly unknown[]) => never;

export interface PassRecorder {
  /**
   * Draws `source` into `box` (target CSS px, or local CSS px through `options.transform`) of
   * the pass's target, which is `css` CSS px, blending over what the target holds. `uv` is the
   * texture coordinate of the box's far corner. Draws nothing while the pipeline of a still
   * frame format is not built yet.
   */
  composite(
    source: GPUTexture | Target,
    box: Box,
    uv: UvMax,
    css: CssSize,
    options?: CompositeOptions,
  ): void;
  readonly background: UnavailableDraw;
  readonly slab: UnavailableDraw;
  readonly glyph: UnavailableDraw;
  readonly cards: UnavailableDraw;
  readonly transition: UnavailableDraw;
  readonly effect: UnavailableDraw;
}
