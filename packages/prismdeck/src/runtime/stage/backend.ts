/**
 * What the stage needs of its graphics backend. The canvas renderer decides what is drawn
 * and in which order; a StageBackend records it as passes into targets and owns how:
 * shaders, pipelines, blending, how a target's rows run, and how its device is lost and
 * restored. prismdeck draws with WebGPU only (`webgpu/backend.ts`); the interface keeps the
 * stage's logic free of pipelines and command encoders.
 *
 * The page move `particles` draws an effect (`effects/matter/`): prepared once as a move
 * starts (`effects`), simulated and drawn into an effect layer by each frame of the move
 * (`FrameRecorder.effect`), and composited among the move's cards by depth
 * (`PassRecorder.effect`), the live cards hiding the cells that are not on them and fading
 * those that no particle carries.
 *
 * Textures and targets hold their top in row 0. Colors are premultiplied by alpha.
 */
import type { BackgroundId } from '../../deck-data.ts';
import type { MatterEffectId } from '../effects/matter/effect.ts';
import type { ScreenTransitionId } from '../effects/transitions/transition.ts';
import type { AccentUniforms } from './accent-uniforms.ts';
import type { PointerPosition } from './background-motion.ts';
import type { GlyphFrame, SlabFrame } from './hero-effects.ts';
import type { CardDraw, CardFrame } from './space/card-pass.ts';
import type { Pose } from './space/math.ts';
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

/**
 * A page move's effect as it is prepared: everything its frames depend on, each frame a
 * function of the move's progress alone, so `?freeze=` and `?seed=` reproduce a frame.
 */
export interface EffectState {
  readonly id: MatterEffectId;
  /** The card target of the card left and of the card flown to, both composed. */
  readonly from: Target;
  readonly to: Target;
  /** Where the two cards stand in the deck. */
  readonly fromPose: Pose;
  readonly toPose: Pose;
  /**
   * The camera of the move at progress t: the pose each frame of the move draws from. The pose
   * may be one the function writes again on its next call, so a frame reads it before then.
   */
  readonly camera: (t: number) => Pose;
  /** How the card targets hold their cards. */
  readonly frame: CardFrame;
  /** The stage's CSS size. */
  readonly stage: CssSize;
  /** The move's seed, in [0, 1). */
  readonly seed: number;
}

/**
 * The effects of a backend. One effect runs at a time: prepared as its move starts, drawn by
 * the move's frames, released when the move ends.
 */
export interface EffectHost {
  /**
   * Whether effect `id` can draw: every pipeline its frames use is built. False until the
   * effects build, after the still frame's pipelines, and while the device is lost; the move
   * then flies its camera alone.
   */
  ready(id: MatterEffectId): boolean;
  /**
   * Before the move's first frame, both card targets composed: makes what the move needs (the
   * effect layer among it) and submits the effect's preparation on its own, so the frames
   * make no GPU object. Only outside a frame; throws while the effect is not ready.
   */
  prepare(state: EffectState): void;
  /** After the move ends: no frame records the effect any more. */
  release(): void;
  /**
   * Frees what the effects keep from one move to the next (their buffers, their cell maps and
   * the effect layer), keeping their pipelines, and ends the move that runs as `release` does.
   * The next `prepare` makes what it needs anew. The stage calls it while the tab is hidden.
   */
  free(): void;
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
  /**
   * Frees the texture of a target made by `createTarget`, once no frame being recorded uses
   * it; the target cannot be drawn into or read afterwards. A target of a lost device, or of
   * a disposed backend, went with its device: deleting it does nothing.
   */
  deleteTarget(target: Target): void;
  /**
   * Records one frame into one command encoder and submits it once; draws nothing while lost.
   * `record` gets the frame's recorder, which records only while `record` runs: the backend
   * hands the same recorder to every frame.
   */
  frame(record: (frame: FrameRecorder) => void): void;
  /**
   * Draws `background` in place of the background the backend was made with, as a deck update
   * asks: `PassRecorder.background` keeps drawing the previous one until the new pipeline is
   * built, and a restored device builds and draws the new one. A failed build goes to
   * `onError`.
   */
  setBackground(background: BackgroundId): void;
  /**
   * Readies the frames to draw a deck of `cards` cards (every step card of every slide,
   * thumbnails included), each twice as a particles move draws it (`PassRecorder.effect`), as a
   * deck update asks: what the frames push their draws' uniforms into grows when it holds less,
   * and never shrinks. A restored device holds what the count set last asks. Only outside a
   * frame.
   */
  setCardCount(cards: number): void;
  /**
   * Whether the pipeline of screen-space transition `id` is built, so that a move can draw it
   * (`PassRecorder.transition`). The pipelines build after the still frame's; false until then
   * and while the device is lost.
   */
  transitionReady(id: ScreenTransitionId): boolean;
  /**
   * Readies the transitions to read the views `from` (the view left) and `to` (the view moved
   * to), two targets made by `createTarget`, before a move's first frame: the draws of
   * `PassRecorder.transition` after it read them, and a frame makes no GPU object for them.
   * Only outside a pass; throws while the device is lost and for a target it did not make.
   */
  prepareTransition(from: Target, to: Target): void;
  /**
   * Readies the cards' draws (`PassRecorder.cards`, `PassRecorder.effect`) to read `faces`,
   * card targets made by `createTarget` (the live cards', a thumbnail's), before a frame draws
   * them: a frame that draws them makes no GPU object for them. Only outside a pass; throws
   * while the device is lost and for a target it did not make.
   */
  prepareCards(faces: readonly Target[]): void;
  /**
   * Whether the cards' pipelines are built (`PassRecorder.cards`, the cards of
   * `PassRecorder.effect`, `FrameRecorder.fadeBleed`), so that a frame that draws cards draws
   * them all. They build after the still frame's, so the first slide waits for none of them;
   * false until then and while the device is lost.
   */
  cardsReady(): boolean;
  /**
   * Resolves once the cards' pipelines of the device drawn with now are built, or their build
   * failed, which goes to `onError`, or the still frame's build failed. Never rejects.
   */
  cardsBuilt(): Promise<void>;
  /** The page moves' effects. */
  readonly effects: EffectHost;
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
  /**
   * Frees the effects' buffers and textures, unconfigures the canvas and destroys the device,
   * in a task of its own.
   */
  dispose(): void;
}

export interface FrameRecorder {
  /**
   * One render pass over all of `target` (the canvas's current texture for 'canvas'), cleared
   * to `load.clear` or kept. Never nested. `draw` gets the pass's recorder, which records only
   * while `draw` runs: the backend hands the same recorder to every pass.
   */
  pass(
    target: Target | 'canvas',
    load: { readonly clear: Rgba } | 'keep',
    draw: (pass: PassRecorder) => void,
  ): void;
  /** Fills the mip chain of a target made with `mipmaps` from its level 0; only outside a pass. */
  generateMips(target: Target): void;
  /**
   * Fades the card target `target`, laid out as `frame`, across its bleed: every channel of
   * each texel outside the stage rectangle is scaled toward 0 at the target's border, and the
   * stage rectangle keeps its texels exactly. A pass of its own that keeps the target; only
   * outside a pass. Draws nothing without a bleed, or while its pipeline is not built.
   */
  fadeBleed(target: Target, frame: CardFrame): void;
  /**
   * Simulates the prepared effect up to progress `t` and draws it into its layer, for
   * `PassRecorder.effect` of this frame; only outside a pass. Throws when no effect is
   * prepared (`StageBackend.effects`).
   */
  effect(t: number): void;
}

/**
 * What `PassRecorder.composite` throws for a source that is the target its pass renders into:
 * WebGPU lets no pass read a texture it renders into, so the frame stops before its submit.
 */
export class SelfCompositeError extends Error {
  override readonly name = 'SelfCompositeError';

  constructor() {
    super('A pass composited the target it renders into, which WebGPU does not allow');
  }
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

export interface PassRecorder {
  /**
   * Draws `source` into `box` (target CSS px, or local CSS px through `options.transform`) of
   * the pass's target, which is `css` CSS px, blending over what the target holds. `uv` is the
   * texture coordinate of the box's far corner. Draws nothing while the pipeline of a still
   * frame format is not built yet. Throws SelfCompositeError when `source` is the target the
   * pass renders into, a Target or its texture.
   */
  composite(
    source: GPUTexture | Target,
    box: Box,
    uv: UvMax,
    css: CssSize,
    options?: CompositeOptions,
  ): void;
  /**
   * Draws the deck's background over all of the pass's target at animation time `timeMs`, in
   * the colors `accent`, its parallax following `pointer`. The target must be an 'ldr' target:
   * a pass into the canvas or an 'hdr' target throws. Draws nothing while the pipeline is not
   * built yet.
   */
  background(timeMs: number, accent: AccentUniforms, pointer: PointerPosition): void;
  /**
   * Draws the keynote slab from its element's snapshot, blending over the target. Draws
   * nothing while the element has no snapshot or the pipeline is not built yet. Reads `frame`
   * during the call only: the stage writes one frame object draw after draw.
   */
  slab(frame: SlabFrame): void;
  /**
   * Adds the light of the monolith glyph's neon tube to the target. The glyph's distance field
   * is built from its snapshot once per upload, in a command buffer submitted before the
   * frame's. Draws nothing while the element has no snapshot or a pipeline is not built yet.
   * Reads `frame` during the call only, as `slab`.
   */
  glyph(frame: GlyphFrame): void;
  /**
   * Draws the cards of the spatial deck in the order given, each blended over what the
   * target holds: the caller sorts them back to front (`byDepth`) and expands each card into
   * its draws (`cardDraws`). The pass's target is `css` CSS px. No face carries a `mask`: a
   * masked face belongs to an effect layer (`effect`). Draws nothing of a kind whose pipeline
   * is not built yet. Reads `draws` during the call only: the stage refills one array frame
   * after frame.
   */
  cards(draws: readonly CardDraw[], css: CssSize): void;
  /**
   * Draws screen-space transition `id` over all of the canvas with `uniforms`
   * (`transitionUniforms`), mixing the views of the last `prepareTransition`, and replacing
   * what the canvas holds. Only into the canvas: a pass into a target throws. Draws nothing
   * while the pipeline is not built yet or no views are prepared.
   */
  transition(id: ScreenTransitionId, uniforms: Float32Array): void;
  /**
   * Draws `draws` as `cards` does, among the effect layer the frame recorded
   * (`FrameRecorder.effect`) by depth, pixel by pixel: each card's fragments behind the layer's
   * matter, the layer, compressed toward its cap by `tone` (`schedule.ts` toneWeight), then
   * the cards' other fragments. A face with a `mask` hides the cells that are not on its card,
   * and fades those that no particle carries off it or onto it (`effects/matter/cells.ts`
   * cellOpacity). Only into the canvas: a pass into a target throws, and so does a frame that
   * recorded no effect. Also throws while a pipeline it needs is not built, so the caller draws
   * it only while `EffectHost.ready` is true. Reads `draws` during the call only, as `cards`.
   */
  effect(tone: number, draws: readonly CardDraw[], css: CssSize): void;
}
