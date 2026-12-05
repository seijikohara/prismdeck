/**
 * Chrome contracts of HTML in Canvas that the stage relies on: the API members, when
 * snapshots exist, which snapshot a nested drawable lands in, when `paint` fires, and the
 * hit-test workaround with its coordinate space.
 */
import { GEOMETRY_VERSION_ATTRIBUTE } from '../../src/runtime/stage/constants.ts';
import {
  configureCanvas,
  drawableBox,
  mountCanvas,
  nextPaint,
  paintsDuring,
  readTexels,
  requireDevice,
  snapshotTexture,
  texelAt,
} from './support.ts';

const CANVAS_SIZE = { width: 400, height: 300 };
/** The window in which a geometry attribute change must fire no `paint`. */
const QUIET_WINDOW_MS = 1000;
/** Where the button of the hit-test page sits in its section, in element CSS px. */
const BUTTON = { left: 300, top: 200, size: 40 };
/** Scales the section by half and moves it to (100, 50), in canvas CSS px. */
const MOVED = { a: 0.5, d: 0.5, e: 100, f: 50 };

/** A canvas holding a drawable section the size of the canvas, with a button inside it. */
function hitTestPage(scale = 1): {
  canvas: HTMLCanvasElement;
  section: HTMLDivElement;
  button: HTMLButtonElement;
} {
  const canvas = mountCanvas(CANVAS_SIZE, scale);
  const section = drawableBox(canvas, CANVAS_SIZE, '#203040');
  const button = document.createElement('button');
  Object.assign(button.style, {
    position: 'absolute',
    left: `${BUTTON.left}px`,
    top: `${BUTTON.top}px`,
    width: `${BUTTON.size}px`,
    height: `${BUTTON.size}px`,
  });
  section.append(button);
  return { canvas, section, button };
}

/** The center of the button once the section is drawn through `transform`, in canvas CSS px. */
function buttonCenter(transform: { a: number; d: number; e: number; f: number }): {
  x: number;
  y: number;
} {
  const half = BUTTON.size / 2;
  return {
    x: transform.e + transform.a * (BUTTON.left + half),
    y: transform.f + transform.d * (BUTTON.top + half),
  };
}

/** Sets the section's hit-test geometry and discards the stale per-point results. */
function placeSection(
  canvas: HTMLCanvasElement,
  section: Element,
  transform: DOMMatrixInit,
  version: number,
): void {
  canvas.updateElementGeometry(section, { canvasTransform: transform });
  canvas.setAttribute(GEOMETRY_VERSION_ATTRIBUTE, String(version));
}

test('content reads back drawable', () => {
  const canvas = document.createElement('canvas');
  canvas.setAttribute('content', 'drawable');
  expect(canvas.content).toBe('drawable');
});

test('HTMLCanvasElement has the measured members', () => {
  const prototype = HTMLCanvasElement.prototype;
  for (const member of [
    'requestPaint',
    'updateElementGeometry',
    'getElementTransform',
    'getElementImageDefaultSize',
  ] as const) {
    expect(typeof prototype[member]).toBe('function');
  }
  expect('onpaint' in prototype).toBe(true);
});

test('getElementImageDefaultSize throws InvalidStateError before the first paint', async () => {
  const canvas = mountCanvas(CANVAS_SIZE, 2);
  const box = drawableBox(canvas, { width: 100.5, height: 50 });
  const painted = nextPaint(canvas);
  expect(() => canvas.getElementImageDefaultSize(box)).toThrow(
    expect.objectContaining({ name: 'InvalidStateError' }),
  );
  await painted;
  // Canvas grid px: element CSS px times 2, fractional where the CSS size is.
  expect(canvas.getElementImageDefaultSize(box)).toEqual({ width: 201, height: 100 });
});

test('a nested drawable is left out of the outer snapshot', async (context) => {
  const device = await requireDevice(context);
  const canvas = mountCanvas(CANVAS_SIZE);
  configureCanvas(canvas, device);
  const outer = drawableBox(canvas, { width: 32, height: 32 }, 'rgb(0 0 255)');
  const inner = drawableBox(outer, { width: 16, height: 16 }, 'rgb(255 0 0)');
  await nextPaint(canvas);
  const outerTexture = snapshotTexture(device, { width: 32, height: 32 });
  device.queue.drawElementImageToTexture({ source: outer }, { texture: outerTexture });
  const innerTexture = snapshotTexture(device, { width: 16, height: 16 });
  device.queue.drawElementImageToTexture({ source: inner }, { texture: innerTexture });
  const outerTexels = await readTexels(device, outerTexture);
  const innerTexels = await readTexels(device, innerTexture);
  // The inner box covers (0, 0)–(16, 16) of the outer one: its red is in its own snapshot only.
  expect(texelAt(outerTexels, 32, 4, 4)).toEqual([0, 0, 255, 255]);
  expect(texelAt(outerTexels, 32, 24, 24)).toEqual([0, 0, 255, 255]);
  expect(texelAt(innerTexels, 16, 4, 4)).toEqual([255, 0, 0, 255]);
});

test('requestPaint fires paint with empty changedElements when nothing changed', async () => {
  const canvas = mountCanvas(CANVAS_SIZE);
  const box = drawableBox(canvas, { width: 64, height: 64 }, 'rgb(0 128 0)');
  const first = await nextPaint(canvas);
  expect(first.changedElements).toContain(box);
  const requested = nextPaint(canvas);
  canvas.requestPaint();
  expect((await requested).changedElements).toEqual([]);
});

test('the geometry attribute bump does not fire paint', async () => {
  const { canvas, section } = hitTestPage();
  await nextPaint(canvas);
  placeSection(canvas, section, new DOMMatrix(), 1);
  expect(await paintsDuring(canvas, QUIET_WINDOW_MS)).toBe(0);
});

test('hit testing reaches a moved child after updateElementGeometry and the attribute bump', async () => {
  const { canvas, section, button } = hitTestPage();
  await nextPaint(canvas);
  const identity = new DOMMatrix();
  placeSection(canvas, section, identity, 1);
  const atRest = buttonCenter({ a: 1, d: 1, e: 0, f: 0 });
  expect(document.elementFromPoint(atRest.x, atRest.y)).toBe(button);
  const moved = buttonCenter(MOVED);
  // Under the identity geometry, the moved button's point lies on the section.
  expect(document.elementFromPoint(moved.x, moved.y)).toBe(section);
  placeSection(canvas, section, MOVED, 2);
  expect(document.elementFromPoint(moved.x, moved.y)).toBe(button);
});

test('canvasTransform maps element CSS px to canvas CSS px', async () => {
  // A backing store of 2× the CSS size: a transform in grid px would land at half these points.
  const { canvas, section, button } = hitTestPage(2);
  await nextPaint(canvas);
  placeSection(canvas, section, MOVED, 1);
  const moved = buttonCenter(MOVED);
  expect(document.elementFromPoint(moved.x, moved.y)).toBe(button);
  const transform = canvas.getElementTransform(section);
  expect([transform.a, transform.d, transform.e, transform.f]).toEqual([
    MOVED.a,
    MOVED.d,
    MOVED.e,
    MOVED.f,
  ]);
});
