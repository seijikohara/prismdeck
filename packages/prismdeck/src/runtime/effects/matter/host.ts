/**
 * The effects of one WebGPU device (`StageBackend.effects`): one instance of each effect of
 * MATTER_EFFECTS (`effect.ts`), the effect layer and its composite (`layer.ts`), and the
 * pipelines every effect frame needs besides the effect's own: the layer's composite and the
 * cards drawn among the layer (`stage/webgpu/cards.ts` effectCardKeys), onto the canvas.
 * build() makes the effects and starts those pipelines after the still frame's, so no slide
 * waits for them; until every pipeline it started is built, ready() is false for every effect
 * and a move flies its camera alone, so no compile runs under an effect's first move.
 *
 * One effect runs at a time. prepare() readies it for a move before the move's first frame:
 * the layer made at the card targets' stage rectangle and used for the first time in a submit
 * of its own (EffectLayer.prime), the bind groups the frames bind made (the composite's, the
 * live cards' faces, the cards' among the layer), and the effect's own preparation submitted. Each frame then records
 * the effect's simulation and its layer (record), whose composite, cells and depth that
 * frame's passes use, and makes no GPU object; release() ends the move. What the moves keep
 * from one to the next (each effect's storage and the layer) goes with free(), which the stage
 * calls while the tab is hidden, and with dispose(), which the backend calls as it goes; the
 * next prepare() makes it anew. A restored device gets a host of its own.
 */
import type { EffectHost, EffectState } from '../../stage/backend.ts';
import type { TexelSize } from '../../stage/texels.ts';
import { type CardEffect, effectCardKeys } from '../../stage/webgpu/cards.ts';
import type { Gpu } from '../../stage/webgpu/device.ts';
import type { PipelineCache, PipelineKey } from '../../stage/webgpu/pipelines.ts';
import type { UniformRing } from '../../stage/webgpu/uniforms.ts';
import {
  MATTER_EFFECTS,
  MATTER_EFFECT_IDS,
  type MatterEffect,
  type MatterEffectFactory,
  type MatterEffectId,
} from './effect.ts';
import { EffectLayer, LayerCompositePass, effectLayerSize, layerCompositeKey } from './layer.ts';
import { LAYER_DEPTH_TERMS } from './matter-gpu.ts';

/** What a frame recorded of its effect (GpuEffectHost.record), for the frame's passes. */
export interface EffectFrame {
  /**
   * What the cards drawn among the layer read this frame: the cells the live cards' faces are
   * masked with, the progress, and the layer's depth.
   */
  readonly cards: CardEffect;
  /**
   * Composites the frame's layer over `pass`, a pass into a target of `format` and `size`
   * texels (the canvas), compressed by `tone`.
   */
  composite(
    pass: GPURenderPassEncoder,
    format: GPUTextureFormat,
    size: TexelSize,
    tone: number,
  ): void;
}

/**
 * What the host readies of the cards drawn among a move's layer: the live cards' faces
 * (`CardsPass.prepareFaces`), and the groups of the layer and its cells
 * (`CardsPass.prepareLayer`).
 */
export interface LayerCards {
  prepareFaces(faces: readonly GPUTexture[]): void;
  prepareLayer(effect: CardEffect): void;
}

/** The CardEffect a move's frames hand the cards, its progress written frame by frame. */
interface MovingCards {
  cells: GPUTexture;
  progress: number;
  depth: GPUTexture;
  readonly layerDepth: Float32Array;
}

export class GpuEffectHost implements EffectHost {
  readonly #gpu: Gpu;
  readonly #pipelines: PipelineCache;
  readonly #uniforms: UniformRing;
  readonly #cards: LayerCards;
  readonly #registry: Readonly<Record<MatterEffectId, MatterEffectFactory>>;
  readonly #layer: EffectLayer;
  readonly #report: (error: unknown) => void;
  /** The pipelines every effect frame needs besides the effect's own. */
  readonly #keys: readonly PipelineKey[];
  /** Made by build(): its bind group compiles the composite's shader. */
  #composite: LayerCompositePass | null = null;
  /** The effects, made by build(). */
  readonly #effects = new Map<MatterEffectId, MatterEffect>();
  #building: Promise<void> | null = null;
  /** Whether every pipeline build() started is built: no effect is ready before. */
  #built = false;
  /** The effect prepared for the move that runs; null between moves. */
  #active: MatterEffect | null = null;
  #moving: MovingCards | null = null;
  /** What the frames of the move that runs hand their passes; made as it is prepared. */
  #frame: EffectFrame | null = null;

  /**
   * `cards` readies the cards drawn among the layer; `retire` destroys a texture once no frame
   * being recorded uses it; `report` hands on an error the device reports later (the layer's or
   * an effect's allocation failing); `registry` is MATTER_EFFECTS unless a test gives its own.
   */
  constructor(
    gpu: Gpu,
    pipelines: PipelineCache,
    uniforms: UniformRing,
    cards: LayerCards,
    retire: (texture: GPUTexture) => void,
    report: (error: unknown) => void,
    registry: Readonly<Record<MatterEffectId, MatterEffectFactory>> = MATTER_EFFECTS,
  ) {
    this.#gpu = gpu;
    this.#pipelines = pipelines;
    this.#uniforms = uniforms;
    this.#cards = cards;
    this.#registry = registry;
    this.#report = report;
    this.#layer = new EffectLayer(gpu.device, retire, report);
    this.#keys = [layerCompositeKey(gpu.format), ...effectCardKeys(gpu.format)];
    // A move that runs gets the groups of its cards among the layer again, outside its frames.
    // The cards pass registered its own callback, which forgot them, as it was made: before
    // the host it is handed to, so that callback runs first.
    uniforms.onGrow(() => {
      const moving = this.#moving;
      if (moving !== null) {
        this.#cards.prepareLayer(moving);
      }
    });
  }

  /**
   * Makes the effects, which start building their own pipelines, and builds the pipelines every
   * effect frame needs; resolves once all are built, or rejects with the error of a failed
   * build. Once: a later call returns the same promise.
   */
  build(): Promise<void> {
    this.#building ??= this.#startBuilding().then(() => {
      this.#built = true;
    });
    return this.#building;
  }

  ready(id: MatterEffectId): boolean {
    const effect = this.#effects.get(id);
    return (
      this.#built &&
      effect !== undefined &&
      this.#keys.every((key) => this.#pipelines.get(key) !== null) &&
      effect.ready()
    );
  }

  prepare(state: EffectState): void {
    const effect = this.#effects.get(state.id);
    if (effect === undefined || !this.ready(state.id)) {
      throw new Error(`The ${state.id} effect was prepared before it was ready`);
    }
    this.release();
    const layer = this.#layer;
    layer.ensure(effectLayerSize(state.frame));
    const { device } = this.#gpu;
    const encoder = device.createCommandEncoder({
      label: `prismdeck effect prepare (${state.id})`,
    });
    layer.prime(encoder);
    device.queue.submit([encoder.finish()]);
    // What the effect allocates runs out in a scope of its own, which names it.
    device.pushErrorScope('out-of-memory');
    try {
      effect.prepare(state);
    } finally {
      device.popErrorScope().then(
        (error) => {
          if (error !== null) {
            this.#report(
              new Error(`The stage could not allocate the ${state.id} effect: ${error.message}`, {
                cause: error,
              }),
            );
          }
        },
        (error: unknown) => {
          this.#report(error);
        },
      );
    }
    const cells = effect.cellMap();
    if (cells === null) {
      throw new Error(`The ${state.id} effect has no cell map after it was prepared`);
    }
    const moving: MovingCards = {
      cells,
      progress: 0,
      depth: layer.depth,
      layerDepth: LAYER_DEPTH_TERMS,
    };
    const composite = this.#made();
    const color = layer.color;
    composite.prepare(color);
    this.#cards.prepareFaces([state.from.texture, state.to.texture]);
    this.#cards.prepareLayer(moving);
    this.#active = effect;
    this.#moving = moving;
    this.#frame = {
      cards: moving,
      composite: (pass, format, size, tone) => {
        composite.draw(pass, format, color, size, tone);
      },
    };
  }

  release(): void {
    this.#active = null;
    this.#moving = null;
    this.#frame = null;
  }

  /**
   * Records a frame of the prepared effect at progress `t` into `encoder`, outside any pass:
   * its steps up to `t`, then its layer. Makes no GPU object. Throws when no effect is
   * prepared.
   */
  record(encoder: GPUCommandEncoder, t: number): EffectFrame {
    const effect = this.#active;
    const moving = this.#moving;
    const frame = this.#frame;
    if (effect === null || moving === null || frame === null) {
      throw new Error('The effect was drawn without being prepared for the move');
    }
    moving.progress = t;
    effect.simulate(encoder, t);
    const pass = this.#layer.begin(encoder);
    try {
      effect.draw(pass, t);
    } finally {
      pass.end();
    }
    return frame;
  }

  /**
   * Ends the move that runs and frees what the effects and the layer made for the moves; the
   * pipelines stay, and the next prepare() makes the rest anew.
   */
  free(): void {
    this.release();
    for (const effect of this.#effects.values()) {
      effect.dispose();
    }
    this.#layer.release();
  }

  /** Frees what the effects and the layer made, as the backend is disposed. */
  dispose(): void {
    this.free();
  }

  /** The layer's composite; build() makes it, before any effect can be ready. */
  #made(): LayerCompositePass {
    const composite = this.#composite;
    if (composite === null) {
      throw new Error('The effect layer has no composite before the effects are built');
    }
    return composite;
  }

  async #startBuilding(): Promise<void> {
    this.#composite = new LayerCompositePass(this.#gpu.device, this.#pipelines, this.#uniforms);
    for (const id of MATTER_EFFECT_IDS) {
      this.#effects.set(id, this.#registry[id](this.#gpu, this.#pipelines));
    }
    await Promise.all([
      ...this.#keys.map((key) => this.#pipelines.build(key)),
      ...[...this.#effects.values()].map((effect) => effect.built),
    ]);
  }
}
