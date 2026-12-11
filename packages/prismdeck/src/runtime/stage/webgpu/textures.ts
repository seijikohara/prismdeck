/**
 * The WebGPU textures of the stage: the store of the drawable elements' snapshots, uploaded
 * with `GPUQueue.drawElementImageToTexture`, and the textures of the targets the backend
 * renders into. A snapshot's storage is `ceil(getElementImageDefaultSize())` texels per side,
 * and sampling stops at size / ceil (`textureExtent`).
 */
import type { ElementSnapshot, ElementTextureStore, TexelFormat } from '../backend.ts';
import { type TexelSize, type TextureExtent, mipLevels, textureExtent } from '../texels.ts';
import { noSnapshotYet } from '../upload-rule.ts';

/** The format of element snapshots and of 'ldr' targets. */
export const LDR_FORMAT: GPUTextureFormat = 'rgba8unorm';
const TARGET_FORMATS: Readonly<Record<TexelFormat, GPUTextureFormat>> = {
  ldr: LDR_FORMAT,
  hdr: 'rgba16float',
};

/** The texture format of a target of `format`. */
export function targetFormat(format: TexelFormat): GPUTextureFormat {
  return TARGET_FORMATS[format];
}

/**
 * The usage of an element's texture: sampled, and written by `drawElementImageToTexture`,
 * which needs COPY_DST and RENDER_ATTACHMENT.
 */
function elementUsage(): GPUTextureUsageFlags {
  return (
    GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT
  );
}

/** The usage of a target: rendered into and sampled. */
function targetUsage(): GPUTextureUsageFlags {
  return GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING;
}

/** A `size` texture of `options.format` to render into, with a full mip chain when asked. */
export function createTargetTexture(
  device: GPUDevice,
  size: TexelSize,
  options: { readonly mipmaps: boolean; readonly format: TexelFormat },
): GPUTexture {
  return device.createTexture({
    label: `prismdeck target ${size.width}×${size.height}`,
    size: [size.width, size.height],
    format: targetFormat(options.format),
    mipLevelCount: options.mipmaps ? mipLevels(size.width, size.height) : 1,
    usage: targetUsage(),
  });
}

/** What the store keeps of a drawable element's texture. */
interface ElementTexture {
  texture: GPUTexture | null;
  storage: { readonly width: number; readonly height: number; readonly mipmaps: boolean };
  /** The extent of the latest upload. */
  extent: TextureExtent;
  version: number;
  /** Whether the latest upload copied a snapshot. */
  hasSnapshot: boolean;
  /**
   * What `snapshot()` returns for the latest upload that copied a snapshot: made once per
   * upload, so a frame that reads it allocates nothing.
   */
  snapshot: ElementSnapshot | null;
}

const NO_STORAGE: ElementTexture['storage'] = { width: 0, height: 0, mipmaps: false };
const NO_EXTENT: TextureExtent = { width: 0, height: 0, u: 1, v: 1 };

/**
 * The textures of the drawable elements of `canvas`, on the device `device()` returns now (a
 * restored device replaces a lost one; null while it is lost). An upload copies the element's
 * latest snapshot into its texture with premultiplied alpha, allocating storage again when the
 * size changed. With `mipmaps` the texture keeps a full chain: the copy writes level 0.
 * `copied` gets the texture right after each copy, outside any frame, to draw the levels below
 * and ready what the frames read it through. An element without a snapshot (`noSnapshotYet`)
 * or of zero size shows nothing from then on. A texture replaced or released goes to `retire`,
 * which destroys it once no frame being recorded uses it. Versions come from one count of the
 * store's uploads, which a reset does not restart.
 */
export function gpuElementTextures(
  canvas: HTMLCanvasElement,
  device: () => GPUDevice | null,
  retire: (texture: GPUTexture) => void,
  copied: (texture: GPUTexture) => void,
): ElementTextureStore {
  // Weak: a slide taken out of the document leaves no entry behind.
  let entries = new WeakMap<Element, ElementTexture>();
  let uploads = 0;

  function entryOf(element: Element): ElementTexture {
    let entry = entries.get(element);
    if (entry === undefined) {
      entry = {
        texture: null,
        storage: NO_STORAGE,
        extent: NO_EXTENT,
        version: 0,
        hasSnapshot: false,
        snapshot: null,
      };
      entries.set(element, entry);
    }
    return entry;
  }

  function freeTexture(entry: ElementTexture): void {
    if (entry.texture !== null) {
      retire(entry.texture);
    }
    entry.texture = null;
    entry.storage = NO_STORAGE;
  }

  /**
   * Shows nothing until the next snapshot. `error` is why there is none: null for an empty
   * element, or an error that the upload rule reads as no snapshot yet; any other error is
   * thrown again. Returns whether the texture showed a snapshot until now.
   */
  function forgetSnapshot(element: Element, entry: ElementTexture, error: unknown): boolean {
    if (error !== null && !noSnapshotYet(element, error)) {
      throw error;
    }
    const changed = entry.hasSnapshot;
    entry.hasSnapshot = false;
    return changed;
  }

  /** The entry's texture for `extent`, allocated again when the storage does not fit. */
  function storageFor(
    gpu: GPUDevice,
    entry: ElementTexture,
    extent: TextureExtent,
    mipmaps: boolean,
  ): GPUTexture {
    const { storage } = entry;
    if (
      entry.texture !== null &&
      extent.width === storage.width &&
      extent.height === storage.height &&
      mipmaps === storage.mipmaps
    ) {
      return entry.texture;
    }
    freeTexture(entry);
    const texture = gpu.createTexture({
      label: `prismdeck element ${extent.width}×${extent.height}`,
      size: [extent.width, extent.height],
      format: LDR_FORMAT,
      mipLevelCount: mipmaps ? mipLevels(extent.width, extent.height) : 1,
      usage: elementUsage(),
    });
    entry.texture = texture;
    entry.storage = { width: extent.width, height: extent.height, mipmaps };
    return texture;
  }

  return {
    upload(element, { mipmaps }) {
      const gpu = device();
      if (gpu === null) {
        return false;
      }
      const entry = entryOf(element);
      let extent: TextureExtent;
      try {
        extent = textureExtent(canvas.getElementImageDefaultSize(element));
      } catch (error) {
        return forgetSnapshot(element, entry, error);
      }
      if (extent.width === 0 || extent.height === 0) {
        return forgetSnapshot(element, entry, null);
      }
      const texture = storageFor(gpu, entry, extent, mipmaps);
      try {
        // Snapshots arrive with straight alpha unless asked; the stage blends premultiplied.
        gpu.queue.drawElementImageToTexture(
          { source: element },
          { texture, premultipliedAlpha: true },
        );
      } catch (error) {
        return forgetSnapshot(element, entry, error);
      }
      copied(texture);
      uploads += 1;
      entry.extent = extent;
      entry.version = uploads;
      entry.hasSnapshot = true;
      entry.snapshot = { texture, extent, version: uploads };
      return true;
    },

    snapshot(element): ElementSnapshot | null {
      const entry = entries.get(element);
      if (entry === undefined || entry.texture === null || !entry.hasSnapshot) {
        return null;
      }
      return entry.snapshot;
    },

    release(element) {
      const entry = entries.get(element);
      if (entry !== undefined) {
        freeTexture(entry);
        entry.hasSnapshot = false;
      }
    },

    reset() {
      entries = new WeakMap();
    },
  };
}
