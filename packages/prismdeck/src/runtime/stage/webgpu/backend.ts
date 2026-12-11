/**
 * The stage backend on WebGPU. `frame()` records one command encoder and submits it once:
 * each pass is a render pass over all of its target (the canvas's current texture for
 * 'canvas'), cleared or kept, and each draw takes the pipeline of its blend and the pass's
 * format from the device's PipelineCache. The still frame's pipelines are built before `ready`
 * resolves: the deck's background into rgba8unorm targets; compositing, the hero slab and the
 * hero glyph into the canvas and into rgba8unorm targets; the glyph's distance field; the
 * rgba8unorm mip chains; and the cards' faces and backs into the canvas and the fade of their
 * rgba8unorm targets across the bleed (`cards.ts`). The screen-space transitions' pipelines
 * (`effects/transitions/transition.ts`) build once the still frame's are built, so no slide
 * waits for them. A draw or a mip chain whose pipeline is still building (a target format the
 * still frame does not use, right after `createTarget`; a transition) is left out of its frame.
 * A glyph's distance field, built once per upload, goes in a command buffer of its own,
 * submitted before the frame's. Targets hold their top in row 0, like the element snapshots,
 * so a composite reads both alike. The views and bind groups a frame reads a texture through
 * are made outside the frames: a mipmapped target's chain as the target is made, a snapshot's
 * composite group as it is copied, a card face's group by `prepareCards`. `setBackground`
 * builds the pipeline of another background and draws it once built, as a deck update asks.
 * The uniform ring (`uniforms.ts`) holds what a frame of the deck's cards pushes
 * (frameUniformBlocks); `setCardCount` grows it for a deck update that adds cards.
 *
 * A lost device (`device.lost`, unless the backend destroyed it) takes the pipelines, the
 * targets and the element textures with it: drawing stops and `onLost` callbacks run.
 * `restore()` asks for a new adapter and device, configures the canvas again and builds the
 * pipelines again; the stage then uploads its elements again. An error the device reports
 * later (an uncaptured error, a failed target allocation) goes to the `onError` callbacks.
 * GPU objects that a frame being recorded may use are destroyed after its submit
 * (Retirement); on `dispose()` the effects' buffers and textures, then the device, go in a task
 * of its own, outside any `paint` event: Chrome 158 survives `device.destroy()` inside a
 * `paint` handler, and the separate task keeps the backend safe should a later version not.
 * Frames are timed where the device has timestamp queries (`timer.ts`).
 */
import {
  type EffectHost,
  type EffectState,
  type ElementTextureStore,
  type FrameRecorder,
  type PassRecorder,
  SelfCompositeError,
  type StageBackend,
  type Target,
  type TargetOptions,
} from '../backend.ts';
import type { BackgroundId } from '../../../deck-data.ts';
import { type EffectFrame, GpuEffectHost } from '../../effects/matter/host.ts';
import { type ScreenTransitionId, TransitionPass } from '../../effects/transitions/transition.ts';
import { PassGuard } from '../pass-guard.ts';
import type { TexelSize } from '../texels.ts';
import { BackgroundPass, backgroundKey } from './background.ts';
import { CardsPass, cardKeys } from './cards.ts';
import { CompositePass, compositeKey } from './composite.ts';
import { type Gpu, Retirement, requestGpu } from './device.ts';
import { GLYPH_FIELD_KEY, HeroPass, glyphKey, slabKey } from './hero.ts';
import { MipGenerator, mipsKey } from './mips.ts';
import { PipelineCache, type PipelineKey } from './pipelines.ts';
import { LDR_FORMAT, createTargetTexture, gpuElementTextures, targetFormat } from './textures.ts';
import { GpuTimer, type TimedFrame } from './timer.ts';
import { UniformRing } from './uniforms.ts';

/**
 * Uniform blocks one card's draws push in a frame at most: a particles move draws every card
 * twice, behind its effect layer and before it (PassRecorder.effect).
 */
const UNIFORM_BLOCKS_PER_CARD = 2;
/**
 * Uniform blocks a frame pushes besides its cards' draws, with room to spare. The draws of a
 * frame besides its cards push 13 at most: a screen-space move's frame draws two views, each
 * the background, its composite, a hero with its glyph's field (3) and a step, then the
 * transition.
 */
const UNIFORM_BLOCKS_BESIDE_CARDS = 64;

/**
 * The uniform blocks, each at its own aligned offset, that a frame of a deck of `cards` cards
 * (every step card of every slide, thumbnails included) pushes at most.
 */
function frameUniformBlocks(cards: number): number {
  return UNIFORM_BLOCKS_BESIDE_CARDS + UNIFORM_BLOCKS_PER_CARD * cards;
}

/** What `createWebgpuBackend` tells the stage about. */
export interface WebgpuBackendOptions {
  /**
   * The background the deck draws: the `?bg=` background when the page names one, else the
   * background `resolveBackground` picks from the `background` setting and the deck seed.
   */
  readonly background: BackgroundId;
  /**
   * The deck's cards, thumbnails included: the uniform ring holds what a frame that draws
   * every card pushes (frameUniformBlocks). `setCardCount` grows it for a deck update.
   */
  readonly cards: number;
  /** Called once each time the device is lost; `restore()` brings drawing back. */
  readonly onLost: () => void;
  /** Called with an error the device reports later; the stage cannot go on drawing. */
  readonly onError: (error: unknown) => void;
}

/** What the backend made on one device; a restored device gets its own. */
interface DeviceState {
  readonly gpu: Gpu;
  readonly pipelines: PipelineCache;
  readonly uniforms: UniformRing;
  readonly composite: CompositePass;
  readonly background: BackgroundPass;
  readonly hero: HeroPass;
  readonly cards: CardsPass;
  readonly transitions: TransitionPass;
  readonly effects: GpuEffectHost;
  readonly mips: MipGenerator;
  readonly timer: GpuTimer | null;
}

/** A target given out: its format and the view of level 0 a pass renders into. */
interface OwnTarget {
  readonly format: GPUTextureFormat;
  readonly view: GPUTextureView;
}

/**
 * What the passes of every device share: the backend's store, its background, the deck's cards,
 * its retirement.
 */
interface StateInputs {
  readonly store: ElementTextureStore;
  readonly background: BackgroundId;
  readonly cards: number;
  readonly retire: (texture: GPUTexture) => void;
  /** Hands an error the device of the state reports later to the `onError` callbacks. */
  readonly report: (device: GPUDevice, error: unknown) => void;
}

/** The bytes of the uniform ring of `device` for a deck of `cards` cards. */
function ringBytes(device: GPUDevice, cards: number): number {
  return frameUniformBlocks(cards) * device.limits.minUniformBufferOffsetAlignment;
}

function createState(gpu: Gpu, inputs: StateInputs): DeviceState {
  const { device } = gpu;
  const pipelines = new PipelineCache(device);
  const uniforms = new UniformRing(device, ringBytes(device, inputs.cards));
  const cards = new CardsPass(gpu, pipelines, uniforms);
  return {
    gpu,
    pipelines,
    uniforms,
    composite: new CompositePass(device, pipelines, uniforms),
    background: new BackgroundPass(device, pipelines, uniforms, inputs.background),
    hero: new HeroPass(device, pipelines, uniforms, inputs.store, inputs.retire),
    cards,
    transitions: new TransitionPass(device, pipelines, uniforms, gpu.format),
    effects: new GpuEffectHost(gpu, pipelines, uniforms, cards, inputs.retire, (error) => {
      inputs.report(device, error);
    }),
    mips: new MipGenerator(device, pipelines),
    timer: gpu.timestamps ? new GpuTimer(device) : null,
  };
}

/**
 * The pipelines a still frame draws with, for the deck's `background`, and the cards'
 * pipelines, so that the first move waits for none.
 */
export function stillFrameKeys(
  canvasFormat: GPUTextureFormat,
  background: BackgroundId,
): readonly PipelineKey[] {
  const formats = [canvasFormat, LDR_FORMAT];
  return [
    ...formats.map(compositeKey),
    mipsKey(LDR_FORMAT),
    backgroundKey(background, LDR_FORMAT),
    ...formats.flatMap((format) => [slabKey(format), glyphKey(format)]),
    GLYPH_FIELD_KEY,
    ...cardKeys(canvasFormat),
  ];
}

async function buildStillFrame(state: DeviceState, background: BackgroundId): Promise<void> {
  await Promise.all(
    stillFrameKeys(state.gpu.format, background).map((key) => state.pipelines.build(key)),
  );
}

function isTarget(source: GPUTexture | Target): source is Target {
  return 'texture' in source;
}

/**
 * The WebGPU backend of the stage `canvas`. Resolves null without an adapter. Rejects without
 * a 'webgpu' context; the device is destroyed then.
 */
export async function createWebgpuBackend(
  canvas: HTMLCanvasElement,
  options: WebgpuBackendOptions,
): Promise<StageBackend | null> {
  const gpu = await requestGpu(canvas);
  return gpu === null ? null : new WebgpuBackend(canvas, gpu, options);
}

class WebgpuBackend implements StageBackend {
  readonly ready: Promise<void>;
  readonly store: ElementTextureStore;
  readonly #canvas: HTMLCanvasElement;
  /** The background the backend draws: the one it was made with, or the last one set. */
  #background: BackgroundId;
  /** The deck's cards: the count it was made with, or the last one set. */
  #cards: number;
  /**
   * The canvas's 'webgpu' context, kept past a lost device so that `dispose()` unconfigures it.
   * A canvas has one context of a kind, so every device of the backend configures this one.
   */
  readonly #context: GPUCanvasContext;
  /** Null while the device is lost and once disposed. */
  #state: DeviceState | null = null;
  /** The targets given out on the device drawn with now; a lost device forgets them. */
  readonly #targets = new Map<Target, OwnTarget>();
  readonly #retirement = new Retirement();
  readonly #passes = new PassGuard();
  readonly #lostCallbacks: (() => void)[] = [];
  readonly #errorCallbacks: ((error: unknown) => void)[] = [];
  /** Devices this backend destroyed itself: their loss is no news. */
  readonly #destroyed = new WeakSet<GPUDevice>();
  /** Devices lost so far, even before they were drawn with. */
  readonly #lost = new WeakSet<GPUDevice>();
  /** The restore in progress, and the device it got so far. */
  #restoring: Promise<boolean> | null = null;
  #candidate: GPUDevice | null = null;
  /** Whether `frame()` records now: retired objects wait for its submit. */
  #recording = false;
  #disposed = false;

  /** Throws when the device's objects cannot be made; the device is destroyed then. */
  constructor(canvas: HTMLCanvasElement, gpu: Gpu, options: WebgpuBackendOptions) {
    this.#canvas = canvas;
    this.#background = options.background;
    this.#cards = options.cards;
    this.#context = gpu.context;
    this.#lostCallbacks.push(options.onLost);
    this.#errorCallbacks.push(options.onError);
    this.store = gpuElementTextures(
      canvas,
      () => this.#state?.gpu.device ?? null,
      this.#retireTexture,
      (texture) => {
        this.#readySnapshot(texture);
      },
    );
    this.#watch(gpu.device);
    let state: DeviceState;
    try {
      state = createState(gpu, this.#stateInputs());
    } catch (error) {
      this.#destroyNow(gpu.device);
      throw error;
    }
    this.#state = state;
    this.ready = buildStillFrame(state, this.#background).catch((error: unknown) => {
      // Mount awaits this outside a `paint` event, so the device can go at once.
      if (this.#state === state) {
        this.#state = null;
      }
      this.#destroyNow(state.gpu.device);
      throw error;
    });
    this.ready.then(
      () => {
        this.#buildTransitions(state);
      },
      () => undefined,
    );
  }

  readonly effects: EffectHost = {
    ready: (id) => this.#state?.effects.ready(id) ?? false,
    prepare: (state) => {
      this.#passes.outside('effects.prepare');
      if (this.#recording) {
        throw new Error('An effect is prepared outside a frame: it submits on its own');
      }
      this.#ownEffectTargets(state);
      this.#current().effects.prepare(state);
    },
    release: () => {
      this.#state?.effects.release();
    },
    free: () => {
      this.#state?.effects.free();
    },
  };

  onLost(callback: () => void): void {
    this.#lostCallbacks.push(callback);
  }

  onError(callback: (error: unknown) => void): void {
    this.#errorCallbacks.push(callback);
  }

  restore(): Promise<boolean> {
    if (this.#state !== null) {
      return Promise.resolve(true);
    }
    if (this.#disposed) {
      return Promise.resolve(false);
    }
    this.#restoring ??= this.#restoreDevice().finally(() => {
      this.#restoring = null;
      this.#candidate = null;
    });
    return this.#restoring;
  }

  dispose(): void {
    if (this.#disposed) {
      return;
    }
    this.#disposed = true;
    const state = this.#state;
    this.#state = null;
    this.#targets.clear();
    this.store.reset();
    const device = state?.gpu.device ?? null;
    if (device !== null) {
      this.#destroyed.add(device);
    }
    // A task of its own: dispose may run inside a `paint` event (a failing paint hands over).
    // Without a device (lost, or `ready` failed) the canvas may still hold its configuration.
    // A restore in progress unconfigures what it configured itself (#discard). The effects'
    // buffers and textures go first, outside any frame being recorded.
    const context = this.#context;
    setTimeout(() => {
      state?.effects.dispose();
      this.#retirement.flush();
      context.unconfigure();
      device?.destroy();
    }, 0);
  }

  createTarget(size: TexelSize, options: TargetOptions = {}): Target {
    this.#passes.outside('createTarget');
    const state = this.#current();
    const { device } = state.gpu;
    const texelFormat = options.format ?? 'ldr';
    const mipmaps = options.mipmaps === true;
    device.pushErrorScope('out-of-memory');
    let texture: GPUTexture;
    try {
      texture = createTargetTexture(device, size, { mipmaps, format: texelFormat });
    } finally {
      // Popped even when createTexture throws, or the scope would swallow later errors.
      device.popErrorScope().then(
        (error) => {
          if (error !== null) {
            this.#reportFrom(
              device,
              new Error(
                `The stage could not allocate a ${size.width}×${size.height} target: ${error.message}`,
                { cause: error },
              ),
            );
          }
        },
        (error: unknown) => {
          this.#reportFrom(device, error);
        },
      );
    }
    // A format the still frame does not draw into gets its pipelines here; until they are
    // built, compositing into it or filling its chain draws nothing.
    const format = targetFormat(texelFormat);
    const keys = mipmaps ? [compositeKey(format), mipsKey(format)] : [compositeKey(format)];
    for (const key of keys) {
      state.pipelines.build(key).catch((error: unknown) => {
        this.#reportFrom(device, error);
      });
    }
    // The views and groups that fill its chain, made now so no frame that fills it makes them.
    state.mips.prepare(texture);
    const target: Target = { texture, width: size.width, height: size.height };
    this.#targets.set(target, {
      format,
      view: texture.createView({ baseMipLevel: 0, mipLevelCount: 1 }),
    });
    return target;
  }

  deleteTarget(target: Target): void {
    if (!this.#targets.delete(target)) {
      // A target of a lost device, or of a disposed backend, went with its device.
      return;
    }
    this.#retireTexture(target.texture);
  }

  transitionReady(id: ScreenTransitionId): boolean {
    return this.#state?.transitions.ready(id) ?? false;
  }

  prepareTransition(from: Target, to: Target): void {
    this.#passes.outside('prepareTransition');
    const state = this.#current();
    this.#own(from);
    this.#own(to);
    state.transitions.prepare(from.texture, to.texture);
  }

  prepareCards(faces: readonly Target[]): void {
    this.#passes.outside('prepareCards');
    const state = this.#current();
    for (const face of faces) {
      this.#own(face);
    }
    state.cards.prepareFaces(faces.map(({ texture }) => texture));
  }

  setBackground(background: BackgroundId): void {
    this.#background = background;
    const state = this.#state;
    if (state !== null) {
      this.#switchBackground(state, background);
    }
  }

  setCardCount(cards: number): void {
    this.#passes.outside('setCardCount');
    if (this.#recording) {
      throw new Error('The card count is set outside a frame: the frame pushes into the ring');
    }
    this.#cards = cards;
    this.#state?.uniforms.reserve(ringBytes(this.#state.gpu.device, cards));
  }

  /**
   * Builds the pipeline of `background` on `state`, then draws it there unless another
   * background was set meanwhile or the device went. A failed build goes to `onError`.
   */
  #switchBackground(state: DeviceState, background: BackgroundId): void {
    state.pipelines.build(backgroundKey(background, LDR_FORMAT)).then(
      () => {
        if (this.#state === state && this.#background === background) {
          state.background.use(background);
        }
      },
      (error: unknown) => {
        this.#reportFrom(state.gpu.device, error);
      },
    );
  }

  frame(record: (frame: FrameRecorder) => void): void {
    const state = this.#state;
    if (state === null) {
      return;
    }
    const { device } = state.gpu;
    const encoder = device.createCommandEncoder({ label: 'prismdeck frame' });
    state.uniforms.begin();
    const timer = state.timer;
    const timed = timer?.begin() ?? null;
    let submittedAt: number | null = null;
    this.#recording = true;
    try {
      record(this.#frameRecorder(state, encoder, timed));
      if (timer !== null && timed !== null) {
        timer.end(encoder, timed);
      }
      device.queue.submit([encoder.finish()]);
      submittedAt = performance.now();
    } finally {
      this.#recording = false;
      this.#retirement.flush();
      if (timer !== null && timed !== null) {
        if (submittedAt === null) {
          timer.cancel(timed);
        } else {
          timer.read(timed, submittedAt);
        }
      }
    }
  }

  /**
   * Builds the screen-space transitions' and the effects' pipelines of `state`, after its still
   * frame's. A failed build goes to `onError`, as any pipeline the stage asked for.
   */
  #buildTransitions(state: DeviceState): void {
    for (const build of [state.transitions.build(), state.effects.build()]) {
      build.catch((error: unknown) => {
        this.#reportFrom(state.gpu.device, error);
      });
    }
  }

  /** What every device's passes share. */
  #stateInputs(): StateInputs {
    return {
      store: this.store,
      background: this.#background,
      cards: this.#cards,
      retire: this.#retireTexture,
      report: (device, error) => {
        this.#reportFrom(device, error);
      },
    };
  }

  /** Checks that the card targets an effect's `state` names are this backend's. */
  #ownEffectTargets(state: EffectState): void {
    this.#own(state.from);
    this.#own(state.to);
  }

  /** The device's objects; throws while the device is lost. */
  #current(): DeviceState {
    const state = this.#state;
    if (state === null) {
      throw new Error('The stage has no WebGPU device: it was lost or disposed');
    }
    return state;
  }

  /** What the backend keeps of a target it gave out; throws for any other target. */
  #own(target: Target): OwnTarget {
    const own = this.#targets.get(target);
    if (own === undefined) {
      throw new Error('The target was not made by this backend, or its device was lost');
    }
    return own;
  }

  /** Destroys `texture` once no frame being recorded can use it. */
  readonly #retireTexture = (texture: GPUTexture): void => {
    this.#retirement.retire(texture);
    if (!this.#recording) {
      this.#retirement.flush();
    }
  };

  /**
   * Readies an element snapshot just copied for the frames that read it: makes the bind group a
   * composite reads it through, and fills its mip chain, if it has one, in a command buffer of
   * its own, submitted at once. Uploads run in `paint` events, outside any frame, and the queue
   * runs the copy, this submit and the next frame's in that order, so no pass reads a chain half
   * filled.
   */
  #readySnapshot(texture: GPUTexture): void {
    const { gpu, mips, composite } = this.#current();
    composite.prepare(texture);
    if (texture.mipLevelCount <= 1) {
      return;
    }
    const encoder = gpu.device.createCommandEncoder({ label: 'prismdeck element mips' });
    mips.generate(encoder, texture);
    gpu.device.queue.submit([encoder.finish()]);
  }

  /**
   * Drops the device of a restore that failed or arrived after `dispose()`: the device goes at
   * once, and after `dispose()` the canvas it configured is unconfigured. Only outside a `paint`
   * event.
   */
  #discard(gpu: Gpu): void {
    if (this.#disposed) {
      gpu.context.unconfigure();
    }
    this.#destroyNow(gpu.device);
  }

  /** Destroys `device` now, its loss expected. Only outside a `paint` event. */
  #destroyNow(device: GPUDevice): void {
    this.#destroyed.add(device);
    device.destroy();
  }

  /** Follows the loss and the uncaptured errors of `device`. */
  #watch(device: GPUDevice): void {
    device.lost.then(
      () => {
        this.#lost.add(device);
        if (this.#destroyed.has(device) || this.#state?.gpu.device !== device) {
          return;
        }
        this.#onDeviceLost();
      },
      () => undefined,
    );
    device.addEventListener('uncapturederror', (event) => {
      this.#reportFrom(
        device,
        new Error(`The stage's WebGPU device reported an error: ${event.error.message}`, {
          cause: event.error,
        }),
      );
    });
  }

  /** Hands `error` of `device` to the `onError` callbacks, unless that device is not drawn with. */
  #reportFrom(device: GPUDevice, error: unknown): void {
    const drawsWith = this.#state?.gpu.device === device || this.#candidate === device;
    if (this.#disposed || !drawsWith || this.#destroyed.has(device)) {
      return;
    }
    for (const callback of this.#errorCallbacks) {
      callback(error);
    }
  }

  #onDeviceLost(): void {
    // Every object of the device went with it: nothing is left to free.
    this.#state = null;
    this.#targets.clear();
    this.store.reset();
    this.#retirement.flush();
    for (const callback of this.#lostCallbacks) {
      callback();
    }
  }

  /**
   * A new adapter and device, the canvas configured for it and the still frame's pipelines
   * built. The device of a failed attempt, or one that arrives after `dispose()`, is destroyed.
   */
  async #restoreDevice(): Promise<boolean> {
    const gpu = await requestGpu(this.#canvas);
    if (gpu === null) {
      return false;
    }
    if (this.#disposed) {
      this.#discard(gpu);
      return false;
    }
    this.#candidate = gpu.device;
    this.#watch(gpu.device);
    try {
      const state = createState(gpu, this.#stateInputs());
      await buildStillFrame(state, this.#background);
      if (this.#disposed) {
        this.#discard(gpu);
        return false;
      }
      if (this.#lost.has(gpu.device)) {
        return false;
      }
      this.#state = state;
      // The ring was made for the count of the restore's start; it grows when `setCardCount`
      // raised the count while the still frame was built.
      state.uniforms.reserve(ringBytes(gpu.device, this.#cards));
      if (state.background.id !== this.#background) {
        // `setBackground` ran while the still frame of the old background was built.
        this.#switchBackground(state, this.#background);
      }
      this.#buildTransitions(state);
      return true;
    } catch (error) {
      this.#discard(gpu);
      throw error;
    }
  }

  /** The recorder of one frame, recording into `encoder` with the objects of `state`. */
  #frameRecorder(
    state: DeviceState,
    encoder: GPUCommandEncoder,
    timed: TimedFrame | null,
  ): FrameRecorder {
    const guard = this.#passes;
    /** The effect this frame recorded, whose layer and cells its canvas pass uses. */
    let effect: EffectFrame | null = null;
    return {
      pass: (target, load, draw) => {
        guard.pass(() => {
          let view: GPUTextureView;
          let format: GPUTextureFormat;
          let size: TexelSize;
          if (target === 'canvas') {
            const texture = state.gpu.context.getCurrentTexture();
            view = texture.createView();
            format = state.gpu.format;
            size = texture;
          } else {
            ({ view, format } = this.#own(target));
            size = target;
          }
          const timestampWrites =
            timed === null
              ? undefined
              : state.timer?.passWrites(timed, target === 'canvas' ? 'canvas' : 'target');
          const pass = encoder.beginRenderPass({
            label: target === 'canvas' ? 'prismdeck canvas' : 'prismdeck target',
            colorAttachments: [
              load === 'keep'
                ? { view, loadOp: 'load', storeOp: 'store' }
                : { view, loadOp: 'clear', clearValue: [...load.clear], storeOp: 'store' },
            ],
            ...(timestampWrites === undefined ? {} : { timestampWrites }),
          });
          try {
            draw(this.#passRecorder(state, pass, target, format, size, effect));
          } finally {
            pass.end();
          }
        });
      },
      generateMips: (target) => {
        guard.outside('generateMips');
        this.#own(target);
        const timer = state.timer;
        const timestamps =
          timed === null || timer === null ? undefined : () => timer.passWrites(timed, 'target');
        state.mips.generate(encoder, target.texture, timestamps);
      },
      fadeBleed: (target, card) => {
        guard.outside('fadeBleed');
        const { view, format } = this.#own(target);
        const timestampWrites =
          timed === null ? undefined : state.timer?.passWrites(timed, 'target');
        const pass = encoder.beginRenderPass({
          label: 'prismdeck card bleed',
          colorAttachments: [{ view, loadOp: 'load', storeOp: 'store' }],
          ...(timestampWrites === undefined ? {} : { timestampWrites }),
        });
        try {
          state.cards.fadeBleed(pass, format, card);
        } finally {
          pass.end();
        }
      },
      effect: (t) => {
        guard.outside('effect');
        effect = state.effects.record(encoder, t);
      },
    };
  }

  /**
   * The recorder of one pass into `target` (a target or the canvas) of `format` and `size`
   * texels, in a frame that recorded `effect` (FrameRecorder.effect) or none.
   */
  #passRecorder(
    state: DeviceState,
    pass: GPURenderPassEncoder,
    target: Target | 'canvas',
    format: GPUTextureFormat,
    size: TexelSize,
    effect: EffectFrame | null,
  ): PassRecorder {
    const canvas = target === 'canvas';
    return {
      composite: (source, box, uv, css, options = {}) => {
        if (isTarget(source)) {
          this.#own(source);
        }
        const texture = isTarget(source) ? source.texture : source;
        if (!canvas && texture === target.texture) {
          // Recorded, the draw would reach the GPU as a validation error that fails the stage.
          throw new SelfCompositeError();
        }
        state.composite.draw(pass, format, texture, box, uv, css, options);
      },
      background: (timeMs, accent, pointer) => {
        state.background.draw(pass, format, size, timeMs, accent, pointer);
      },
      slab: (frame) => {
        state.hero.slab(pass, format, frame);
      },
      glyph: (frame) => {
        state.hero.glyph(pass, format, frame);
      },
      cards: (draws, css) => {
        state.cards.draw(pass, format, draws, css);
      },
      transition: (id, uniforms) => {
        if (!canvas) {
          throw new Error('A transition draws into the canvas only');
        }
        state.transitions.draw(pass, id, uniforms);
      },
      effect: (tone, draws, css) => {
        if (!canvas) {
          throw new Error('An effect layer composites into the canvas only');
        }
        if (effect === null) {
          throw new Error(
            'PassRecorder.effect() needs FrameRecorder.effect() earlier in the frame',
          );
        }
        // Each card twice, a fragment once: behind the layer's particles, then before them.
        state.cards.draw(pass, format, draws, css, { effect: effect.cards, side: 'behind' });
        effect.composite(pass, format, size, tone);
        state.cards.draw(pass, format, draws, css, { effect: effect.cards, side: 'front' });
      },
    };
  }
}
