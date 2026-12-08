/**
 * The choice of the rendering mode, made synchronously at start. The canvas mode draws the
 * slide DOM through HTML in Canvas into WebGPU. A browser without either gets the
 * unsupported notice. A supported browser gets the static display under `?mode=fallback`,
 * `prefers-reduced-motion: reduce` or a viewport below the canvas mode's minimum.
 */
import { parseDevParams } from './deck/params.ts';

export type RenderMode = 'unsupported' | 'static' | 'canvas';

/** What the browser offers, as far as the mode choice is concerned. */
export interface ModeEnvironment {
  /** The canvas `content` attribute reads back as `drawable` (supportsHtmlInCanvas). */
  readonly htmlInCanvas: boolean;
  /** WebGPU uploads elements (supportsWebgpuElements). */
  readonly webgpu: boolean;
  /** The viewer asked for reduced motion. */
  readonly reducedMotion: boolean;
  /** Viewport width in CSS px. */
  readonly width: number;
  /** Viewport height in CSS px. */
  readonly height: number;
}

/** Smallest viewport, in CSS px, of the canvas mode. */
export const CANVAS_MODE_MIN_WIDTH = 1024;
export const CANVAS_MODE_MIN_HEIGHT = 640;

/**
 * HTML in Canvas keyword: the value of the canvas `content` attribute that lets the canvas
 * draw its descendants, and the attribute that marks a descendant as drawn by it.
 */
export const DRAWABLE = 'drawable';

const CONTENT_ATTRIBUTE = 'content';
const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';

export const UNSUPPORTED_NOTICE =
  'This presentation needs a browser that supports HTML in Canvas and WebGPU, such as Chrome 157 or later.';

/** Target of the link under the unsupported notice: the README, readable in any browser. */
export const UNSUPPORTED_README_URL = 'https://github.com/seijikohara/prismdeck#readme';

/** Text of the link under the unsupported notice. */
export const UNSUPPORTED_README_LINK_TEXT =
  'Read the prismdeck README for the supported browsers and the documentation';

/** The mode for `env`, honoring `?mode=fallback`. */
export function chooseMode(params: URLSearchParams, env: ModeEnvironment): RenderMode {
  if (!env.htmlInCanvas || !env.webgpu) {
    return 'unsupported';
  }
  const fits = env.width >= CANVAS_MODE_MIN_WIDTH && env.height >= CANVAS_MODE_MIN_HEIGHT;
  return parseDevParams(params).forceStatic || env.reducedMotion || !fits ? 'static' : 'canvas';
}

/**
 * Whether `document` supports HTML in Canvas: a canvas's `content` property reads back
 * `drawable` after the attribute is set. Browsers without the API have no such property.
 */
export function supportsHtmlInCanvas(document: Document): boolean {
  const probe = document.createElement('canvas');
  probe.setAttribute(CONTENT_ATTRIBUTE, DRAWABLE);
  return Reflect.get(probe, CONTENT_ATTRIBUTE) === DRAWABLE;
}

/**
 * Whether WebGPU can upload elements in `view`: a secure context (WebGPU exists only
 * there), `navigator.gpu`, and `GPUQueue.prototype.drawElementImageToTexture`. Whether an
 * adapter and a device come is known only at mount.
 */
export function supportsWebgpuElements(view: Window): boolean {
  if (!view.isSecureContext || !('gpu' in view.navigator)) {
    return false;
  }
  const queue: unknown = Reflect.get(view, 'GPUQueue');
  const prototype: unknown = typeof queue === 'function' ? Reflect.get(queue, 'prototype') : null;
  return (
    typeof prototype === 'object' && prototype !== null && 'drawElementImageToTexture' in prototype
  );
}

/** The environment of `view`, measured now. */
export function detectEnvironment(view: Window): ModeEnvironment {
  return {
    htmlInCanvas: supportsHtmlInCanvas(view.document),
    webgpu: supportsWebgpuElements(view),
    reducedMotion: view.matchMedia(REDUCED_MOTION_QUERY).matches,
    width: view.innerWidth,
    height: view.innerHeight,
  };
}
