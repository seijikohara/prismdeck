/**
 * Fakes of the WebGPU objects the stage makes and records with, for unit tests in Node: the
 * flag values Node lacks (GPU_GLOBALS), and an adapter, device, queue, command encoder,
 * render pass and canvas context that note what the stage does (fakeGpu). Each fake
 * implements only what the stage calls.
 */
import { vi } from 'vitest';
import type { Gpu } from '../../src/runtime/stage/webgpu/device.ts';

/** The WebGPU flag values as the WebGPU specification numbers them. */
export const GPU_GLOBALS = {
  GPUShaderStage: { VERTEX: 0x1, FRAGMENT: 0x2, COMPUTE: 0x4 },
  GPUBufferUsage: {
    MAP_READ: 0x1,
    MAP_WRITE: 0x2,
    COPY_SRC: 0x4,
    COPY_DST: 0x8,
    INDEX: 0x10,
    VERTEX: 0x20,
    UNIFORM: 0x40,
    STORAGE: 0x80,
    INDIRECT: 0x100,
    QUERY_RESOLVE: 0x200,
  },
  GPUTextureUsage: {
    COPY_SRC: 0x1,
    COPY_DST: 0x2,
    TEXTURE_BINDING: 0x4,
    STORAGE_BINDING: 0x8,
    RENDER_ATTACHMENT: 0x10,
  },
  GPUMapMode: { READ: 0x1, WRITE: 0x2 },
};

/** Installs GPU_GLOBALS as globals; `vi.unstubAllGlobals()` removes them. */
export function stubGpuGlobals(): void {
  for (const [name, value] of Object.entries(GPU_GLOBALS)) {
    vi.stubGlobal(name, value);
  }
}

/** The minUniformBufferOffsetAlignment of the fake device, as on the measured adapters. */
export const FAKE_UNIFORM_ALIGNMENT = 256;
/** The format the fake navigator prefers for a canvas, as on macOS. */
export const FAKE_CANVAS_FORMAT: GPUTextureFormat = 'bgra8unorm';
/** The size of the textures the fake canvas context hands out. */
const FAKE_CANVAS_SIZE = { width: 1920, height: 1080 } as const;

/** A pipeline build the fake device started, of a render or a compute pipeline. */
interface FakeBuild<Descriptor = GPURenderPipelineDescriptor> {
  readonly descriptor: Descriptor;
  /** Settled by `finishBuilds`, or at once without `holdBuilds`. */
  settled: boolean;
  readonly resolve: () => void;
  readonly reject: (error: unknown) => void;
}

/**
 * What a popped 'out-of-memory' error scope resolves with on an allocation that failed: an
 * error with a message, as a `GPUOutOfMemoryError`, which Node lacks.
 */
class FakeOutOfMemoryError {
  readonly name = 'GPUOutOfMemoryError';
  readonly message: string;

  constructor(message: string) {
    this.message = message;
  }
}

/** A `writeBuffer` call: the buffer's label, the byte offset, and the floats written. */
interface FakeWrite {
  readonly buffer: string;
  readonly offset: number;
  readonly data: readonly number[];
}

/** What the fakes of one fakeGpu() noted, and the controls a test drives them with. */
export interface FakeCalls {
  /** Every call the fakes noted, in order, as text. */
  readonly log: string[];
  /** The render pipeline builds, in order. */
  readonly builds: FakeBuild[];
  /** The compute pipeline builds, in order. */
  readonly computeBuilds: FakeBuild<GPUComputePipelineDescriptor>[];
  /** The `writeBuffer` calls, in order. */
  readonly writes: FakeWrite[];
  /** The configurations the canvas context received, in order. */
  readonly configurations: GPUCanvasConfiguration[];
  /** Settles every held build: resolves it, or rejects it with `error` when given. */
  finishBuilds(error?: unknown): void;
  /** Loses the device: its `lost` promise resolves with `reason`. */
  lose(reason?: GPUDeviceLostReason): void;
  /** Dispatches an `uncapturederror` event carrying an error with `message`. */
  raise(message: string): void;
  /**
   * Makes the allocations of the next 'out-of-memory' error scope fail: popping that scope
   * resolves an out-of-memory error with `message`. Every other scope resolves null.
   */
  runOutOfMemory(message: string): void;
}

export interface FakeGpuOptions {
  /** The device's label, which the log and the context's configurations name. */
  readonly name?: string;
  /** Whether the adapter offers 'timestamp-query'. False when omitted. */
  readonly timestamps?: boolean;
  /** Keep every pipeline build pending until `finishBuilds`. False when omitted. */
  readonly holdBuilds?: boolean;
  /** The bytes a mapped buffer reads back. Empty when omitted. */
  readonly readBack?: ArrayBuffer;
}

/** The label of a GPU object the fakes made, for the log. */
function labelOf(object: unknown): string {
  const label: unknown = Reflect.get(Object(object), 'label');
  return typeof label === 'string' ? label : '?';
}

/** The width and height of a texture size given in either form. */
function extentOf(size: GPUExtent3D): readonly [number, number] {
  if ('width' in size) {
    return [size.width, size.height ?? 1];
  }
  const [width = 0, height = 1] = [...size];
  return [width, height];
}

/** A view of a fake texture: its texture's label, and `@<level>` for a view of one level. */
export function viewName(view: unknown): string {
  const texture: unknown = Reflect.get(Object(view), 'of');
  const level: unknown = Reflect.get(Object(view), 'baseMipLevel');
  return `${String(texture)}${typeof level === 'number' ? `@${level}` : ''}`;
}

/**
 * An adapter, device and canvas context of fakes that note what the stage does in
 * `calls.log`: GPU objects made and destroyed, pipeline builds, render passes and their
 * draws, copies, submits and context configurations.
 */
export function fakeGpu(options: FakeGpuOptions = {}): { gpu: Gpu; calls: FakeCalls } {
  const name = options.name ?? 'device';
  const log: string[] = [];
  const builds: FakeBuild[] = [];
  const computeBuilds: FakeBuild<GPUComputePipelineDescriptor>[] = [];
  const writes: FakeWrite[] = [];
  const configurations: GPUCanvasConfiguration[] = [];
  const listeners: ((event: { error: { message: string } }) => void)[] = [];
  /** The filters of the error scopes pushed and not popped yet, innermost last. */
  const scopes: GPUErrorFilter[] = [];
  /** The messages of the out-of-memory errors the next 'out-of-memory' scopes resolve with. */
  const outOfMemory: string[] = [];
  const lost = Promise.withResolvers<GPUDeviceLostInfo>();
  let isLost = false;
  const lose = (reason: GPUDeviceLostReason, message: string): void => {
    if (!isLost) {
      isLost = true;
      lost.resolve({ reason, message });
    }
  };

  const texture = (descriptor: GPUTextureDescriptor) => {
    const [width, height] = extentOf(descriptor.size);
    const made = {
      label: descriptor.label ?? '',
      width,
      height,
      format: descriptor.format,
      mipLevelCount: descriptor.mipLevelCount ?? 1,
      usage: descriptor.usage,
      createView: (view: GPUTextureViewDescriptor = {}) => ({ of: made.label, ...view }),
      destroy: () => log.push(`destroy ${made.label}`),
    };
    log.push(`texture ${made.label}`);
    return made;
  };
  const buffer = (descriptor: GPUBufferDescriptor) => {
    log.push(`buffer ${descriptor.label ?? ''}`);
    return {
      label: descriptor.label ?? '',
      size: descriptor.size,
      usage: descriptor.usage,
      mapAsync: () => Promise.resolve(),
      getMappedRange: () => (options.readBack ?? new ArrayBuffer(0)).slice(0),
      unmap: () => undefined,
      destroy: () => log.push(`destroy ${descriptor.label ?? ''}`),
    };
  };
  const pass = (label: string) => ({
    label,
    setPipeline: (pipeline: unknown) => log.push(`  pipeline ${labelOf(pipeline)}`),
    setBindGroup: () => undefined,
    draw: (vertices: number, instances = 1) =>
      log.push(instances === 1 ? `  draw ${vertices}` : `  draw ${vertices}×${instances}`),
    drawIndirect: (indirect: unknown, offset: number) =>
      log.push(`  draw indirect ${labelOf(indirect)} at ${offset}`),
    end: () => log.push('end'),
  });
  const computePass = (label: string) => ({
    label,
    setPipeline: (pipeline: unknown) => log.push(`  pipeline ${labelOf(pipeline)}`),
    setBindGroup: () => undefined,
    dispatchWorkgroups: (x: number, y = 1, z = 1) => log.push(`  dispatch ${x}×${y}×${z}`),
    end: () => log.push('end'),
  });
  /**
   * A build of `descriptor`, noted in `list`, that settles at once, or with `finishBuilds`
   * under `holdBuilds`.
   */
  const startBuild = <Descriptor extends GPUObjectDescriptorBase>(
    list: FakeBuild<Descriptor>[],
    descriptor: Descriptor,
  ): Promise<object> => {
    log.push(`build ${descriptor.label ?? ''}`);
    return new Promise((resolve, reject) => {
      const build: FakeBuild<Descriptor> = {
        descriptor,
        settled: false,
        resolve: () => {
          build.settled = true;
          resolve({ label: descriptor.label });
        },
        reject: (error) => {
          build.settled = true;
          reject(error);
        },
      };
      list.push(build);
      if (options.holdBuilds !== true) {
        build.resolve();
      }
    });
  };
  const device = {
    label: name,
    limits: { minUniformBufferOffsetAlignment: FAKE_UNIFORM_ALIGNMENT },
    lost: lost.promise,
    queue: {
      writeBuffer(target: unknown, offset: number, data: Float32Array) {
        writes.push({ buffer: labelOf(target), offset, data: [...data] });
      },
      submit: (buffers: Iterable<unknown>) => log.push(`submit ${[...buffers].length}`),
      drawElementImageToTexture(
        _source: { source: Element },
        destination: { texture: GPUTexture; premultipliedAlpha?: boolean },
      ) {
        const premultiplied = destination.premultipliedAlpha === true ? ' premultiplied' : '';
        log.push(`copy element into ${destination.texture.label}${premultiplied}`);
      },
    },
    createTexture: texture,
    createBuffer: buffer,
    createSampler: (descriptor: GPUSamplerDescriptor = {}) => ({ ...descriptor }),
    createBindGroup: (descriptor: GPUBindGroupDescriptor) => ({ ...descriptor }),
    createBindGroupLayout: (descriptor: GPUBindGroupLayoutDescriptor) => ({ ...descriptor }),
    createPipelineLayout: (descriptor: GPUPipelineLayoutDescriptor) => ({ ...descriptor }),
    createShaderModule: (descriptor: GPUShaderModuleDescriptor) => ({ label: descriptor.label }),
    createQuerySet: (descriptor: GPUQuerySetDescriptor) => ({ ...descriptor }),
    createRenderPipelineAsync: (descriptor: GPURenderPipelineDescriptor) =>
      startBuild(builds, descriptor),
    createComputePipelineAsync: (descriptor: GPUComputePipelineDescriptor) =>
      startBuild(computeBuilds, descriptor),
    createCommandEncoder: (descriptor: GPUCommandEncoderDescriptor = {}) => ({
      label: descriptor.label,
      beginRenderPass(passDescriptor: GPURenderPassDescriptor) {
        const label = passDescriptor.label ?? '';
        const timed = passDescriptor.timestampWrites === undefined ? '' : ' (timed)';
        const [attachment] = [...passDescriptor.colorAttachments];
        log.push(
          `render ${label} into ${viewName(attachment?.view)} ${attachment?.loadOp ?? '?'}${timed}`,
        );
        return pass(label);
      },
      beginComputePass(passDescriptor: GPUComputePassDescriptor = {}) {
        const label = passDescriptor.label ?? '';
        log.push(`compute ${label}`);
        return computePass(label);
      },
      resolveQuerySet: () => log.push('resolve timestamps'),
      copyBufferToBuffer: (source: unknown) => {
        const label = labelOf(source);
        log.push(label.includes('timestamp') ? 'copy timestamps' : `copy ${label}`);
      },
      finish: () => ({ label: descriptor.label }),
    }),
    pushErrorScope(filter: GPUErrorFilter) {
      scopes.push(filter);
      log.push(`push error scope ${filter}`);
    },
    popErrorScope(): Promise<FakeOutOfMemoryError | null> {
      const filter = scopes.pop();
      if (filter === undefined) {
        // As WebGPU rejects a pop without a scope, with an OperationError.
        return Promise.reject(new Error('popErrorScope without an error scope'));
      }
      const message = filter === 'out-of-memory' ? outOfMemory.shift() : undefined;
      return Promise.resolve(message === undefined ? null : new FakeOutOfMemoryError(message));
    },
    addEventListener(type: string, listener: (event: { error: { message: string } }) => void) {
      if (type === 'uncapturederror') {
        listeners.push(listener);
      }
    },
    destroy() {
      log.push(`destroy ${name}`);
      lose('destroyed', '');
    },
  };
  const features = new Set<string>(options.timestamps === true ? ['timestamp-query'] : []);
  const adapter = {
    features,
    requestDevice(descriptor: GPUDeviceDescriptor = {}) {
      const required = [...(descriptor.requiredFeatures ?? [])].join(', ');
      log.push(`request ${name}${required === '' ? '' : ` with ${required}`}`);
      return Promise.resolve(device);
    },
  };
  const context = {
    configure(configuration: GPUCanvasConfiguration) {
      configurations.push(configuration);
      log.push(`configure ${labelOf(configuration.device)}`);
    },
    unconfigure: () => log.push('unconfigure'),
    getCurrentTexture: () =>
      texture({
        label: 'canvas',
        size: [FAKE_CANVAS_SIZE.width, FAKE_CANVAS_SIZE.height],
        format: FAKE_CANVAS_FORMAT,
        usage: 0,
      }),
  };
  const calls: FakeCalls = {
    log,
    builds,
    computeBuilds,
    writes,
    configurations,
    finishBuilds(error?: unknown) {
      for (const build of [...builds, ...computeBuilds].filter(({ settled }) => !settled)) {
        if (error === undefined) {
          build.resolve();
        } else {
          build.reject(error);
        }
      }
    },
    lose(reason: GPUDeviceLostReason = 'unknown') {
      lose(reason, 'lost in a test');
    },
    raise(message: string) {
      for (const listener of listeners) {
        listener({ error: { message } });
      }
    },
    runOutOfMemory(message: string) {
      outOfMemory.push(message);
    },
  };
  /* oxlint-disable typescript/no-unsafe-type-assertion -- the stage calls nothing else */
  const gpu: Gpu = {
    adapter: adapter as unknown as GPUAdapter,
    device: device as unknown as GPUDevice,
    context: context as unknown as GPUCanvasContext,
    format: FAKE_CANVAS_FORMAT,
    timestamps: options.timestamps === true,
  };
  /* oxlint-enable typescript/no-unsafe-type-assertion */
  return { gpu, calls };
}

/**
 * Stubs `navigator.gpu`: each `requestAdapter()` hands out the adapter of the next of `gpus`,
 * or null once they run out or for a null entry.
 */
export function stubNavigatorGpu(...gpus: readonly (Gpu | null)[]): void {
  const queue = [...gpus];
  vi.stubGlobal('navigator', {
    gpu: {
      requestAdapter: () => Promise.resolve(queue.shift()?.adapter ?? null),
      getPreferredCanvasFormat: () => FAKE_CANVAS_FORMAT,
    },
  });
}

/**
 * A canvas whose 'webgpu' context is `context` and whose every drawable element has a
 * snapshot of `snapshot` canvas grid px (a fresh object per call, so a test can resize it).
 */
export function fakeCanvas(
  context: GPUCanvasContext,
  snapshot: { width: number; height: number } = { width: 1920, height: 1080 },
): HTMLCanvasElement {
  const canvas = {
    width: FAKE_CANVAS_SIZE.width,
    height: FAKE_CANVAS_SIZE.height,
    getContext: (id: string) => (id === 'webgpu' ? context : null),
    getElementImageDefaultSize: () => ({ ...snapshot }),
  };
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the stage calls nothing else
  return canvas as unknown as HTMLCanvasElement;
}
