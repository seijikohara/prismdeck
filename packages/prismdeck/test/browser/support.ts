/**
 * Helpers of the browser contract tests, which run in Chrome through Vitest browser mode:
 * a stage-like canvas, waits for its `paint` events, a GPU adapter or a skipped test, and the
 * readback of a texture.
 */
import { onTestFinished, type TestContext } from 'vitest';
import { DRAWABLE } from '../../src/runtime/detect.ts';

/** Longest wait for a `paint` event before a test fails. */
const PAINT_TIMEOUT_MS = 2000;
/** Bytes of one rgba8unorm texel. */
const BYTES_PER_TEXEL = 4;
/** `copyTextureToBuffer` rows start at multiples of this many bytes. */
const COPY_ROW_ALIGNMENT = 256;
const NO_ADAPTER_NOTE = 'no WebGPU adapter is available';

/**
 * A WebGPU adapter, or a skipped test where `navigator.gpu?.requestAdapter()` resolves null
 * (CI runners without a GPU).
 */
export async function requireAdapter(context: Pick<TestContext, 'skip'>): Promise<GPUAdapter> {
  const adapter = await navigator.gpu?.requestAdapter();
  if (adapter === null || adapter === undefined) {
    return context.skip(NO_ADAPTER_NOTE);
  }
  return adapter;
}

/** A device of `adapter`, destroyed when the test finishes. */
export async function requireDevice(context: Pick<TestContext, 'skip'>): Promise<GPUDevice> {
  const device = await (await requireAdapter(context)).requestDevice();
  onTestFinished(() => {
    device.destroy();
  });
  return device;
}

/**
 * A `<canvas content="drawable">` of `size` CSS px at the top-left corner of the viewport,
 * with a backing store of `scale` times its CSS size, removed when the test finishes.
 */
export function mountCanvas(
  size: { readonly width: number; readonly height: number },
  scale = 1,
): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.setAttribute('content', DRAWABLE);
  Object.assign(canvas.style, {
    position: 'fixed',
    left: '0',
    top: '0',
    width: `${size.width}px`,
    height: `${size.height}px`,
  });
  canvas.width = size.width * scale;
  canvas.height = size.height * scale;
  document.body.append(canvas);
  onTestFinished(() => {
    canvas.remove();
  });
  return canvas;
}

/**
 * Configures the 'webgpu' context of `canvas` for `device` and returns it. Chrome 158 throws
 * `TypeError` "containing canvas does not have a rendering context" from
 * `drawElementImageToTexture()` for an element of a canvas without one.
 */
export function configureCanvas(canvas: HTMLCanvasElement, device: GPUDevice): GPUCanvasContext {
  const context = canvas.getContext('webgpu');
  if (context === null) {
    throw new Error('The canvas has no WebGPU context');
  }
  context.configure({ device, format: navigator.gpu.getPreferredCanvasFormat() });
  return context;
}

/** A drawable `div` of `size` CSS px with `background`, appended to `parent`. */
export function drawableBox(
  parent: Element,
  size: { readonly width: number; readonly height: number },
  background = 'transparent',
): HTMLDivElement {
  const box = document.createElement('div');
  box.setAttribute(DRAWABLE, '');
  Object.assign(box.style, {
    position: 'relative',
    width: `${size.width}px`,
    height: `${size.height}px`,
    background,
  });
  parent.append(box);
  return box;
}

/** The next `paint` event of `canvas`; rejects after PAINT_TIMEOUT_MS. */
export function nextPaint(canvas: HTMLCanvasElement): Promise<CanvasPaintEvent> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      canvas.removeEventListener('paint', onPaint);
      reject(new Error(`No paint event within ${PAINT_TIMEOUT_MS} ms`));
    }, PAINT_TIMEOUT_MS);
    function onPaint(event: CanvasPaintEvent): void {
      clearTimeout(timer);
      canvas.removeEventListener('paint', onPaint);
      resolve(event);
    }
    canvas.addEventListener('paint', onPaint);
  });
}

/** Counts the `paint` events of `canvas` during `ms`. */
export async function paintsDuring(canvas: HTMLCanvasElement, ms: number): Promise<number> {
  let paints = 0;
  const count = (): void => {
    paints += 1;
  };
  canvas.addEventListener('paint', count);
  await new Promise((resolve) => setTimeout(resolve, ms));
  canvas.removeEventListener('paint', count);
  return paints;
}

/** An rgba8unorm texture of `size` texels that a snapshot can be drawn into and read back from. */
export function snapshotTexture(
  device: GPUDevice,
  size: { readonly width: number; readonly height: number },
): GPUTexture {
  return device.createTexture({
    size: [size.width, size.height],
    format: 'rgba8unorm',
    usage:
      GPUTextureUsage.TEXTURE_BINDING |
      GPUTextureUsage.COPY_DST |
      GPUTextureUsage.COPY_SRC |
      GPUTextureUsage.RENDER_ATTACHMENT,
  });
}

/** The texels of level 0 of an rgba8unorm `texture`, row by row from the top, 4 bytes each. */
export async function readTexels(device: GPUDevice, texture: GPUTexture): Promise<Uint8Array> {
  const rowBytes = texture.width * BYTES_PER_TEXEL;
  const bytesPerRow = Math.ceil(rowBytes / COPY_ROW_ALIGNMENT) * COPY_ROW_ALIGNMENT;
  const buffer = device.createBuffer({
    size: bytesPerRow * texture.height,
    usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
  });
  const encoder = device.createCommandEncoder();
  encoder.copyTextureToBuffer({ texture }, { buffer, bytesPerRow }, [
    texture.width,
    texture.height,
  ]);
  device.queue.submit([encoder.finish()]);
  await buffer.mapAsync(GPUMapMode.READ);
  const mapped = new Uint8Array(buffer.getMappedRange());
  const texels = new Uint8Array(rowBytes * texture.height);
  for (let row = 0; row < texture.height; row += 1) {
    texels.set(mapped.subarray(row * bytesPerRow, row * bytesPerRow + rowBytes), row * rowBytes);
  }
  buffer.unmap();
  buffer.destroy();
  return texels;
}

/** The texel at (`x`, `y`) of `texels` read from a texture `width` texels wide. */
export function texelAt(texels: Uint8Array, width: number, x: number, y: number): number[] {
  const at = (y * width + x) * BYTES_PER_TEXEL;
  return [...texels.subarray(at, at + BYTES_PER_TEXEL)];
}
