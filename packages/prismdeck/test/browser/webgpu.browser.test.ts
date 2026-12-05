/**
 * Chrome contracts of WebGPU that the stage relies on: an adapter and a device, the element
 * upload of HTML in Canvas with its premultiplied rounding and its error for a plain element,
 * and a device destroyed inside a `paint` handler.
 */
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
