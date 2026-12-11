/**
 * The effect layer: the particles of a page move draw into a layer of their own, an
 * rgba16float color whose light may add up past 1, with a depth that holds, per texel, the
 * depth of the nearest particle that shows there (`matter-gpu.ts` layerDepthOf), the far plane
 * where there is none. The stage composites the layer once, onto the canvas, among the cards
 * by that depth, pixel by pixel (`PassRecorder.effect`): the cards' fragments behind the
 * particles, the layer, then the cards' other fragments
 * (`stage/webgpu/shaders/card-layer.wgsl`), its color compressed toward a cap by the tone
 * weight (`schedule.ts` toneWeight, `shaders/layer-composite.wgsl`).
 *
 * The layer's size is the stage rectangle of the card targets (effectLayerSize): the density
 * the effect reads the pages at, which `transitionFrameSize` caps at TRANSITION_MAX_PIXEL_RATIO
 * texels per CSS px. On a 1920×1080 stage at a device pixel ratio of 2 that is 2880×1620:
 * 37.3 MB of color (8 bytes a texel) and 18.7 MB of depth (4 bytes a texel), 56 MB in all
 * (effectLayerBytes), kept from the first move until the device goes or the size changes. The
 * textures are first used as a move is prepared (EffectLayer.prime), not in its first frame.
 */
import type { TexelSize } from '../../stage/texels.ts';
import type { CardFrame } from '../../stage/space/card-pass.ts';
import { FULLSCREEN_VERTICES, TRANSPARENT, linearClampSampler } from '../../stage/webgpu/common.ts';
import {
  type PipelineCache,
  type PipelineKey,
  type StageProgram,
  keyPerFormat,
} from '../../stage/webgpu/pipelines.ts';
import FULLSCREEN from '../../stage/webgpu/shaders/fullscreen.wgsl?raw';
import type { UniformRing } from '../../stage/webgpu/uniforms.ts';
import { LAYER_FAR_DEPTH } from './matter-gpu.ts';
import LAYER_COMPOSITE from './shaders/layer-composite.wgsl?raw';

/** The color of the layer: half floats, so light that adds up past 1 is kept. */
export const LAYER_COLOR_FORMAT: GPUTextureFormat = 'rgba16float';
/**
 * The depth of the layer, which the particles test 'less' and write where their light shows,
 * and the cards drawn among the layer read.
 */
export const LAYER_DEPTH_FORMAT: GPUTextureFormat = 'depth24plus';
/** Bytes of a texel of the color and of the depth. */
const COLOR_TEXEL_BYTES = 8;
const DEPTH_TEXEL_BYTES = 4;

/**
 * The channel value from which the layer's color is compressed, and the value the compression
 * approaches (`shaders/layer-composite.wgsl`).
 */
export const TONE_KNEE = 0.8;
export const TONE_CAP = 1;

/** Bytes of the LayerComposite uniform block, padded to its 16-byte alignment. */
const LAYER_COMPOSITE_UNIFORM_BYTES = 32;
/** Offsets of the block's members, in floats. */
const COMPOSITE_AT = { size: 0, tone: 2, knee: 3, cap: 4 } as const;

/** The layer's size for card targets laid out as `frame`: their stage rectangle. */
export function effectLayerSize(frame: CardFrame): TexelSize {
  return {
    width: frame.target.width - 2 * frame.bleedTexels,
    height: frame.target.height - 2 * frame.bleedTexels,
  };
}

/** The bytes the layer's color and depth take at `size`. */
export function effectLayerBytes(size: TexelSize): number {
  return size.width * size.height * (COLOR_TEXEL_BYTES + DEPTH_TEXEL_BYTES);
}

const LAYER_COMPOSITE_PROGRAM: StageProgram = {
  label: 'effect layer composite',
  code: [FULLSCREEN, LAYER_COMPOSITE].join('\n'),
  vertexEntry: 'fullscreen',
  fragmentEntry: 'compositeLayer',
  topology: 'triangle-list',
  groups: () => [
    [
      {
        binding: 0,
        visibility: GPUShaderStage.FRAGMENT,
        buffer: {
          type: 'uniform',
          hasDynamicOffset: true,
          minBindingSize: LAYER_COMPOSITE_UNIFORM_BYTES,
        },
      },
      { binding: 1, visibility: GPUShaderStage.FRAGMENT, sampler: { type: 'filtering' } },
    ],
    [{ binding: 0, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } }],
  ],
};

/**
 * The pipeline that composites the layer 'over' a target of `format`: the canvas. One key per
 * format.
 */
export const layerCompositeKey: (format: GPUTextureFormat) => PipelineKey = keyPerFormat(
  (format) => ({ program: LAYER_COMPOSITE_PROGRAM, blend: 'over', format, depth: null }),
);

/**
 * The usage of the layer's color and of its depth: rendered into, then read, the color by the
 * composite and the depth by the cards drawn among the layer.
 */
function layerUsage(): GPUTextureUsageFlags {
  return GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING;
}

/** The textures of the layer at one size. */
interface LayerTextures {
  readonly size: TexelSize;
  readonly color: GPUTexture;
  readonly depth: GPUTexture;
  readonly colorView: GPUTextureView;
  readonly depthView: GPUTextureView;
  /** The descriptor of the layer's pass (begin), made with the textures for every frame. */
  readonly pass: GPURenderPassDescriptor;
  /** Whether a pass used the color and the depth yet (begin, prime). */
  used: boolean;
}

/**
 * The descriptor of the layer's pass into `colorView` and `depthView`: the color cleared to
 * transparent and the depth to the far plane (LAYER_FAR_DEPTH), both kept for the frame's passes.
 */
function layerPass(colorView: GPUTextureView, depthView: GPUTextureView): GPURenderPassDescriptor {
  return {
    label: 'prismdeck effect layer',
    colorAttachments: [
      { view: colorView, loadOp: 'clear', clearValue: TRANSPARENT, storeOp: 'store' },
    ],
    // The depth sorts the particles within the frame, then the cards among them.
    depthStencilAttachment: {
      view: depthView,
      depthClearValue: LAYER_FAR_DEPTH,
      depthLoadOp: 'clear',
      depthStoreOp: 'store',
    },
  };
}

/** The layer's color and depth, made at a size and made anew when it changes. */
export class EffectLayer {
  readonly #device: GPUDevice;
  readonly #retire: (texture: GPUTexture) => void;
  readonly #report: (error: unknown) => void;
  #textures: LayerTextures | null = null;

  /**
   * `retire` destroys a texture once no frame being recorded uses it; `report` is told when the
   * device could not allocate the layer, which it learns after ensure() returned.
   */
  constructor(
    device: GPUDevice,
    retire: (texture: GPUTexture) => void,
    report: (error: unknown) => void,
  ) {
    this.#device = device;
    this.#retire = retire;
    this.#report = report;
  }

  /**
   * Makes the textures at `size`, unless they have it; the ones replaced go to retire. Their
   * memory runs out in an out-of-memory error scope of their own, so the failure that reaches
   * `report` names the layer.
   */
  ensure(size: TexelSize): void {
    const made = this.#textures;
    if (made !== null && made.size.width === size.width && made.size.height === size.height) {
      return;
    }
    this.release();
    const label = `prismdeck effect layer ${size.width}×${size.height}`;
    const device = this.#device;
    device.pushErrorScope('out-of-memory');
    let color: GPUTexture;
    let depth: GPUTexture;
    try {
      color = device.createTexture({
        label,
        size: [size.width, size.height],
        format: LAYER_COLOR_FORMAT,
        usage: layerUsage(),
      });
      depth = device.createTexture({
        label: `${label} depth`,
        size: [size.width, size.height],
        format: LAYER_DEPTH_FORMAT,
        usage: layerUsage(),
      });
    } finally {
      // Popped even when createTexture throws, or the scope would swallow later errors.
      device.popErrorScope().then(
        (error) => {
          if (error !== null) {
            this.#report(
              new Error(`The stage could not allocate the ${label}: ${error.message}`, {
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
    const colorView = color.createView();
    const depthView = depth.createView();
    this.#textures = {
      size,
      color,
      depth,
      colorView,
      depthView,
      pass: layerPass(colorView, depthView),
      used: false,
    };
  }

  /** The layer's color; throws before ensure(). */
  get color(): GPUTexture {
    return this.#made().color;
  }

  /** The layer's depth, as the frame's effect left it; throws before ensure(). */
  get depth(): GPUTexture {
    return this.#made().depth;
  }

  /**
   * Records the layer's render pass into `encoder`, its color cleared to transparent and its
   * depth to the far plane (LAYER_FAR_DEPTH), both kept for the frame's passes.
   */
  begin(encoder: GPUCommandEncoder): GPURenderPassEncoder {
    const made = this.#made();
    made.used = true;
    return encoder.beginRenderPass(made.pass);
  }

  /**
   * Records into `encoder` the first use of textures that no pass has used since they were
   * made, cleared as a frame clears them, so the first frame of a move is not their first use.
   * Throws before ensure().
   */
  prime(encoder: GPUCommandEncoder): void {
    if (!this.#made().used) {
      this.begin(encoder).end();
    }
  }

  /** Frees the textures; the next ensure() makes them anew. */
  release(): void {
    const made = this.#textures;
    this.#textures = null;
    if (made !== null) {
      this.#retire(made.color);
      this.#retire(made.depth);
    }
  }

  #made(): LayerTextures {
    const made = this.#textures;
    if (made === null) {
      throw new Error('The effect layer has no textures: ensure() makes them');
    }
    return made;
  }
}

/** Composites the effect layer over the whole of a pass into the canvas. */
export class LayerCompositePass {
  readonly #device: GPUDevice;
  readonly #pipelines: PipelineCache;
  readonly #uniforms: UniformRing;
  readonly #sampler: GPUSampler;
  /** The ring's block and the sampler; made again as the ring grows. */
  #frameGroup: GPUBindGroup;
  /** The layer texture's bind group, made as a move is prepared and kept while it lives. */
  readonly #textureGroups = new WeakMap<GPUTexture, GPUBindGroup>();
  readonly #block = new Float32Array(
    LAYER_COMPOSITE_UNIFORM_BYTES / Float32Array.BYTES_PER_ELEMENT,
  );
  /** The dynamic offset of the draw being recorded. */
  readonly #offsets = new Uint32Array(1);

  constructor(device: GPUDevice, pipelines: PipelineCache, uniforms: UniformRing) {
    this.#device = device;
    this.#pipelines = pipelines;
    this.#uniforms = uniforms;
    this.#block[COMPOSITE_AT.knee] = TONE_KNEE;
    this.#block[COMPOSITE_AT.cap] = TONE_CAP;
    this.#sampler = linearClampSampler(device, 'effect layer composite');
    this.#frameGroup = this.#makeFrameGroup();
    uniforms.onGrow(() => {
      this.#frameGroup = this.#makeFrameGroup();
    });
  }

  #makeFrameGroup(): GPUBindGroup {
    return this.#device.createBindGroup({
      label: 'effect layer composite frame',
      layout: this.#pipelines.bindGroupLayout(LAYER_COMPOSITE_PROGRAM, 0),
      entries: [
        {
          binding: 0,
          resource: { buffer: this.#uniforms.buffer, size: LAYER_COMPOSITE_UNIFORM_BYTES },
        },
        { binding: 1, resource: this.#sampler },
      ],
    });
  }

  /**
   * Composites `layer` over the whole of `pass`, a pass into a target of `format` and `size`
   * texels, its color compressed by `tone` (0..1). Draws nothing while the pipeline for
   * `format` is not built.
   */
  draw(
    pass: GPURenderPassEncoder,
    format: GPUTextureFormat,
    layer: GPUTexture,
    size: TexelSize,
    tone: number,
  ): void {
    const pipeline = this.#pipelines.get(layerCompositeKey(format));
    if (pipeline === null) {
      return;
    }
    const block = this.#block;
    block[COMPOSITE_AT.size] = size.width;
    block[COMPOSITE_AT.size + 1] = size.height;
    block[COMPOSITE_AT.tone] = tone;
    this.#offsets[0] = this.#uniforms.push(block);
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, this.#frameGroup, this.#offsets, 0, this.#offsets.length);
    pass.setBindGroup(1, this.#textureGroupOf(layer));
    pass.draw(FULLSCREEN_VERTICES);
  }

  /** Makes the bind group draw() binds for `layer`, so the first composite of a move makes none. */
  prepare(layer: GPUTexture): void {
    this.#textureGroupOf(layer);
  }

  #textureGroupOf(texture: GPUTexture): GPUBindGroup {
    let group = this.#textureGroups.get(texture);
    if (group === undefined) {
      group = this.#device.createBindGroup({
        label: 'effect layer composite texture',
        layout: this.#pipelines.bindGroupLayout(LAYER_COMPOSITE_PROGRAM, 1),
        entries: [{ binding: 0, resource: texture.createView() }],
      });
      this.#textureGroups.set(texture, group);
    }
    return group;
  }
}
