/**
 * The HTML in Canvas members that prismdeck uses, declared from the explainer's WebIDL
 * (https://github.com/WICG/html-in-canvas) as far as the browser contract tests observe them
 * on Chrome 158. TypeScript ships no declarations for the API. This file is ambient: the
 * TypeScript project includes it, and no module imports it.
 *
 * Units:
 * - element CSS px: a drawable element's border box, before CSS transforms
 * - canvas CSS px: the canvas element's CSS box
 * - canvas grid px: the canvas backing store (`canvas.width` × `canvas.height`)
 */

interface HTMLCanvasElement {
  /**
   * Reflects the `content` attribute. `'drawable'` lets the canvas draw its descendants that
   * carry the `drawable` attribute; a missing or unknown value reads back as `'fallback'`.
   * Browsers without the API return `undefined`.
   */
  content: 'fallback' | 'drawable' | undefined;
  /**
   * Fires after the rendering update in which the snapshot of a drawable descendant changed,
   * or once after `requestPaint()`. The canvas content of that update is final when it fires;
   * work submitted in the handler shows in the same composited frame as the handler's DOM
   * changes.
   */
  onpaint: ((this: HTMLCanvasElement, event: CanvasPaintEvent) => unknown) | null;
  /** Requests one `paint` event at the next rendering update, even without changes. */
  requestPaint(): void;
  /**
   * Sets where a drawable descendant is drawn, for hit testing. Until the first call the
   * descendant is not hit-testable. Chrome 158 keeps a stale per-point hit-test result after
   * the call until the DOM changes.
   */
  updateElementGeometry(element: Element, options?: UpdateElementGeometryOptions): void;
  /** The transform last set for `element`, or the identity matrix. */
  getElementTransform(element: Element): DOMMatrix;
  /**
   * The size of the element's snapshot in canvas grid px (element CSS px times canvas grid px
   * per canvas CSS px). The values can be fractional; a texture copy writes
   * `ceil(width)` × `ceil(height)` texels. Throws `InvalidStateError` "No cached paint record
   * for element." before the element's first paint and while it is painted invisible.
   */
  getElementImageDefaultSize(element: Element): { width: number; height: number };
}

/** The events of a canvas: the element events plus `paint`. */
interface HTMLCanvasElementEventMap extends HTMLElementEventMap {
  paint: CanvasPaintEvent;
}

/** Typed listeners for `paint`; the lib.dom overloads stay for every other event. */
interface HTMLCanvasElement {
  addEventListener<K extends keyof HTMLCanvasElementEventMap>(
    type: K,
    listener: (this: HTMLCanvasElement, event: HTMLCanvasElementEventMap[K]) => unknown,
    options?: boolean | AddEventListenerOptions,
  ): void;
  removeEventListener<K extends keyof HTMLCanvasElementEventMap>(
    type: K,
    listener: (this: HTMLCanvasElement, event: HTMLCanvasElementEventMap[K]) => unknown,
    options?: boolean | EventListenerOptions,
  ): void;
}

interface UpdateElementGeometryOptions {
  /** Maps element CSS px to canvas CSS px (not canvas grid px). */
  canvasTransform?: DOMMatrixInit;
}

interface CanvasPaintEvent extends Event {
  /** The drawable descendants whose snapshot changed; empty for a requested paint. */
  readonly changedElements: readonly Element[];
}

interface GPUQueue {
  /**
   * Copies the latest snapshot of a drawable descendant of a canvas into level 0 of
   * `destination.texture`, its top in row 0, at the snapshot's size in canvas grid px. The
   * texture needs `COPY_DST` and `RENDER_ATTACHMENT` usage. With `premultipliedAlpha: true`
   * each color channel is written as `round(c × a / 255)`; without it, alpha stays straight.
   * Throws `InvalidStateError` "No cached paint record for element." before the element's
   * first paint and while it is painted invisible (`visibility: hidden`, `display: none`), and
   * `TypeError` for an element that is not a drawable descendant of a canvas.
   */
  drawElementImageToTexture(
    source: { source: Element },
    destination: { texture: GPUTexture; premultipliedAlpha?: boolean },
  ): void;
}
