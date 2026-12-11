/**
 * The cards of the spatial deck (`space/card-pass.ts`) on WebGPU: a face from its card target,
 * read through the target's mip chain, and a back as the plate (`shaders/card.wgsl`), both on
 * the stage quad and blended 'over' in the order given (no depth buffer: the caller sorts them
 * back to front), each over its edge glow in its slide gradient (`CardDraw.glow`); and the fade
 * of a card target across its bleed (`shaders/card-bleed.wgsl`), blended 'multiply'. Each draw
 * pushes its uniform block to the frame's ring (`uniforms.ts`) and draws nothing while its
 * pipeline is not built. The backend builds the cards' pipelines (cardKeys) after the still
 * frame's, as it builds the transitions', so the first slide waits for none of them; a move or
 * the overview asked for meanwhile waits for them, and no thumbnail is captured before them
 * (`StageBackend.cardsReady`).
 *
 * A draw allocates nothing once each texture it reads has its bind group: the uniform blocks
 * are preallocated, the plate and the rim are written into them once at construction, a draw
 * writes only the members that change, the dynamic offset goes through a preallocated array,
 * and each pipeline is looked up with the key kept for its format (`keyPerFormat`). The stage
 * makes a face's group before a frame draws it (prepareFaces): a live card's as its card target
 * is made (`CardTargets`), a thumbnail's as it is captured.
 *
 * In a move that draws an effect layer, every card is drawn among the layer: twice, before the
 * layer's composite and after it, each time only its fragments on that side of the layer's
 * matter by the layer's depth (`shaders/card-layer.wgsl`). A live card's face carries a mask
 * there (`CardDraw.mask`) and is read through the effect's cell map (`shaders/card-mask.wgsl`),
 * which hides the cells that are not on that card at the move's progress and fades those that
 * no particle carries off it or onto it. The effect builds those pipelines (effectCardKeys)
 * before it draws, and makes their bind groups of the layer's depth and of its cell map as a
 * move is prepared (prepareLayer), so the move's frames make none. Every face program reads
 * its card target through bind group layouts of equal entries, which WebGPU treats as
 * group-equivalent, so a face's texture group serves them all.
 */
import type { CssSize } from '../backend.ts';
import {
  CARD_BACK_ALPHA,
  CARD_BACK_RGB,
  CARD_BACK_RIM_ALPHA,
  CARD_BACK_RIM_PX,
  CARD_BACK_RIM_RGB,
  type CardDraw,
  type CardFrame,
  type CardMaskSide,
} from '../space/card-pass.ts';
import { FULLSCREEN_VERTICES, QUAD_VERTICES } from './common.ts';
import type { Gpu } from './device.ts';
import {
  type PipelineCache,
  type PipelineKey,
  type StageProgram,
  keyPerFormat,
} from './pipelines.ts';
import CARD_BLEED from './shaders/card-bleed.wgsl?raw';
import CARD_LAYER from './shaders/card-layer.wgsl?raw';
import CARD_MASK from './shaders/card-mask.wgsl?raw';
import CARD from './shaders/card.wgsl?raw';
import FULLSCREEN from './shaders/fullscreen.wgsl?raw';
import QUAD from './shaders/quad.wgsl?raw';
import { LDR_FORMAT } from './textures.ts';
import type { UniformRing } from './uniforms.ts';

const FLOAT_BYTES = Float32Array.BYTES_PER_ELEMENT;

/** Bytes of the Card uniform block of card.wgsl, padded to its 16-byte alignment. */
export const CARD_UNIFORM_BYTES = 208;
/** Offsets of the Card block's members, in floats. */
export const CARD_AT = {
  transform: 0,
  quad: 16,
  canvas: 20,
  cardSize: 22,
  bleed: 24,
  rimWidth: 26,
  opacity: 27,
  plate: 28,
  rim: 32,
  maskSide: 36,
  progress: 37,
  layerSide: 38,
  layerDepth: 40,
  glowA: 44,
  glow: 47,
  glowB: 48,
} as const;

/** Bytes of the Bleed uniform block of card-bleed.wgsl, padded to its 16-byte alignment. */
export const BLEED_UNIFORM_BYTES = 32;
/** Offsets of the Bleed block's members, in floats. */
const BLEED_AT = { stage: 0, bleed: 4 } as const;

/** The Card block's maskSide of each side (card-mask.wgsl MASK_FROM, MASK_TO). */
export const MASK_SIDES: Readonly<Record<CardMaskSide, number>> = { from: 1, to: 2 };
/** The Card block's maskSide of a face without a mask. */
const NO_MASK = 0;

/**
 * The side of a frame's effect layer a draw of cards keeps of each card: the fragments behind
 * the layer's matter, drawn before its composite, or the others, drawn after it.
 */
export type LayerSide = 'behind' | 'front';

/** The Card block's layerSide of each side (card-layer.wgsl LAYER_BEHIND, LAYER_FRONT). */
export const LAYER_SIDES: Readonly<Record<LayerSide, number>> = { behind: 1, front: 2 };

/** Anisotropic filtering of the faces, seen at a slant in flights. */
const MAX_ANISOTROPY = 16;

/** The bind group of a masked face that reads the effect's cell map. */
const CELL_MAP_GROUP = 2;
const CELL_MAP_LABEL = 'card cell map';

/** The plate's and the rim's colors, premultiplied, as the Card block holds them. */
const PLATE: Float32Array = Float32Array.of(
  CARD_BACK_RGB[0] * CARD_BACK_ALPHA,
  CARD_BACK_RGB[1] * CARD_BACK_ALPHA,
  CARD_BACK_RGB[2] * CARD_BACK_ALPHA,
  CARD_BACK_ALPHA,
);
const RIM: Float32Array = Float32Array.of(
  CARD_BACK_RIM_RGB[0] * CARD_BACK_RIM_ALPHA,
  CARD_BACK_RIM_RGB[1] * CARD_BACK_RIM_ALPHA,
  CARD_BACK_RIM_RGB[2] * CARD_BACK_RIM_ALPHA,
  CARD_BACK_RIM_ALPHA,
);

/** The Card block at a dynamic offset of the ring, seen by both stages. */
function cardBlockEntry(): GPUBindGroupLayoutEntry {
  return {
    binding: 0,
    visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT,
    buffer: { type: 'uniform', hasDynamicOffset: true, minBindingSize: CARD_UNIFORM_BYTES },
  };
}

/** The card sampler, in a face's frame group. */
function cardSamplerEntry(): GPUBindGroupLayoutEntry {
  return { binding: 1, visibility: GPUShaderStage.FRAGMENT, sampler: { type: 'filtering' } };
}

/** The effect layer's depth, read by the cards drawn among the layer, in their frame group. */
function layerDepthEntry(): GPUBindGroupLayoutEntry {
  return { binding: 2, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'depth' } };
}

/** A face's card target, in a group of its own. */
function faceTextureEntry(): GPUBindGroupLayoutEntry {
  return { binding: 0, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } };
}

const CARD_CODE = [QUAD, CARD].join('\n');
/** A card drawn among an effect layer: the card, and the layer's side of each fragment. */
const CARD_LAYER_CODE = [QUAD, CARD, CARD_LAYER].join('\n');

/** A card's face: its card target, sampled across its mip chain. */
const CARD_FACE_PROGRAM: StageProgram = {
  label: 'card face',
  code: CARD_CODE,
  vertexEntry: 'vs',
  fragmentEntry: 'face',
  topology: 'triangle-strip',
  groups: () => [[cardBlockEntry(), cardSamplerEntry()], [faceTextureEntry()]],
};

/** A card's back: the plate and its rim, which read no texture. */
const CARD_BACK_PROGRAM: StageProgram = {
  label: 'card back',
  code: CARD_CODE,
  vertexEntry: 'vs',
  fragmentEntry: 'back',
  topology: 'triangle-strip',
  groups: () => [[cardBlockEntry()]],
};

/**
 * A live card's face in a move that draws an effect layer: the face, less the cells the
 * effect's cell map puts elsewhere at the move's progress and with the cells it fades faded,
 * on one side of the layer.
 */
const CARD_MASKED_FACE_PROGRAM: StageProgram = {
  label: 'card masked face',
  code: [CARD_LAYER_CODE, CARD_MASK].join('\n'),
  vertexEntry: 'vs',
  fragmentEntry: 'maskedFace',
  topology: 'triangle-strip',
  groups: () => [
    [cardBlockEntry(), cardSamplerEntry(), layerDepthEntry()],
    [faceTextureEntry()],
    // The cell map holds 32-bit floats, read with textureLoad: not filterable.
    [
      {
        binding: 0,
        visibility: GPUShaderStage.FRAGMENT,
        texture: { sampleType: 'unfilterable-float' },
      },
    ],
  ],
};

/** Any other face in a move that draws an effect layer, on one side of the layer. */
const CARD_SPLIT_FACE_PROGRAM: StageProgram = {
  label: 'card split face',
  code: CARD_LAYER_CODE,
  vertexEntry: 'vs',
  fragmentEntry: 'splitFace',
  topology: 'triangle-strip',
  groups: () => [[cardBlockEntry(), cardSamplerEntry(), layerDepthEntry()], [faceTextureEntry()]],
};

/** A back in a move that draws an effect layer, on one side of the layer. */
const CARD_SPLIT_BACK_PROGRAM: StageProgram = {
  label: 'card split back',
  code: CARD_LAYER_CODE,
  vertexEntry: 'vs',
  fragmentEntry: 'splitBack',
  topology: 'triangle-strip',
  groups: () => [[cardBlockEntry(), layerDepthEntry()]],
};

/**
 * The programs of the cards drawn among an effect layer, whose frame groups hold the layer's
 * depth (prepareLayer).
 */
const LAYER_PROGRAMS: readonly StageProgram[] = [
  CARD_MASKED_FACE_PROGRAM,
  CARD_SPLIT_FACE_PROGRAM,
  CARD_SPLIT_BACK_PROGRAM,
];

/** The fade of a card target across its bleed, over the whole target. */
const CARD_BLEED_PROGRAM: StageProgram = {
  label: 'card bleed',
  code: [FULLSCREEN, CARD_BLEED].join('\n'),
  vertexEntry: 'fullscreen',
  fragmentEntry: 'fadeBleed',
  topology: 'triangle-list',
  groups: () => [
    [
      {
        binding: 0,
        visibility: GPUShaderStage.FRAGMENT,
        buffer: { type: 'uniform', hasDynamicOffset: true, minBindingSize: BLEED_UNIFORM_BYTES },
      },
    ],
  ],
};

/** The pipeline that draws a card's face 'over' a target of `format`: one key per format. */
export const cardFaceKey: (format: GPUTextureFormat) => PipelineKey = keyPerFormat((format) => ({
  program: CARD_FACE_PROGRAM,
  blend: 'over',
  format,
  depth: null,
}));

/** The pipeline that draws a card's back 'over' a target of `format`: one key per format. */
export const cardBackKey: (format: GPUTextureFormat) => PipelineKey = keyPerFormat((format) => ({
  program: CARD_BACK_PROGRAM,
  blend: 'over',
  format,
  depth: null,
}));

/** The pipeline that draws a live card's masked face 'over' a target of `format`. */
export const cardMaskedFaceKey: (format: GPUTextureFormat) => PipelineKey = keyPerFormat(
  (format) => ({ program: CARD_MASKED_FACE_PROGRAM, blend: 'over', format, depth: null }),
);

/** The pipeline that draws any other face among an effect layer 'over' a target of `format`. */
export const cardSplitFaceKey: (format: GPUTextureFormat) => PipelineKey = keyPerFormat(
  (format) => ({ program: CARD_SPLIT_FACE_PROGRAM, blend: 'over', format, depth: null }),
);

/** The pipeline that draws a back among an effect layer 'over' a target of `format`. */
export const cardSplitBackKey: (format: GPUTextureFormat) => PipelineKey = keyPerFormat(
  (format) => ({ program: CARD_SPLIT_BACK_PROGRAM, blend: 'over', format, depth: null }),
);

/**
 * The pipeline that fades a card target across its bleed: the target scaled by the fade,
 * channel by channel ('multiply'). One key per format.
 */
export const cardBleedKey: (format: GPUTextureFormat) => PipelineKey = keyPerFormat((format) => ({
  program: CARD_BLEED_PROGRAM,
  blend: 'multiply',
  format,
  depth: null,
}));

/** cardKeys of each canvas format, kept so that a check of them allocates nothing. */
const CARD_KEYS = new Map<GPUTextureFormat, readonly PipelineKey[]>();

/**
 * The pipelines the cards draw with: faces and backs onto the canvas (of `canvasFormat`),
 * where the stage draws its moves, and the bleed's fade in the card targets ('ldr'). The same
 * array for a format each time.
 */
export function cardKeys(canvasFormat: GPUTextureFormat): readonly PipelineKey[] {
  let keys = CARD_KEYS.get(canvasFormat);
  if (keys === undefined) {
    keys = [cardFaceKey(canvasFormat), cardBackKey(canvasFormat), cardBleedKey(LDR_FORMAT)];
    CARD_KEYS.set(canvasFormat, keys);
  }
  return keys;
}

/**
 * The pipelines the cards of a frame that draws an effect layer draw with onto a target of
 * `format` (the canvas): the effect builds them before it draws.
 */
export function effectCardKeys(format: GPUTextureFormat): readonly PipelineKey[] {
  return [cardMaskedFaceKey(format), cardSplitFaceKey(format), cardSplitBackKey(format)];
}

/**
 * A frame's effect as the cards drawn among its layer read it: the cells the live cards' faces
 * are masked with, and the layer's depth the cards are split at.
 */
export interface CardEffect {
  /**
   * The effect's cell map: per texel of a card target, the (depart, arrive) times of the cell
   * there and whether a particle carries it off the card left and onto the card flown to.
   */
  readonly cells: GPUTexture;
  /** The move's progress, which the cells' times are compared with. */
  readonly progress: number;
  /** The effect layer's depth, as the frame drew it. */
  readonly depth: GPUTexture;
  /** The terms that turn a perspective w into the layer's depth: near w, scale, tolerance, 0. */
  readonly layerDepth: Float32Array;
}

/** A draw of cards among a frame's effect layer: the effect, and the side of it kept. */
export interface CardLayer {
  readonly effect: CardEffect;
  readonly side: LayerSide;
}

/** The frame groups of the draws outside an effect layer: the ring's block, and a face's sampler. */
interface FrameGroups {
  readonly face: GPUBindGroup;
  readonly back: GPUBindGroup;
  readonly bleed: GPUBindGroup;
}

/** A draw of a card's face. */
type FaceDraw = Extract<CardDraw, { kind: 'face' }>;
/** A draw of a card's back. */
type BackDraw = Extract<CardDraw, { kind: 'back' }>;

function cardBlock(): Float32Array {
  return new Float32Array(CARD_UNIFORM_BYTES / FLOAT_BYTES);
}

/** A Card block of a back: the plate, the rim and its width, written once. */
function backBlock(): Float32Array {
  const block = cardBlock();
  block[CARD_AT.rimWidth] = CARD_BACK_RIM_PX;
  block.set(PLATE, CARD_AT.plate);
  block.set(RIM, CARD_AT.rim);
  return block;
}

/** Draws the faces and backs of cards, and fades a card target across its bleed. */
export class CardsPass {
  readonly #device: GPUDevice;
  readonly #pipelines: PipelineCache;
  readonly #uniforms: UniformRing;
  /** Made again as the ring grows. */
  #groups: FrameGroups;
  /** The sampler the faces read their mip chains with. */
  readonly #sampler: GPUSampler;
  /**
   * The bind groups of each texture (a face, a cell map, or an effect layer's depth in the
   * frame group of a card drawn among the layer) by the layout they were made for: made as the
   * texture is prepared (on its first draw otherwise) and kept as long as the texture lives;
   * the frame groups of a layer's depth, which bind the ring, until the ring grows (#regroup).
   */
  readonly #textureGroups = new WeakMap<GPUBindGroupLayout, WeakMap<GPUTexture, GPUBindGroup>>();
  /** The blocks of each kind of draw; a draw writes only the members that change. */
  readonly #faceBlock = cardBlock();
  readonly #backBlock = backBlock();
  readonly #layerFaceBlock = cardBlock();
  readonly #layerBackBlock = backBlock();
  readonly #bleedBlock = new Float32Array(BLEED_UNIFORM_BYTES / FLOAT_BYTES);
  /** The dynamic offset of the draw being recorded. */
  readonly #offsets = new Uint32Array(1);

  constructor(gpu: Pick<Gpu, 'device'>, pipelines: PipelineCache, uniforms: UniformRing) {
    const { device } = gpu;
    this.#device = device;
    this.#pipelines = pipelines;
    this.#uniforms = uniforms;
    this.#sampler = device.createSampler({
      label: 'card',
      magFilter: 'linear',
      minFilter: 'linear',
      mipmapFilter: 'linear',
      addressModeU: 'clamp-to-edge',
      addressModeV: 'clamp-to-edge',
      maxAnisotropy: MAX_ANISOTROPY,
    });
    this.#groups = this.#frameGroups();
    uniforms.onGrow(() => {
      this.#regroup();
    });
  }

  /**
   * Fades the card target `pass` draws into (of `format`, the whole target) across the bleed of
   * `frame`: every channel of each texel outside the stage rectangle is scaled toward 0 at the
   * border, and the stage rectangle is left as it is. Nothing without a bleed or while the
   * pipeline is not built; returns whether it drew.
   */
  fadeBleed(pass: GPURenderPassEncoder, format: GPUTextureFormat, frame: CardFrame): boolean {
    if (frame.bleedTexels <= 0) {
      return false;
    }
    const pipeline = this.#pipelines.get(cardBleedKey(format));
    if (pipeline === null) {
      return false;
    }
    const block = this.#bleedBlock;
    const { bleedTexels, target } = frame;
    block[BLEED_AT.stage] = bleedTexels;
    block[BLEED_AT.stage + 1] = bleedTexels;
    block[BLEED_AT.stage + 2] = target.width - bleedTexels;
    block[BLEED_AT.stage + 3] = target.height - bleedTexels;
    block[BLEED_AT.bleed] = bleedTexels;
    this.#bind(pass, pipeline, this.#groups.bleed, block);
    pass.draw(FULLSCREEN_VERTICES);
    return true;
  }

  /**
   * Draws `draws` in the order given into `pass`, a pass into a target of `format` and `css`
   * CSS px: a face from its texture (a mipmapped target) at its opacity, a back as the plate at
   * its strength. A draw whose pipeline is not built is left out. Among a frame's effect layer
   * (`layer`), each draw keeps only its fragments on `layer.side` of the layer's matter, and a
   * face with a mask reads the effect's cells; a masked face throws outside a layer, and a draw
   * among one throws without its pipeline, which the effect builds before it draws.
   */
  draw(
    pass: GPURenderPassEncoder,
    format: GPUTextureFormat,
    draws: readonly CardDraw[],
    css: CssSize,
    layer: CardLayer | null = null,
  ): void {
    for (const draw of draws) {
      if (layer !== null) {
        this.#drawAmongLayer(pass, format, draw, css, layer);
      } else if (draw.kind === 'back') {
        this.#drawBack(pass, format, draw, css);
      } else if (draw.mask === undefined) {
        this.#drawFace(pass, format, draw, css);
      } else {
        throw new Error('A masked card face belongs to an effect layer: draw it among one');
      }
    }
  }

  #drawFace(
    pass: GPURenderPassEncoder,
    format: GPUTextureFormat,
    draw: FaceDraw,
    css: CssSize,
  ): void {
    const pipeline = this.#pipelines.get(cardFaceKey(format));
    if (pipeline === null) {
      return;
    }
    const block = this.#faceBlock;
    writeQuad(block, draw, css, draw.opacity);
    this.#bind(pass, pipeline, this.#groups.face, block);
    pass.setBindGroup(1, this.#textureGroupOf(CARD_FACE_PROGRAM, 1, draw.face));
    pass.draw(QUAD_VERTICES);
  }

  #drawBack(
    pass: GPURenderPassEncoder,
    format: GPUTextureFormat,
    draw: BackDraw,
    css: CssSize,
  ): void {
    const pipeline = this.#pipelines.get(cardBackKey(format));
    if (pipeline === null) {
      return;
    }
    // The plate and the rim are in the block already.
    const block = this.#backBlock;
    writeQuad(block, draw, css, draw.strength);
    this.#bind(pass, pipeline, this.#groups.back, block);
    pass.draw(QUAD_VERTICES);
  }

  /**
   * Draws `draw` among the frame's effect layer: its fragments on `layer.side` of the layer's
   * matter, a masked face through the effect's cells as well. Throws while the pipeline is not
   * built.
   */
  #drawAmongLayer(
    pass: GPURenderPassEncoder,
    format: GPUTextureFormat,
    draw: CardDraw,
    css: CssSize,
    layer: CardLayer,
  ): void {
    const { effect, side } = layer;
    let key: PipelineKey;
    let block: Float32Array;
    if (draw.kind === 'back') {
      key = cardSplitBackKey(format);
      block = this.#layerBackBlock;
      writeQuad(block, draw, css, draw.strength);
      block[CARD_AT.maskSide] = NO_MASK;
      block[CARD_AT.progress] = 0;
    } else {
      key = draw.mask === undefined ? cardSplitFaceKey(format) : cardMaskedFaceKey(format);
      block = this.#layerFaceBlock;
      writeQuad(block, draw, css, draw.opacity);
      block[CARD_AT.maskSide] = draw.mask === undefined ? NO_MASK : MASK_SIDES[draw.mask];
      block[CARD_AT.progress] = draw.mask === undefined ? 0 : effect.progress;
    }
    const pipeline = this.#pipelines.get(key);
    if (pipeline === null) {
      throw new Error(`The ${key.program.label} has no pipeline for ${format}`);
    }
    block[CARD_AT.layerSide] = LAYER_SIDES[side];
    block.set(effect.layerDepth, CARD_AT.layerDepth);
    const { program } = key;
    this.#bind(pass, pipeline, this.#layerFrameGroupOf(program, effect.depth), block);
    if (draw.kind === 'face') {
      // The face program's group: group-equivalent with this program's, and made already for
      // a card drawn outside a layer.
      pass.setBindGroup(1, this.#textureGroupOf(CARD_FACE_PROGRAM, 1, draw.face));
      if (draw.mask !== undefined) {
        pass.setBindGroup(
          CELL_MAP_GROUP,
          this.#textureGroupOf(program, CELL_MAP_GROUP, effect.cells, CELL_MAP_LABEL),
        );
      }
    }
    pass.draw(QUAD_VERTICES);
  }

  /**
   * Makes the bind group each of `faces` (a card target: a live card's, a thumbnail's) is read
   * through as a face, so no frame that draws it makes one: the face program's, which every
   * face program binds.
   */
  prepareFaces(faces: readonly GPUTexture[]): void {
    for (const face of faces) {
      this.#textureGroupOf(CARD_FACE_PROGRAM, 1, face);
    }
  }

  /**
   * Makes the bind groups the cards drawn among the layer of `effect` read, so the frames of a
   * move make none: the frame group of each kind with the layer's depth, and the group of the
   * cell map.
   */
  prepareLayer(effect: CardEffect): void {
    for (const program of LAYER_PROGRAMS) {
      this.#layerFrameGroupOf(program, effect.depth);
    }
    this.#textureGroupOf(CARD_MASKED_FACE_PROGRAM, CELL_MAP_GROUP, effect.cells, CELL_MAP_LABEL);
  }

  /** The frame groups of the draws outside an effect layer, of the ring's buffer as it is now. */
  #frameGroups(): FrameGroups {
    const device = this.#device;
    const pipelines = this.#pipelines;
    const block = { buffer: this.#uniforms.buffer, size: CARD_UNIFORM_BYTES };
    return {
      face: device.createBindGroup({
        label: 'card face frame',
        layout: pipelines.bindGroupLayout(CARD_FACE_PROGRAM, 0),
        entries: [
          { binding: 0, resource: block },
          { binding: 1, resource: this.#sampler },
        ],
      }),
      back: device.createBindGroup({
        label: 'card back frame',
        layout: pipelines.bindGroupLayout(CARD_BACK_PROGRAM, 0),
        entries: [{ binding: 0, resource: block }],
      }),
      bleed: device.createBindGroup({
        label: 'card bleed frame',
        layout: pipelines.bindGroupLayout(CARD_BLEED_PROGRAM, 0),
        entries: [
          { binding: 0, resource: { buffer: this.#uniforms.buffer, size: BLEED_UNIFORM_BYTES } },
        ],
      }),
    };
  }

  /**
   * After the ring grew: makes the frame groups again, and forgets the frame groups of the
   * cards among an effect layer, which bound the old buffer. The next prepareLayer makes them
   * again (the effect host calls it for a move that runs as the ring grows).
   */
  #regroup(): void {
    this.#groups = this.#frameGroups();
    for (const program of LAYER_PROGRAMS) {
      this.#textureGroups.delete(this.#pipelines.bindGroupLayout(program, 0));
    }
  }

  /** Pushes `block` and binds `pipeline` and `group` at the block's dynamic offset. */
  #bind(
    pass: GPURenderPassEncoder,
    pipeline: GPURenderPipeline,
    group: GPUBindGroup,
    block: Float32Array,
  ): void {
    this.#offsets[0] = this.#uniforms.push(block);
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, group, this.#offsets, 0, this.#offsets.length);
  }

  /**
   * The frame group of `program`, a card drawn among an effect layer whose depth is `depth`:
   * the Card block on the ring, the card sampler for a face, and the depth.
   */
  #layerFrameGroupOf(program: StageProgram, depth: GPUTexture): GPUBindGroup {
    const layout = this.#pipelines.bindGroupLayout(program, 0);
    const kept = this.#keptGroup(layout, depth);
    if (kept !== undefined) {
      return kept;
    }
    const block: GPUBindGroupEntry = {
      binding: 0,
      resource: { buffer: this.#uniforms.buffer, size: CARD_UNIFORM_BYTES },
    };
    const depthEntry: GPUBindGroupEntry = { binding: 2, resource: depth.createView() };
    const entries =
      program === CARD_SPLIT_BACK_PROGRAM
        ? [block, depthEntry]
        : [block, { binding: 1, resource: this.#sampler }, depthEntry];
    return this.#keep(
      layout,
      depth,
      this.#device.createBindGroup({ label: `${program.label} frame`, layout, entries }),
    );
  }

  /**
   * The bind group `index` of `program` that reads `texture` alone, labeled `label`, else after
   * the program. The label is built only as the group is made, so a draw that finds its group
   * allocates nothing.
   */
  #textureGroupOf(
    program: StageProgram,
    index: number,
    texture: GPUTexture,
    label?: string,
  ): GPUBindGroup {
    const layout = this.#pipelines.bindGroupLayout(program, index);
    const kept = this.#keptGroup(layout, texture);
    if (kept !== undefined) {
      return kept;
    }
    return this.#keep(
      layout,
      texture,
      this.#device.createBindGroup({
        label: label ?? `${program.label} texture`,
        layout,
        entries: [{ binding: 0, resource: texture.createView() }],
      }),
    );
  }

  /** The bind group made under `layout` for `texture` already, or undefined. */
  #keptGroup(layout: GPUBindGroupLayout, texture: GPUTexture): GPUBindGroup | undefined {
    return this.#textureGroups.get(layout)?.get(texture);
  }

  /** Keeps `group`, made under `layout` for `texture`, as long as the texture lives. */
  #keep(layout: GPUBindGroupLayout, texture: GPUTexture, group: GPUBindGroup): GPUBindGroup {
    let groups = this.#textureGroups.get(layout);
    if (groups === undefined) {
      groups = new WeakMap();
      this.#textureGroups.set(layout, groups);
    }
    groups.set(texture, group);
    return group;
  }
}

/**
 * Writes the members of a draw over `draw`'s quad through its view, at `opacity`: the quad, the
 * card's size, the bleed past each side and the edge glow. Element by element, so a draw
 * allocates nothing.
 */
function writeQuad(block: Float32Array, draw: CardDraw, css: CssSize, opacity: number): void {
  const { box, glow } = draw;
  block.set(draw.view.transform, CARD_AT.transform);
  block[CARD_AT.quad] = box.x;
  block[CARD_AT.quad + 1] = box.y;
  block[CARD_AT.quad + 2] = box.width;
  block[CARD_AT.quad + 3] = box.height;
  block[CARD_AT.canvas] = css.width;
  block[CARD_AT.canvas + 1] = css.height;
  block[CARD_AT.cardSize] = css.width;
  block[CARD_AT.cardSize + 1] = css.height;
  // The box reaches as far past the stage rectangle on each side.
  block[CARD_AT.bleed] = -box.x * css.width;
  block[CARD_AT.bleed + 1] = -box.y * css.height;
  block[CARD_AT.opacity] = opacity;
  block[CARD_AT.glow] = glow.strength;
  const { a, b } = glow.gradient;
  block[CARD_AT.glowA] = a[0];
  block[CARD_AT.glowA + 1] = a[1];
  block[CARD_AT.glowA + 2] = a[2];
  block[CARD_AT.glowB] = b[0];
  block[CARD_AT.glowB + 1] = b[1];
  block[CARD_AT.glowB + 2] = b[2];
}
