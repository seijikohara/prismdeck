/**
 * Chrome contracts of WebGPU that the stage relies on: an adapter and a device, the element
 * upload of HTML in Canvas with its premultiplied rounding and its error for a plain element,
 * a device destroyed inside a `paint` handler, and the stage backend's shaders compiled and
 * drawn on the device.
 */
import { onTestFinished } from 'vitest';
import { createWebgpuBackend } from '../../src/runtime/stage/webgpu/backend.ts';
import {
  configureCanvas,
  drawableBox,
  mountCanvas,
  nextPaint,
  readTexels,
  requireAdapter,
  requireDevice,
  snapshotTexture,
  texelAt,
} from './support.ts';

const CANVAS_SIZE = { width: 400, height: 300 };
/** Alphas of the swatch columns, in 8-bit steps. */
const ALPHAS = [255, 192, 128, 64, 1] as const;
/** Colors of the swatch rows. */
const COLORS = [
  [255, 255, 255],
  [200, 100, 50],
  [17, 128, 254],
  [1, 2, 3],
] as const;
const CHANNEL_MAX = 255;

/** The 2×2 source of the backend test, row by row from the top: red, green; blue, white. */
const QUADRANTS = [
  [255, 0, 0, 255],
  [0, 255, 0, 255],
  [0, 0, 255, 255],
  [255, 255, 255, 255],
] as const;
/** The stage canvas of the backend test, and its target, in texels and CSS px alike. */
const STAGE_SIZE = { width: 8, height: 4 };
/** Where the source lands in the target: one target texel per source texel. */
const SOURCE_BOX = { x: 4, y: 2, width: 2, height: 2 };
const OPAQUE_BLACK = [0, 0, 0, 1] as const;
const TRANSPARENT = [0, 0, 0, 0] as const;

/** An rgba8unorm 2×2 texture of `device` holding QUADRANTS. */
function quadrantTexture(device: GPUDevice): GPUTexture {
  const texture = device.createTexture({
    size: [2, 2],
    format: 'rgba8unorm',
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
  });
  device.queue.writeTexture(
    { texture },
    new Uint8Array(QUADRANTS.flat()),
    { bytesPerRow: 8 },
    [2, 2],
  );
  return texture;
}

/** `texel` of a canvas texture of `format` in RGBA order. */
function rgbaOf(texel: readonly number[], format: GPUTextureFormat): number[] {
  const [first = 0, green = 0, third = 0, alpha = 0] = texel;
  return format === 'bgra8unorm' ? [third, green, first, alpha] : [first, green, third, alpha];
}

/** A drawable grid of 1×1 CSS px cells: row r has COLORS[r], column c has ALPHAS[c]. */
function swatches(canvas: HTMLCanvasElement): HTMLDivElement {
  const grid = drawableBox(canvas, { width: ALPHAS.length, height: COLORS.length });
  Object.assign(grid.style, {
    display: 'grid',
    gridTemplateColumns: `repeat(${ALPHAS.length}, 1px)`,
    gridAutoRows: '1px',
  });
  for (const [red, green, blue] of COLORS) {
    for (const alpha of ALPHAS) {
      const cell = document.createElement('div');
      cell.style.background = `rgb(${red} ${green} ${blue} / ${alpha / CHANNEL_MAX})`;
      grid.append(cell);
    }
  }
  return grid;
}

test('an adapter and a device are available', async (context) => {
  const adapter = await requireAdapter(context);
  const device = await adapter.requestDevice();
  expect(device.queue).toBeInstanceOf(GPUQueue);
  expect(['bgra8unorm', 'rgba8unorm']).toContain(navigator.gpu.getPreferredCanvasFormat());
  device.destroy();
});

test('GPUQueue.prototype.drawElementImageToTexture exists', () => {
  expect(typeof GPUQueue.prototype.drawElementImageToTexture).toBe('function');
});

test('drawElementImageToTexture writes round(c*a/255) with premultipliedAlpha', async (context) => {
  const device = await requireDevice(context);
  const canvas = mountCanvas(CANVAS_SIZE);
  configureCanvas(canvas, device);
  const grid = swatches(canvas);
  await nextPaint(canvas);
  const size = { width: ALPHAS.length, height: COLORS.length };
  expect(canvas.getElementImageDefaultSize(grid)).toEqual(size);
  const texture = snapshotTexture(device, size);
  device.queue.drawElementImageToTexture({ source: grid }, { texture, premultipliedAlpha: true });
  const texels = await readTexels(device, texture);
  const expected = COLORS.flatMap((color) =>
    ALPHAS.map((alpha) => [
      ...color.map((channel) => Math.round((channel * alpha) / CHANNEL_MAX)),
      alpha,
    ]),
  );
  const read = COLORS.flatMap((_, row) =>
    ALPHAS.map((__, column) => texelAt(texels, size.width, column, row)),
  );
  expect(read).toEqual(expected);
});

test('drawElementImageToTexture throws TypeError for an element without drawable', async (context) => {
  const device = await requireDevice(context);
  const canvas = mountCanvas(CANVAS_SIZE);
  configureCanvas(canvas, device);
  const holder = drawableBox(canvas, { width: 32, height: 32 });
  const plain = document.createElement('div');
  plain.style.height = '8px';
  holder.append(plain);
  await nextPaint(canvas);
  const texture = snapshotTexture(device, { width: 32, height: 32 });
  // The canvas uploads its drawable element, so the error below is the plain element's own.
  device.queue.drawElementImageToTexture({ source: holder }, { texture });
  expect(() => {
    device.queue.drawElementImageToTexture({ source: plain }, { texture });
  }).toThrow(TypeError);
});

test('device.destroy() inside paint does not crash', async (context) => {
  const device = await requireDevice(context);
  const canvas = mountCanvas(CANVAS_SIZE);
  const gpuContext = configureCanvas(canvas, device);
  drawableBox(canvas, { width: 32, height: 32 }, 'rgb(0 128 0)');
  await nextPaint(canvas);
  // Draws into the canvas, submits, then destroys the device, all inside the handler.
  canvas.addEventListener(
    'paint',
    () => {
      const encoder = device.createCommandEncoder();
      const view = gpuContext.getCurrentTexture().createView();
      encoder
        .beginRenderPass({ colorAttachments: [{ view, loadOp: 'clear', storeOp: 'store' }] })
        .end();
      device.queue.submit([encoder.finish()]);
      device.destroy();
    },
    { once: true },
  );
  canvas.requestPaint();
  expect((await device.lost).reason).toBe('destroyed');
  // The page goes on painting.
  const later = nextPaint(canvas);
  canvas.requestPaint();
  await expect(later).resolves.toBeInstanceOf(Event);
});

test('the stage backend composites a texture through a target into the canvas', async (context) => {
  await requireAdapter(context);
  const canvas = mountCanvas(STAGE_SIZE);
  // The backend keeps its device to itself; the test reads back through the same device.
  const requestDevice = vi.spyOn(GPUAdapter.prototype, 'requestDevice');
  const errors: unknown[] = [];
  const backend = await createWebgpuBackend(canvas, {
    onLost: () => undefined,
    onError: (error) => {
      errors.push(error);
    },
  });
  const requested = requestDevice.mock.results[0]?.value;
  requestDevice.mockRestore();
  if (backend === null || requested === undefined) {
    context.skip('no WebGPU adapter is available');
    return;
  }
  onTestFinished(() => {
    backend.dispose();
  });
  const device = await requested;
  await backend.ready;
  const source = quadrantTexture(device);
  const target = backend.createTarget(STAGE_SIZE);
  const gpuContext = canvas.getContext('webgpu');
  if (gpuContext === null) {
    throw new Error('The backend configured no WebGPU context');
  }
  backend.frame((frame) => {
    frame.pass(target, { clear: TRANSPARENT }, (pass) => {
      pass.composite(source, SOURCE_BOX, { u: 1, v: 1 }, STAGE_SIZE);
    });
    frame.pass('canvas', { clear: OPAQUE_BLACK }, (pass) => {
      pass.composite(target, { x: 0, y: 0, ...STAGE_SIZE }, { u: 1, v: 1 }, STAGE_SIZE);
    });
  });
  // The current texture stays the frame's until the task ends; the copy is recorded before.
  const texels = await readTexels(device, gpuContext.getCurrentTexture());
  const format = navigator.gpu.getPreferredCanvasFormat();
  const read = (x: number, y: number): number[] =>
    rgbaOf(texelAt(texels, STAGE_SIZE.width, x, y), format);
  expect([read(4, 2), read(5, 2), read(4, 3), read(5, 3)]).toEqual(QUADRANTS);
  for (const [x, y] of [
    [0, 0],
    [3, 2],
    [6, 3],
    [4, 1],
  ] as const) {
    expect(read(x, y)).toEqual([0, 0, 0, 255]);
  }
  expect(errors).toEqual([]);
});
