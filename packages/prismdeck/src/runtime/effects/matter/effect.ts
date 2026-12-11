/**
 * The effects of the page moves that fly the camera (spec §7.6): the departing page's pixels
 * fly through the deck's space and come together on the card flown to, as the camera flies
 * the `swoop` arc. An effect is a MatterEffect: a compute side, prepared once per move and
 * simulated every frame in fixed steps tied to the progress (`schedule.ts`), and a draw into
 * the effect layer (`layer.ts`), an rgba16float color with depth that the stage composites
 * among the cards. Its cells (`cells.ts`) leave the card left and land on the card flown to at
 * times of their own, which it writes into its cell map with whether a particle carries each;
 * the live cards' faces read the map to hide the cells that are not on them, and to fade those
 * no particle carries (`stage/webgpu/shaders/card-mask.wgsl`). The effect host (`host.ts`)
 * runs one effect at a time.
 *
 * MATTER_EFFECTS registers the effects: `particles` alone (`particles.ts`).
 */
import type { EffectState } from '../../stage/backend.ts';
import type { Gpu } from '../../stage/webgpu/device.ts';
import type { PipelineCache } from '../../stage/webgpu/pipelines.ts';
import { createParticles } from './particles.ts';

/** The page moves that draw an effect: every page move but the screen-space transitions. */
export type MatterEffectId = 'particles';

/** The ids of MATTER_EFFECTS, in the order the host builds them. */
export const MATTER_EFFECT_IDS: readonly MatterEffectId[] = ['particles'];

export interface MatterEffect {
  readonly id: 'particles';
  /**
   * The shared parts the effect reads besides its own: none. The stage has no environment map
   * to reflect and no antialiasing of the layer's edges.
   */
  readonly uses: { readonly environment: false; readonly edgeAa: false };
  /**
   * The builds of its pipelines, started as it was made: resolves once each is built, or
   * rejects with the error of the first that fails.
   */
  readonly built: Promise<void>;
  /** Whether every pipeline it computes and draws with is built. */
  ready(): boolean;
  /**
   * Once per move, before its first frame, both card targets composed: makes what the move
   * needs that the move before did not make (its buffers, its cell map, its bind groups),
   * records its preparation and submits it on its own. Outside any frame.
   */
  prepare(state: EffectState): void;
  /**
   * Records the steps from the ones done so far toward those of progress `t`
   * (`schedule.ts` stepsAt), at most a bounded number per frame (`schedule.ts` stepsToRun),
   * outside any pass, and writes the frame's uniforms.
   */
  simulate(encoder: GPUCommandEncoder, t: number): void;
  /**
   * Draws into the layer's pass (LAYER_COLOR_FORMAT color, LAYER_DEPTH_FORMAT depth) at
   * progress `t`, after simulate() of the same frame.
   */
  draw(pass: GPURenderPassEncoder, t: number): void;
  /**
   * The cell map of the move prepared (`matter-gpu.ts` CELL_MAP_FORMAT): what the live cards'
   * faces are masked with. It spans the card target as the face's texture does (the card's
   * rectangle and its bleed), its texels the target's cells. Null before the first prepare()
   * and after dispose().
   */
  cellMap(): GPUTexture | null;
  /** Frees every GPU object it made; a prepare() afterwards makes them anew. */
  dispose(): void;
}

export type MatterEffectFactory = (gpu: Gpu, pipelines: PipelineCache) => MatterEffect;

/** The effects of the page moves, by id. */
export const MATTER_EFFECTS: Readonly<Record<MatterEffectId, MatterEffectFactory>> = {
  particles: createParticles,
};
