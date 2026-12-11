/**
 * HeroPass: the hero effects (`hero-effects.ts`) on WebGPU. The keynote slab
 * (`shaders/hero-slab.wgsl`) blends 'over' its target. The monolith glyph's distance field
 * (`shaders/glyph-field.wgsl`, two passes) is built once per upload of the glyph and makes the
 * neon tube (`shaders/hero-glyph.wgsl`), which adds light. Both read the hero element's
 * snapshot from the backend's store. Each draw writes its uniform block in place, pushes it to
 * the frame's ring (`uniforms.ts`), and draws nothing while its pipeline is not built.
 *
 * A glyph whose field is missing or stale builds it in a command buffer of its own, submitted
 * at once, so the frame's render pass that draws the tube stays open: the queue runs that
 * submit before the frame's, which reads the field.
 */
import type { ElementSnapshot, ElementTextureStore } from '../backend.ts';
import {
  GLYPH_CORE_RADIUS_U,
  GLYPH_FIELDS_KEPT,
  GLYPH_FIELD_TEXELS_PER_U,
  GLYPH_NEAR_SIGMA_U,
  GLYPH_TUBE_RADIUS_U,
  GLYPH_WIDE_SIGMA_U,
  type GlyphFrame,
  type GlyphScale,
  SLAB_GLOW_U,
  SLAB_QUAD_MARGIN_GLOWS,
  SLAB_RADIUS_U,
  SLAB_RIM_WIDTH_U,
  type SlabFrame,
  glyphScale,
  slabTransform,
} from '../hero-effects.ts';
import { FULLSCREEN_VERTICES, QUAD_VERTICES, TRANSPARENT, linearClampSampler } from './common.ts';
import {
  type PipelineCache,
  type PipelineKey,
  type StageProgram,
  keyPerFormat,
} from './pipelines.ts';
import FULLSCREEN from './shaders/fullscreen.wgsl?raw';
import FIELD from './shaders/glyph-field.wgsl?raw';
import GLYPH from './shaders/hero-glyph.wgsl?raw';
import SLAB from './shaders/hero-slab.wgsl?raw';
import QUAD from './shaders/quad.wgsl?raw';
import { LDR_FORMAT } from './textures.ts';
import type { UniformRing } from './uniforms.ts';

const MS_PER_SECOND = 1000;
const FLOAT_BYTES = Float32Array.BYTES_PER_ELEMENT;

/** Bytes of the Slab uniform block of hero-slab.wgsl, padded to its 16-byte alignment. */
export const SLAB_UNIFORM_BYTES = 176;
/** Offsets of the Slab block's members, in floats. */
const SLAB_AT = {
  transform: 0,
  quad: 16,
  canvas: 20,
  uvMax: 22,
  box: 24,
  colorA: 28,
  radius: 31,
  colorB: 32,
  rimWidth: 35,
  light: 36,
  glow: 38,
  reach: 39,
  time: 40,
} as const;

/** Bytes of the Glyph uniform block of hero-glyph.wgsl, padded to its 16-byte alignment. */
export const GLYPH_UNIFORM_BYTES = 144;
/** Offsets of the Glyph block's members, in floats. */
const GLYPH_AT = {
  transform: 0,
  /** The translation column of the transform: the glyph's box sits at (x, y). */
  translation: 12,
  canvas: 16,
  glyphSize: 18,
  fieldBox: 20,
  colorA: 24,
  sigmaNear: 27,
  colorB: 28,
  tubeRadius: 31,
  coreRadius: 32,
  level: 33,
} as const;
/** The glyph's transform: the identity, translated per draw to the glyph's box. */
const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] as const;

/** Bytes of the Field uniform block of glyph-field.wgsl, padded to its 16-byte alignment. */
export const FIELD_UNIFORM_BYTES = 64;
/** Offsets of the Field block's members, in floats (`blurPass` is a u32). */
const FIELD_AT = {
  fieldBox: 0,
  fieldSize: 4,
  glyphSize: 6,
  uvMax: 8,
  lod: 10,
  sigmaNear: 11,
  sigmaWide: 12,
  blurPass: 13,
} as const;
/** The two passes of a field: across the glyph, then down the first pass. */
const HORIZONTAL_PASS = 0;
const VERTICAL_PASS = 1;

/**
 * The bind groups of a pass on the stage quad or the fullscreen triangle: its uniform block at
 * a dynamic offset and a sampler, then the texture it reads.
 */
function textureGroups(
  bytes: number,
  visibility: () => GPUShaderStageFlags,
): readonly (readonly GPUBindGroupLayoutEntry[])[] {
  return [
    [
      {
        binding: 0,
        visibility: visibility(),
        buffer: { type: 'uniform', hasDynamicOffset: true, minBindingSize: bytes },
      },
      { binding: 1, visibility: GPUShaderStage.FRAGMENT, sampler: { type: 'filtering' } },
    ],
    [{ binding: 0, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } }],
  ];
}

const vertexAndFragment = (): GPUShaderStageFlags =>
  GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT;
const fragmentOnly = (): GPUShaderStageFlags => GPUShaderStage.FRAGMENT;

const SLAB_PROGRAM: StageProgram = {
  label: 'hero slab',
  code: [QUAD, SLAB].join('\n'),
  vertexEntry: 'vs',
  fragmentEntry: 'fs',
  topology: 'triangle-strip',
  groups: () => textureGroups(SLAB_UNIFORM_BYTES, vertexAndFragment),
};

const GLYPH_PROGRAM: StageProgram = {
  label: 'hero glyph',
  code: [QUAD, GLYPH].join('\n'),
  vertexEntry: 'vs',
  fragmentEntry: 'fs',
  topology: 'triangle-strip',
  groups: () => textureGroups(GLYPH_UNIFORM_BYTES, vertexAndFragment),
};

const FIELD_PROGRAM: StageProgram = {
  label: 'glyph field',
  code: [FULLSCREEN, FIELD].join('\n'),
  vertexEntry: 'fullscreen',
  fragmentEntry: 'blur',
  topology: 'triangle-list',
  groups: () => textureGroups(FIELD_UNIFORM_BYTES, fragmentOnly),
};

/** The pipeline that draws the slab 'over' a target of `format`: one key per format. */
export const slabKey: (format: GPUTextureFormat) => PipelineKey = keyPerFormat((format) => ({
  program: SLAB_PROGRAM,
  blend: 'over',
  format,
  depth: null,
}));

/**
 * The pipeline that adds the glyph's light to a target of `format`; its alpha is 0. One key per
 * format.
 */
export const glyphKey: (format: GPUTextureFormat) => PipelineKey = keyPerFormat((format) => ({
  program: GLYPH_PROGRAM,
  blend: 'additive',
  format,
  depth: null,
}));

/** The pipeline of both field passes: each writes a whole field texture, unblended. */
export const GLYPH_FIELD_KEY: PipelineKey = {
  program: FIELD_PROGRAM,
  blend: 'replace',
  format: LDR_FORMAT,
  depth: null,
};

/** The bind groups of the ring's block and a sampler, one for each program of the pass. */
interface FrameGroups {
  readonly slab: GPUBindGroup;
  readonly glyph: GPUBindGroup;
  readonly field: GPUBindGroup;
}

/** The samplers of FrameGroups, made once and kept as the ring grows. */
type FrameSamplers = Readonly<Record<keyof FrameGroups, GPUSampler>>;

/** A glyph's distance field and what it was built from. */
interface Field {
  /** The horizontal pass, then the finished field. */
  readonly blur: GPUTexture;
  readonly field: GPUTexture;
  /** The vertical pass's group reading `blur`, and the tube's group reading `field`. */
  readonly blurGroup: GPUBindGroup;
  readonly fieldGroup: GPUBindGroup;
  scale: GlyphScale;
  /** The glyph's box size and frame unit the field was built for. */
  width: number;
  height: number;
  unitPx: number;
  /** The upload of the snapshot the field was built from. */
  version: number;
}

export class HeroPass {
  readonly #device: GPUDevice;
  readonly #pipelines: PipelineCache;
  readonly #uniforms: UniformRing;
  readonly #store: ElementTextureStore;
  readonly #retire: (texture: GPUTexture) => void;
  readonly #samplers: FrameSamplers;
  /** Made again as the ring grows. */
  #groups: FrameGroups;
  /**
   * A snapshot's group for the slab, made as the snapshot is prepared (on its first draw
   * otherwise) and kept as long as it lives.
   */
  readonly #snapshotGroups = new WeakMap<GPUTexture, GPUBindGroup>();
  /** The blocks of the draw being recorded; `writeBuffer` copies each at once. */
  readonly #slabBlock = new Float32Array(SLAB_UNIFORM_BYTES / FLOAT_BYTES);
  readonly #glyphBlock = new Float32Array(GLYPH_UNIFORM_BYTES / FLOAT_BYTES);
  readonly #fieldBlock = new Float32Array(FIELD_UNIFORM_BYTES / FLOAT_BYTES);
  /** The field block's `blurPass`, a u32. */
  readonly #fieldPass = new Uint32Array(this.#fieldBlock.buffer);
  readonly #offsets = new Uint32Array(1);
  /** Fields by glyph, the one drawn longest ago first. */
  readonly #fields = new Map<Element, Field>();

  /**
   * Draws the hero effects from the snapshots in `store`. A field texture it replaces or frees
   * goes to `retire`, which destroys it once no frame being recorded uses it.
   */
  constructor(
    device: GPUDevice,
    pipelines: PipelineCache,
    uniforms: UniformRing,
    store: ElementTextureStore,
    retire: (texture: GPUTexture) => void,
  ) {
    this.#device = device;
    this.#pipelines = pipelines;
    this.#uniforms = uniforms;
    this.#store = store;
    this.#retire = retire;
    this.#samplers = {
      slab: linearClampSampler(device, 'prismdeck hero slab'),
      glyph: linearClampSampler(device, 'prismdeck hero glyph'),
      // The glyph's snapshot is read at the mip level of the field's texels, blending levels.
      field: linearClampSampler(device, 'prismdeck glyph field', 'linear'),
    };
    this.#groups = this.#frameGroups();
    uniforms.onGrow(() => {
      this.#groups = this.#frameGroups();
    });
    this.#glyphBlock.set(IDENTITY, GLYPH_AT.transform);
  }

  /**
   * Draws the slab into `pass`, a pass into a target of `format`. Returns whether it drew:
   * nothing while the slab has no snapshot or the pipeline is not built.
   */
  slab(pass: GPURenderPassEncoder, format: GPUTextureFormat, frame: SlabFrame): boolean {
    const snapshot = this.#store.snapshot(frame.element);
    const pipeline = this.#pipelines.get(slabKey(format));
    if (snapshot === null || pipeline === null) {
      return false;
    }
    const block = this.#slabBlock;
    const { box, unitPx } = frame;
    const glow = SLAB_GLOW_U * unitPx;
    const margin = SLAB_QUAD_MARGIN_GLOWS * glow;
    slabTransform(box, unitPx, frame.pose, block, SLAB_AT.transform);
    block[SLAB_AT.quad] = -margin;
    block[SLAB_AT.quad + 1] = -margin;
    block[SLAB_AT.quad + 2] = box.width + 2 * margin;
    block[SLAB_AT.quad + 3] = box.height + 2 * margin;
    block[SLAB_AT.canvas] = frame.canvas.width;
    block[SLAB_AT.canvas + 1] = frame.canvas.height;
    block[SLAB_AT.uvMax] = snapshot.extent.u;
    block[SLAB_AT.uvMax + 1] = snapshot.extent.v;
    block[SLAB_AT.box] = 0;
    block[SLAB_AT.box + 1] = 0;
    block[SLAB_AT.box + 2] = box.width;
    block[SLAB_AT.box + 3] = box.height;
    block.set(frame.colors.a, SLAB_AT.colorA);
    block[SLAB_AT.radius] = SLAB_RADIUS_U * unitPx;
    block.set(frame.colors.b, SLAB_AT.colorB);
    block[SLAB_AT.rimWidth] = SLAB_RIM_WIDTH_U * unitPx;
    block[SLAB_AT.light] = frame.light.x;
    block[SLAB_AT.light + 1] = frame.light.y;
    block[SLAB_AT.glow] = glow;
    block[SLAB_AT.reach] = margin;
    block[SLAB_AT.time] = frame.timeMs / MS_PER_SECOND;
    this.#offsets[0] = this.#uniforms.push(block);
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, this.#groups.slab, this.#offsets, 0, 1);
    pass.setBindGroup(1, this.#snapshotGroupOf(snapshot.texture));
    pass.draw(QUAD_VERTICES);
    return true;
  }

  /**
   * Draws the glyph's neon tube into `pass`, a pass into a target of `format`, adding light.
   * Builds the glyph's field first when the glyph was uploaded again, changed size, or has
   * none; the fields of the GLYPH_FIELDS_KEPT glyphs drawn last are kept. Returns whether it
   * drew: nothing without a snapshot, without a box, or while a pipeline is not built.
   */
  glyph(pass: GPURenderPassEncoder, format: GPUTextureFormat, frame: GlyphFrame): boolean {
    const { element, box, unitPx } = frame;
    const snapshot = this.#store.snapshot(element);
    const pipeline = this.#pipelines.get(glyphKey(format));
    if (snapshot === null || pipeline === null || box.width <= 0 || box.height <= 0) {
      return false;
    }
    const field = this.#fieldOf(element, snapshot, box.width, box.height, unitPx);
    if (field === null) {
      return false;
    }
    const block = this.#glyphBlock;
    const { fieldBox } = field.scale;
    block[GLYPH_AT.translation] = box.x;
    block[GLYPH_AT.translation + 1] = box.y;
    block[GLYPH_AT.canvas] = frame.canvas.width;
    block[GLYPH_AT.canvas + 1] = frame.canvas.height;
    block[GLYPH_AT.glyphSize] = box.width;
    block[GLYPH_AT.glyphSize + 1] = box.height;
    block[GLYPH_AT.fieldBox] = fieldBox.x;
    block[GLYPH_AT.fieldBox + 1] = fieldBox.y;
    block[GLYPH_AT.fieldBox + 2] = fieldBox.width;
    block[GLYPH_AT.fieldBox + 3] = fieldBox.height;
    block.set(frame.colors.a, GLYPH_AT.colorA);
    block[GLYPH_AT.sigmaNear] = GLYPH_NEAR_SIGMA_U * unitPx;
    block.set(frame.colors.b, GLYPH_AT.colorB);
    block[GLYPH_AT.tubeRadius] = GLYPH_TUBE_RADIUS_U * unitPx;
    block[GLYPH_AT.coreRadius] = GLYPH_CORE_RADIUS_U * unitPx;
    block[GLYPH_AT.level] = frame.level;
    this.#offsets[0] = this.#uniforms.push(block);
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, this.#groups.glyph, this.#offsets, 0, 1);
    pass.setBindGroup(1, field.fieldGroup);
    pass.draw(QUAD_VERTICES);
    return true;
  }

  /**
   * Makes the bind group the slab reads the snapshot `texture` through, so no frame that draws
   * the slab from it makes one. The backend prepares every snapshot as it is copied, whichever
   * element it shows.
   */
  prepare(texture: GPUTexture): void {
    this.#snapshotGroupOf(texture);
  }

  /** The bind groups of the ring's buffer as it is now. */
  #frameGroups(): FrameGroups {
    const samplers = this.#samplers;
    return {
      slab: this.#frameGroup(
        SLAB_PROGRAM,
        SLAB_UNIFORM_BYTES,
        'prismdeck hero slab',
        samplers.slab,
      ),
      glyph: this.#frameGroup(
        GLYPH_PROGRAM,
        GLYPH_UNIFORM_BYTES,
        'prismdeck hero glyph',
        samplers.glyph,
      ),
      field: this.#frameGroup(
        FIELD_PROGRAM,
        FIELD_UNIFORM_BYTES,
        'prismdeck glyph field',
        samplers.field,
      ),
    };
  }

  /** The bind group of `program`'s uniform block of `bytes` in the ring, and `sampler`. */
  #frameGroup(
    program: StageProgram,
    bytes: number,
    label: string,
    sampler: GPUSampler,
  ): GPUBindGroup {
    return this.#device.createBindGroup({
      label,
      layout: this.#pipelines.bindGroupLayout(program, 0),
      entries: [
        { binding: 0, resource: { buffer: this.#uniforms.buffer, size: bytes } },
        { binding: 1, resource: sampler },
      ],
    });
  }

  /** The bind group of `program` that reads `texture`. */
  #textureGroup(program: StageProgram, texture: GPUTexture): GPUBindGroup {
    return this.#device.createBindGroup({
      label: `prismdeck ${program.label} texture`,
      layout: this.#pipelines.bindGroupLayout(program, 1),
      entries: [{ binding: 0, resource: texture.createView() }],
    });
  }

  #snapshotGroupOf(texture: GPUTexture): GPUBindGroup {
    let group = this.#snapshotGroups.get(texture);
    if (group === undefined) {
      group = this.#textureGroup(SLAB_PROGRAM, texture);
      this.#snapshotGroups.set(texture, group);
    }
    return group;
  }

  /**
   * The field of the glyph `element`, built now when it is missing or stale; null while the
   * field pipeline is not built.
   */
  #fieldOf(
    element: Element,
    snapshot: ElementSnapshot,
    width: number,
    height: number,
    unitPx: number,
  ): Field | null {
    const current = this.#fields.get(element);
    // The glyph drawn last goes to the end, so the first one is the one drawn longest ago.
    this.#fields.delete(element);
    if (
      current !== undefined &&
      current.version === snapshot.version &&
      current.width === width &&
      current.height === height &&
      current.unitPx === unitPx
    ) {
      this.#fields.set(element, current);
      return current;
    }
    const pipeline = this.#pipelines.get(GLYPH_FIELD_KEY);
    if (pipeline === null) {
      if (current !== undefined) {
        this.#fields.set(element, current);
      }
      return null;
    }
    const scale = glyphScale(width, height, unitPx);
    let field = current;
    if (
      field === undefined ||
      field.blur.width !== scale.fieldWidth ||
      field.blur.height !== scale.fieldHeight
    ) {
      if (field !== undefined) {
        this.#free(field);
      }
      for (const [stale, kept] of this.#fields) {
        if (this.#fields.size < GLYPH_FIELDS_KEPT) {
          break;
        }
        this.#free(kept);
        this.#fields.delete(stale);
      }
      field = this.#allocate(scale);
    }
    Object.assign(field, { scale, width, height, unitPx, version: snapshot.version });
    this.#build(pipeline, snapshot, field);
    this.#fields.set(element, field);
    return field;
  }

  /** Field textures for `scale` and the groups that read them, not built yet. */
  #allocate(scale: GlyphScale): Field {
    const texture = (name: string): GPUTexture =>
      this.#device.createTexture({
        label: `prismdeck glyph ${name} ${scale.fieldWidth}×${scale.fieldHeight}`,
        size: [scale.fieldWidth, scale.fieldHeight],
        format: LDR_FORMAT,
        usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
      });
    const blur = texture('blur');
    const field = texture('field');
    return {
      blur,
      field,
      blurGroup: this.#textureGroup(FIELD_PROGRAM, blur),
      fieldGroup: this.#textureGroup(GLYPH_PROGRAM, field),
      scale,
      width: 0,
      height: 0,
      unitPx: 0,
      version: 0,
    };
  }

  #free(field: Field): void {
    this.#retire(field.blur);
    this.#retire(field.field);
  }

  /** Records both passes of `field` from `snapshot` and submits them at once. */
  #build(pipeline: GPURenderPipeline, snapshot: ElementSnapshot, field: Field): void {
    const { scale } = field;
    const block = this.#fieldBlock;
    const { fieldBox } = scale;
    const fieldTexelsPerPx = scale.fieldWidth / fieldBox.width;
    const snapshotTexelsPerPx = snapshot.extent.width / field.width;
    block[FIELD_AT.fieldBox] = fieldBox.x;
    block[FIELD_AT.fieldBox + 1] = fieldBox.y;
    block[FIELD_AT.fieldBox + 2] = fieldBox.width;
    block[FIELD_AT.fieldBox + 3] = fieldBox.height;
    block[FIELD_AT.fieldSize] = scale.fieldWidth;
    block[FIELD_AT.fieldSize + 1] = scale.fieldHeight;
    block[FIELD_AT.glyphSize] = field.width;
    block[FIELD_AT.glyphSize + 1] = field.height;
    block[FIELD_AT.uvMax] = snapshot.extent.u;
    block[FIELD_AT.uvMax + 1] = snapshot.extent.v;
    block[FIELD_AT.lod] = Math.max(0, Math.log2(snapshotTexelsPerPx / fieldTexelsPerPx));
    block[FIELD_AT.sigmaNear] = GLYPH_NEAR_SIGMA_U * GLYPH_FIELD_TEXELS_PER_U;
    block[FIELD_AT.sigmaWide] = GLYPH_WIDE_SIGMA_U * GLYPH_FIELD_TEXELS_PER_U;
    const encoder = this.#device.createCommandEncoder({ label: 'prismdeck glyph field' });
    // The snapshot's texture changes with its uploads: its group is made for this build.
    const snapshotGroup = this.#textureGroup(FIELD_PROGRAM, snapshot.texture);
    this.#fieldPass[FIELD_AT.blurPass] = HORIZONTAL_PASS;
    this.#blurPass(encoder, pipeline, field.blur, snapshotGroup);
    this.#fieldPass[FIELD_AT.blurPass] = VERTICAL_PASS;
    this.#blurPass(encoder, pipeline, field.field, field.blurGroup);
    this.#device.queue.submit([encoder.finish()]);
  }

  /** One pass of a field into `into`, reading what `source` binds. */
  #blurPass(
    encoder: GPUCommandEncoder,
    pipeline: GPURenderPipeline,
    into: GPUTexture,
    source: GPUBindGroup,
  ): void {
    this.#offsets[0] = this.#uniforms.push(this.#fieldBlock);
    const pass = encoder.beginRenderPass({
      label: 'prismdeck glyph field',
      colorAttachments: [
        { view: into.createView(), loadOp: 'clear', clearValue: TRANSPARENT, storeOp: 'store' },
      ],
    });
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, this.#groups.field, this.#offsets, 0, 1);
    pass.setBindGroup(1, source);
    pass.draw(FULLSCREEN_VERTICES);
    pass.end();
  }
}
