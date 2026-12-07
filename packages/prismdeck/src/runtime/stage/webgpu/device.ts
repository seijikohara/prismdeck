/**
 * The WebGPU device of the stage canvas: the adapter, the device and the canvas's 'webgpu'
 * context configured for it (requestGpu), asked for again after a device is lost, and the GPU
 * objects whose destruction waits for the frame that used them (Retirement).
 */

/** What the stage draws with. */
export interface Gpu {
  readonly adapter: GPUAdapter;
  readonly device: GPUDevice;
  readonly context: GPUCanvasContext;
  /** The canvas format: `navigator.gpu.getPreferredCanvasFormat()` (bgra8unorm on macOS). */
  readonly format: GPUTextureFormat;
  /** The adapter offers 'timestamp-query', and the device was asked for it. */
  readonly timestamps: boolean;
}

/** The discrete GPU, where there is a choice. */
const ADAPTER_OPTIONS: GPURequestAdapterOptions = { powerPreference: 'high-performance' };
const TIMESTAMP_QUERY: GPUFeatureName = 'timestamp-query';
const DEVICE_LABEL = 'prismdeck stage';
/** Opaque: the stage is the dark ground of the page. */
const ALPHA_MODE: GPUCanvasAlphaMode = 'opaque';

/** The usage of the canvas's textures: rendered into, and copied from by readbacks. */
function canvasUsage(): GPUTextureUsageFlags {
  return GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC;
}

/**
 * Asks for an adapter and a device, with timestamp queries where the adapter offers them, and
 * configures the 'webgpu' context of `canvas` for it. Resolves null without an adapter.
 * Rejects without a 'webgpu' context, destroying the device it got.
 */
export async function requestGpu(canvas: HTMLCanvasElement): Promise<Gpu | null> {
  const adapter = await navigator.gpu.requestAdapter(ADAPTER_OPTIONS);
  if (adapter === null) {
    return null;
  }
  const timestamps = adapter.features.has(TIMESTAMP_QUERY);
  const device = await adapter.requestDevice({
    label: DEVICE_LABEL,
    requiredFeatures: timestamps ? [TIMESTAMP_QUERY] : [],
  });
  try {
    const context = canvas.getContext('webgpu');
    if (context === null) {
      throw new Error('The stage canvas has no WebGPU context');
    }
    const format = navigator.gpu.getPreferredCanvasFormat();
    context.configure({ device, format, alphaMode: ALPHA_MODE, usage: canvasUsage() });
    return { adapter, device, context, format, timestamps };
  } catch (error) {
    // Mount and restore run outside a `paint` event, so the device can go at once.
    device.destroy();
    throw error;
  }
}

/**
 * GPU objects to destroy once the frame that used them is submitted: destroying a texture
 * that a command encoder still records makes the submit fail validation.
 */
export class Retirement {
  #objects: { destroy(): void }[] = [];

  retire(object: { destroy(): void }): void {
    this.#objects.push(object);
  }

  /** Destroys what was retired; after `queue.submit`, or outside any frame. */
  flush(): void {
    const objects = this.#objects;
    this.#objects = [];
    for (const object of objects) {
      object.destroy();
    }
  }
}
