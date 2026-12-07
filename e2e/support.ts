/**
 * Helpers of the tier 3 smoke tests: the servers of the sample deck, the WebGPU adapter check,
 * the waits for the deck to settle, and the text-at-rest comparison of spec §11.
 */
import { expect, test, type Page } from '@playwright/test';
import { BUILT_DECK_BASE } from './built-deck.config.ts';

/** The port of `prismdeck preview` of the sample deck. */
export const DECK_PORT = 4173;
/** The port of `vite preview` of the sample deck's dist/, built without the presenter. */
export const BUILT_DECK_PORT = 4174;
export const DECK_ORIGIN: string = `http://localhost:${DECK_PORT}`;
const BUILT_DECK_ORIGIN = `http://localhost:${BUILT_DECK_PORT}`;
/** The URL of the built sample deck's dist/, which its server serves under a sub-path. */
export const BUILT_DECK_URL: string = `${BUILT_DECK_ORIGIN}${BUILT_DECK_BASE}`;

/** Relative luminance above which a pixel counts as text; the background stays at or below 0.02. */
export const TEXT_MASK_LUMINANCE = 0.1;
/**
 * The largest share of the pixels inside the text rectangles, text or not, whose masks may
 * differ between the canvas and the DOM.
 */
export const TEXT_MASK_MAX_MISMATCH = 0.01;

/** The longest wait for a move, including the paint and upload of its destination. */
export const MOVE_TIMEOUT_MS = 20_000;

/** The stage canvas of the canvas mode once its first view shows and its geometry is set. */
export const READY_CANVAS = 'canvas.stage-canvas[data-geometry-version]';
/** The column of the static display. */
export const STATIC_COLUMN = 'main.static-display';
/** The stage canvas during a move. */
const MOVING_CANVAS = 'canvas.stage-canvas[data-transition]';

const NO_ADAPTER_NOTE = 'no WebGPU adapter is available';

/**
 * Skips the test when `navigator.gpu?.requestAdapter()` resolves null or `navigator.gpu` is
 * missing in `page`, as on CI runners without a GPU. `page` must show a page of the deck's
 * origin first: WebGPU exists only in secure contexts.
 */
export async function requireAdapter(page: Page): Promise<void> {
  const available = await page.evaluate(async () => {
    const adapter = await navigator.gpu?.requestAdapter();
    return adapter !== null && adapter !== undefined;
  });
  test.skip(!available, NO_ADAPTER_NOTE);
}

/** Waits until the deck shows its first view in the canvas mode or in the static display. */
export async function waitForDeck(page: Page): Promise<void> {
  await expect(page.locator(`${READY_CANVAS}, ${STATIC_COLUMN}`).first()).toBeAttached({
    timeout: MOVE_TIMEOUT_MS,
  });
}

/** Waits until no move runs on the stage canvas; the static display has none. */
export async function waitForRest(page: Page): Promise<void> {
  await expect(page.locator(MOVING_CANVAS)).toHaveCount(0, { timeout: MOVE_TIMEOUT_MS });
}

/** Waits until the URL hash of `page` is `hash`. */
export async function expectHash(page: Page, hash: string): Promise<void> {
  await expect.poll(() => new URL(page.url()).hash, { timeout: MOVE_TIMEOUT_MS }).toBe(hash);
}

/** A rectangle of whole CSS px in the viewport. */
export interface PixelBox {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/**
 * Runs in the page. Clones the root of the slide numbered `slide` (one-based) in the stage
 * canvas into a fixed box of the
 * canvas's CSS size at the canvas position, hides the canvas, and returns the boxes of the
 * clone's text outside `.slab-stage` and `.decor`, clipped to the viewport. Outside the canvas
 * the theme hides the inert steps, so the clone shows the current step only.
 */
export function mountSlideClone(slide: number): PixelBox[] {
  const canvas = document.querySelector<HTMLCanvasElement>('canvas.stage-canvas');
  const root = canvas?.querySelector<HTMLElement>(`:scope > section.page[data-slide="${slide}"]`);
  if (canvas === null || root === null || root === undefined) {
    throw new Error(`The stage canvas holds no slide ${slide}`);
  }
  const rect = canvas.getBoundingClientRect();
  const box = document.createElement('div');
  Object.assign(box.style, {
    position: 'fixed',
    left: `${rect.left}px`,
    top: `${rect.top}px`,
    width: `${rect.width}px`,
    height: `${rect.height}px`,
  });
  const clone = root.cloneNode(true);
  box.append(clone);
  canvas.before(box);
  canvas.style.visibility = 'hidden';

  const boxes: PixelBox[] = [];
  const walker = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    const parent = node.parentElement;
    if ((node.textContent ?? '').trim() === '' || parent?.closest('.slab-stage, .decor')) {
      continue;
    }
    range.selectNodeContents(node);
    for (const text of range.getClientRects()) {
      const left = Math.max(Math.floor(text.left), 0);
      const top = Math.max(Math.floor(text.top), 0);
      const right = Math.min(Math.ceil(text.right), innerWidth);
      const bottom = Math.min(Math.ceil(text.bottom), innerHeight);
      if (right > left && bottom > top) {
        boxes.push({ x: left, y: top, width: right - left, height: bottom - top });
      }
    }
  }
  return boxes;
}

/** The input of {@link compareTextMasks}. */
export interface TextMaskInput {
  /** PNG screenshots of the viewport, base64: the canvas at rest, then the slide clone. */
  readonly canvasShot: string;
  readonly domShot: string;
  readonly boxes: readonly PixelBox[];
  readonly luminance: number;
}

/** How many pixels inside the text boxes were compared, and how many of their masks differ. */
export interface TextMaskComparison {
  readonly compared: number;
  readonly differing: number;
}

/**
 * Runs in the page, which decodes the PNGs. Thresholds both screenshots at a relative
 * luminance of `input.luminance` and counts the pixels inside the union of `input.boxes`
 * whose masks differ. Self-contained, because Playwright sends the function's source alone.
 */
export async function compareTextMasks(input: TextMaskInput): Promise<TextMaskComparison> {
  // oxlint-disable-next-line unicorn/consistent-function-scoping -- the page receives this function's source alone
  const pixels = async (base64: string): Promise<ImageData> => {
    const blob = await (await fetch(`data:image/png;base64,${base64}`)).blob();
    const bitmap = await createImageBitmap(blob);
    const surface = new OffscreenCanvas(bitmap.width, bitmap.height);
    const context = surface.getContext('2d');
    if (context === null) {
      throw new Error('No 2D context');
    }
    context.drawImage(bitmap, 0, 0);
    return context.getImageData(0, 0, bitmap.width, bitmap.height);
  };
  // sRGB to linear light, and the relative luminance of WCAG 2
  // (https://www.w3.org/TR/WCAG22/#dfn-relative-luminance).
  // oxlint-disable-next-line unicorn/consistent-function-scoping -- the page receives this function's source alone
  const linear = (channel: number): number => {
    const value = channel / 255;
    return value <= 0.040_45 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  const isText = (image: ImageData, at: number): boolean =>
    0.2126 * linear(image.data[at] ?? 0) +
      0.7152 * linear(image.data[at + 1] ?? 0) +
      0.0722 * linear(image.data[at + 2] ?? 0) >
    input.luminance;

  const [canvasImage, domImage] = await Promise.all([
    pixels(input.canvasShot),
    pixels(input.domShot),
  ]);
  const { width, height } = canvasImage;
  const inside = new Uint8Array(width * height);
  for (const box of input.boxes) {
    for (let y = box.y; y < Math.min(box.y + box.height, height); y += 1) {
      inside.fill(1, y * width + box.x, y * width + Math.min(box.x + box.width, width));
    }
  }
  let compared = 0;
  let differing = 0;
  for (let index = 0; index < inside.length; index += 1) {
    if (inside[index] === 1) {
      compared += 1;
      if (isText(canvasImage, index * 4) !== isText(domImage, index * 4)) {
        differing += 1;
      }
    }
  }
  return { compared, differing };
}
