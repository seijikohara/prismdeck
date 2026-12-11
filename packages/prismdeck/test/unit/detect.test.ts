import {
  CANVAS_MODE_MIN_HEIGHT,
  CANVAS_MODE_MIN_WIDTH,
  chooseMode,
  detectEnvironment,
  DRAWABLE,
  supportsHtmlInCanvas,
  supportsWebgpuElements,
  UNSUPPORTED_NOTICE,
  UNSUPPORTED_README_LINK_TEXT,
  UNSUPPORTED_README_URL,
  type ModeEnvironment,
} from '../../src/runtime/detect.ts';

/** An environment that meets every condition of the canvas mode. */
const CAPABLE: ModeEnvironment = {
  htmlInCanvas: true,
  webgpu: true,
  reducedMotion: false,
  width: 1920,
  height: 1080,
};

function env(change: Partial<ModeEnvironment> = {}): ModeEnvironment {
  return { ...CAPABLE, ...change };
}

function params(search: string): URLSearchParams {
  return new URLSearchParams(search);
}

/** A document whose canvas keeps its `content` attribute as a property when `drawable` is true. */
function fakeDocument(drawable: boolean): Document {
  const document = {
    createElement: (tag: string) => {
      const attributes = new Map<string, string>();
      const element: Record<string, unknown> = {
        tagName: tag.toUpperCase(),
        setAttribute: (name: string, value: string) => attributes.set(name, value),
      };
      if (drawable) {
        Object.defineProperty(element, 'content', { get: () => attributes.get('content') ?? '' });
      }
      return element;
    },
  };
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- a stand-in for the DOM members the probe reads
  return document as unknown as Document;
}

/** A `GPUQueue` constructor whose prototype has the element upload. */
class FakeGpuQueue {
  drawElementImageToTexture(): undefined {
    return undefined;
  }
}

interface FakeWindowOptions {
  readonly secure?: boolean;
  readonly gpu?: boolean;
  readonly drawElement?: boolean;
  readonly drawable?: boolean;
  readonly reducedMotion?: boolean;
  readonly width?: number;
  readonly height?: number;
}

/** A window that offers the members the detection reads. */
function fakeWindow(options: FakeWindowOptions = {}): Window {
  const queries: string[] = [];
  const view: Record<string, unknown> = {
    isSecureContext: options.secure ?? true,
    navigator: options.gpu === false ? {} : { gpu: {} },
    document: fakeDocument(options.drawable ?? true),
    innerWidth: options.width ?? 1280,
    innerHeight: options.height ?? 800,
    queries,
    matchMedia: (query: string) => {
      queries.push(query);
      return { matches: options.reducedMotion ?? false };
    },
  };
  if (options.drawElement !== false) {
    view['GPUQueue'] = FakeGpuQueue;
  }
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- a stand-in for the DOM members the detection reads
  return view as unknown as Window;
}

test('chooses unsupported, static or canvas', () => {
  expect(chooseMode(params(''), env({ webgpu: false }))).toBe('unsupported');
  expect(chooseMode(params('mode=fallback'), env())).toBe('static');
  expect(chooseMode(params(''), env({ width: 1023 }))).toBe('static');
  expect(chooseMode(params(''), env({ height: 639 }))).toBe('static');
  expect(chooseMode(params(''), env())).toBe('canvas');
});

test('needs HTML in Canvas too, and ?mode=fallback does not lift an unsupported browser', () => {
  expect(chooseMode(params(''), env({ htmlInCanvas: false }))).toBe('unsupported');
  expect(chooseMode(params('mode=fallback'), env({ htmlInCanvas: false }))).toBe('unsupported');
  expect(chooseMode(params('mode=fallback'), env({ webgpu: false }))).toBe('unsupported');
});

test('accepts a viewport of exactly the minimum size', () => {
  expect(CANVAS_MODE_MIN_WIDTH).toBe(1024);
  expect(CANVAS_MODE_MIN_HEIGHT).toBe(640);
  expect(chooseMode(params(''), env({ width: 1024, height: 640 }))).toBe('canvas');
});

test('gives the static display under reduced motion, even with ?mode=canvas', () => {
  expect(chooseMode(params(''), env({ reducedMotion: true }))).toBe('static');
  expect(chooseMode(params('mode=canvas'), env({ reducedMotion: true }))).toBe('static');
  expect(chooseMode(params('mode=canvas'), env())).toBe('canvas');
});

test('detects HTML in Canvas by reading back the content attribute', () => {
  expect(DRAWABLE).toBe('drawable');
  expect(supportsHtmlInCanvas(fakeDocument(true))).toBe(true);
  expect(supportsHtmlInCanvas(fakeDocument(false))).toBe(false);
});

test('requires a secure context, navigator.gpu and drawElementImageToTexture', () => {
  expect(supportsWebgpuElements(fakeWindow())).toBe(true);
  expect(supportsWebgpuElements(fakeWindow({ secure: false }))).toBe(false);
  expect(supportsWebgpuElements(fakeWindow({ gpu: false }))).toBe(false);
  expect(supportsWebgpuElements(fakeWindow({ drawElement: false }))).toBe(false);
});

test('measures the environment of a window', () => {
  const view = fakeWindow({ reducedMotion: true, width: 1000, height: 700 });
  expect(detectEnvironment(view)).toEqual({
    htmlInCanvas: true,
    webgpu: true,
    reducedMotion: true,
    width: 1000,
    height: 700,
  });
  expect(Reflect.get(view, 'queries')).toEqual(['(prefers-reduced-motion: reduce)']);
  expect(detectEnvironment(fakeWindow({ drawable: false, gpu: false }))).toMatchObject({
    htmlInCanvas: false,
    webgpu: false,
  });
});

test('names the supported browsers in the unsupported notice', () => {
  expect(UNSUPPORTED_NOTICE).toBe(
    'This presentation needs a browser that supports HTML in Canvas and WebGPU, such as Chrome 157 or later.',
  );
});

test('links the unsupported notice to the README', () => {
  expect(UNSUPPORTED_README_URL).toBe('https://github.com/seijikohara/prismdeck#readme');
  expect(UNSUPPORTED_README_LINK_TEXT).toBe(
    'Read the prismdeck README for the supported browsers and the documentation',
  );
});
