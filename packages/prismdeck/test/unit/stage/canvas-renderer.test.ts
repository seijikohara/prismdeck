// @vitest-environment happy-dom
/**
 * The canvas renderer on a fake stage backend. `createWebgpuBackend` is replaced, and the
 * parts of HTML in Canvas that happy-dom lacks are simulated: `requestPaint()` fires a `paint`
 * event in a later task, a slide put into the canvas is painted in a later task unless a test
 * paints by hand, only a painted element has a snapshot to upload, and the canvas lays out at
 * 1920×1080 CSS px. Animation frames run in later tasks, FRAME_MS apart, so a move ends within
 * a few frames. Web fonts have loaded unless a test says otherwise, and the prefetch of the
 * deck's font subsets never settles, so no thumbnail is captured. The screen-space transitions'
 * pipelines are not built unless a test says otherwise.
 */
import { makeDeck } from '../deck/decks.ts';
import {
  RANDOM_CHOICE,
  VARIANTS,
  type BackgroundChoice,
  type BackgroundId,
  type DeckData,
  type Variant,
} from '../../../src/deck-data.ts';
import { type DevParams, parseDevParams } from '../../../src/runtime/deck/params.ts';
import { DRAWABLE } from '../../../src/runtime/detect.ts';
import { toneWeight } from '../../../src/runtime/effects/matter/schedule.ts';
import type { ScreenTransitionId } from '../../../src/runtime/effects/transitions/transition.ts';
import { BackgroundMotion } from '../../../src/runtime/stage/background-motion.ts';
import { resolveBackground } from '../../../src/runtime/stage/background-variant.ts';
import { stepElements } from '../../../src/runtime/dom/slide-dom.ts';
import type {
  EffectState,
  ElementTextureStore,
  FrameRecorder,
  PassRecorder,
  StageBackend,
  Target,
} from '../../../src/runtime/stage/backend.ts';
import {
  CanvasRenderer,
  createCanvasRenderer,
  layOutFixedStage,
} from '../../../src/runtime/stage/canvas-renderer.ts';
import {
  BACKGROUND_ACCENT_MIX_MS,
  CONTEXT_RESTORE_TIMEOUT_MS,
  FIXED_STAGE_SIZE,
  GEOMETRY_VERSION_ATTRIBUTE,
} from '../../../src/runtime/stage/constants.ts';
import { FallbackRequested } from '../../../src/runtime/stage/failover-renderer.ts';
import {
  type CardDraw,
  type CardGlow,
  slideGradient,
} from '../../../src/runtime/stage/space/card-pass.ts';
import { moveEnergy } from '../../../src/runtime/stage/space/flights.ts';
import { Thumbnails } from '../../../src/runtime/stage/space/thumbnails.ts';
import { textureExtent } from '../../../src/runtime/stage/texels.ts';
import type { ViewState } from '../../../src/runtime/stage/types.ts';
import type { WebgpuBackendOptions } from '../../../src/runtime/stage/webgpu/backend.ts';

/**
 * The fake backend the mocked `createWebgpuBackend` hands out, the options it got last and how
 * many backends it has made.
 */
const made = vi.hoisted(() => ({
  backend: null as unknown,
  options: null as unknown,
  count: 0,
}));

vi.mock('../../../src/runtime/stage/webgpu/backend.ts', () => ({
  createWebgpuBackend: (_canvas: HTMLCanvasElement, options: unknown) => {
    made.options = options;
    made.count += 1;
    return Promise.resolve(made.backend);
  },
}));

/** Time between two animation frames: a move ends within a few frames. */
const FRAME_MS = 1000;
const TRANSITION_ATTRIBUTE = 'data-transition';
const LAST_TRANSITION_ATTRIBUTE = 'data-last-transition';
const PARAMS: DevParams = parseDevParams(new URLSearchParams('seed=1'));
const DECK: DeckData = makeDeck([{ steps: 2 }, {}, {}, {}]);
/** Slides of the deck whose seven page moves two renderers compare. */
const PAGE_MOVE_SLIDES = 8;

function noop(): void {}

function view(slide: number, step = 0, variant: Variant = 'keynote'): ViewState {
  return { slide, step, variant };
}

// ---------- HTML in Canvas ----------

/** Elements painted at least once: only those have a snapshot to upload. */
const painted = new Set<Element>();
/** Whether a `paint` event is being dispatched now. */
let insidePaint = false;
/** Whether a slide put into a canvas is painted in a later task. */
let autoPaint = true;
/** What each requested paint reports as changed, in order; a requested paint reports none after. */
let requestedChanges: ((canvas: HTMLCanvasElement) => Element[])[] = [];

function drawablesIn(node: ParentNode): Element[] {
  return [...node.querySelectorAll(`[${DRAWABLE}]`)];
}

/** A `paint` event on `canvas` reporting `changed`, every drawable in it by default. */
function paint(canvas: HTMLCanvasElement, changed: readonly Element[] = drawablesIn(canvas)): void {
  for (const element of changed) {
    painted.add(element);
  }
  insidePaint = true;
  try {
    canvas.dispatchEvent(Object.assign(new Event('paint'), { changedElements: changed }));
  } finally {
    insidePaint = false;
  }
}

function requestPaint(this: HTMLCanvasElement): void {
  const changes = requestedChanges.shift();
  setTimeout(() => {
    paint(this, changes?.(this) ?? []);
  }, 0);
}

/** Paints, in a later task, the drawables of each slide put into a canvas. */
const newSlides = new MutationObserver((records) => {
  for (const record of records) {
    const canvas = record.target instanceof Element ? record.target.closest('canvas') : null;
    if (!autoPaint || canvas === null) {
      continue;
    }
    const added = [...record.addedNodes].flatMap((node) =>
      node instanceof Element ? drawablesIn(node) : [],
    );
    if (added.length > 0) {
      setTimeout(() => {
        paint(
          canvas,
          added.filter((element) => element.isConnected),
        );
      }, 0);
    }
  }
});

/** The canvas's CSS size, which happy-dom does not lay out. */
const STAGE_SIZE = { clientWidth: 1920, clientHeight: 1080 };

const CANVAS_METHODS = ['requestPaint', 'updateElementGeometry'] as const;
/** The canvas methods of the current test, on every canvas. */
let requestPaintSpy = vi.fn<(this: HTMLCanvasElement) => void>();
let geometrySpy = vi.fn<HTMLCanvasElement['updateElementGeometry']>();

function setHidden(hidden: boolean): void {
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    get: () => (hidden ? 'hidden' : 'visible'),
  });
  document.dispatchEvent(new Event('visibilitychange'));
}

// ---------- Fonts ----------

/** `document.fonts` as far as the stage reads it; `settle` ends a load in progress. */
interface FakeFonts {
  status: FontFaceSetLoadStatus;
  ready: Promise<void>;
  readonly settle: () => void;
}

function installFonts(loading: boolean): FakeFonts {
  let settle: () => void = noop;
  const fonts: FakeFonts & Pick<FontFaceSet, 'load'> & Iterable<Pick<FontFace, 'family'>> = {
    status: loading ? 'loading' : 'loaded',
    ready: loading
      ? new Promise((resolve) => {
          settle = () => {
            fonts.status = 'loaded';
            resolve();
          };
        })
      : Promise.resolve(),
    settle: () => {
      settle();
    },
    // The prefetch of the deck's subsets never settles.
    load: () => new Promise(noop),
    *[Symbol.iterator]() {
      yield { family: 'Test Sans', style: 'normal', weight: '400' };
    },
  };
  Object.defineProperty(document, 'fonts', { configurable: true, value: fonts });
  return fonts;
}

/** A load of the deck's font subsets that the test settles. */
interface PrefetchLoad {
  readonly text: string;
  readonly settle: () => void;
}

/** `document.fonts` with web fonts loaded, whose prefetch loads wait for the test. */
function installPrefetchFonts(): PrefetchLoad[] {
  const loads: PrefetchLoad[] = [];
  const fonts: Pick<FontFaceSet, 'status' | 'load'> & {
    readonly ready: Promise<void>;
  } & Iterable<Pick<FontFace, 'family' | 'style' | 'weight'>> = {
    status: 'loaded',
    ready: Promise.resolve(),
    load: (_font, text = '') =>
      new Promise((resolve) => {
        loads.push({ text, settle: () => resolve([]) });
      }),
    *[Symbol.iterator]() {
      yield { family: 'Test Sans', style: 'normal', weight: '400' };
    },
  };
  Object.defineProperty(document, 'fonts', { configurable: true, value: fonts });
  return loads;
}

// ---------- Stage backend ----------

interface RecordedDraw {
  readonly kind: 'composite' | 'background' | 'slab' | 'glyph' | 'cards' | 'transition' | 'effect';
  readonly source?: unknown;
  /** The faces of the cards drawn and their transforms, copied as the draw was recorded. */
  readonly cards?: readonly CardFace[];
  /** The background's colors (colorA, colorB, spectrumMix), copied as the draw was recorded. */
  readonly colors?: readonly number[];
}

interface CardFace {
  readonly face: GPUTexture;
  readonly transform: readonly number[];
  readonly opacity: number;
  readonly glow: CardGlow;
}

interface RecordedPass {
  readonly target: Target | 'canvas';
  readonly draws: RecordedDraw[];
}

interface RecordedFrame {
  readonly passes: RecordedPass[];
  /** The progress of each effect the frame recorded (FrameRecorder.effect). */
  readonly effects: number[];
}

interface Upload {
  readonly element: Element;
  readonly insidePaint: boolean;
}

/** Whether the fake backend has built the screen-space transitions' pipelines. */
let transitionsReady = false;
/** Whether the fake backend has built the particles effect's pipelines. */
let effectsReady = false;
/** The build of the fake backend's card pipelines while it runs; null once they are built. */
let cardsBuild: PromiseWithResolvers<void> | null = null;

/** A copy of `draw` as it is now: the stage writes its records of draws again each frame. */
function copyDraw(draw: CardDraw): CardDraw {
  const glow = { strength: draw.glow.strength, gradient: draw.glow.gradient };
  if (draw.kind === 'back') {
    return { kind: 'back', view: draw.view, box: draw.box, strength: draw.strength, glow };
  }
  return {
    kind: 'face',
    face: draw.face,
    view: draw.view,
    box: draw.box,
    opacity: draw.opacity,
    glow,
    mask: draw.mask,
  };
}

/** A pass recorder that notes each draw of `pass`. */
function passRecorder(pass: RecordedPass): PassRecorder {
  return {
    composite(source) {
      pass.draws.push({ kind: 'composite', source });
    },
    background(_timeMs, accent) {
      pass.draws.push({
        kind: 'background',
        source: accent,
        colors: [...accent.colorA, ...accent.colorB, accent.spectrumMix],
      });
    },
    slab() {
      pass.draws.push({ kind: 'slab' });
    },
    glyph() {
      pass.draws.push({ kind: 'glyph' });
    },
    cards(draws) {
      pass.draws.push({
        kind: 'cards',
        // Copied: the stage refills one array of draws, and its records, frame after frame.
        source: draws.map(copyDraw),
        cards: draws.flatMap((draw) =>
          draw.kind === 'face'
            ? [
                {
                  face: draw.face,
                  transform: [...draw.view.transform],
                  opacity: draw.opacity,
                  glow: { ...draw.glow },
                },
              ]
            : [],
        ),
      });
    },
    transition(id, uniforms) {
      pass.draws.push({ kind: 'transition', source: { id, progress: uniforms[0] } });
    },
    effect(tone, draws) {
      pass.draws.push({ kind: 'effect', source: { tone, draws: draws.map(copyDraw) } });
    },
  };
}

/** A frame recorder that notes each pass of `frame`. */
function frameRecorder(frame: RecordedFrame): FrameRecorder {
  return {
    pass(target, _load, draw) {
      const pass: RecordedPass = { target, draws: [] };
      frame.passes.push(pass);
      draw(passRecorder(pass));
    },
    generateMips: noop,
    fadeBleed: noop,
    effect(t) {
      frame.effects.push(t);
    },
  };
}

/**
 * A stage backend that records each frame's passes and draws, and each upload. An element
 * texture carries its element, so a test can tell which step a composite drew.
 */
function fakeBackend() {
  const frames: RecordedFrame[] = [];
  /** The count of frames recorded as each `prepareCards` ran. */
  const readied: number[] = [];
  const uploads: Upload[] = [];
  const shown = new Set<Element>();
  const textures = new WeakMap<Element, GPUTexture>();
  const lostCallbacks: (() => void)[] = [];
  function textureOf(element: Element): GPUTexture {
    let texture = textures.get(element);
    if (texture === undefined) {
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- a tag, never drawn
      texture = { element } as unknown as GPUTexture;
      textures.set(element, texture);
    }
    return texture;
  }
  const store: ElementTextureStore = {
    upload(element) {
      uploads.push({ element, insidePaint });
      if (!painted.has(element)) {
        return false;
      }
      shown.add(element);
      return true;
    },
    snapshot(element) {
      return shown.has(element)
        ? {
            texture: textureOf(element),
            extent: textureExtent({ width: 1920, height: 1080 }),
            version: 1,
          }
        : null;
    },
    release(element) {
      shown.delete(element);
    },
    reset() {
      shown.clear();
    },
  };
  const backend = {
    ready: Promise.resolve(),
    store,
    createTarget: vi.fn<(size: { readonly width: number; readonly height: number }) => Target>(
      (size) =>
        // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- a tag, never drawn
        ({ texture: { label: 'target' } as unknown as GPUTexture, ...size }),
    ),
    deleteTarget: vi.fn<(target: Target) => void>(),
    setBackground: vi.fn<(background: BackgroundId) => void>(),
    setCardCount: vi.fn<(cards: number) => void>(),
    transitionReady: vi.fn<(id: ScreenTransitionId) => boolean>(() => transitionsReady),
    cardsReady: vi.fn<() => boolean>(() => cardsBuild === null),
    cardsBuilt: vi.fn<() => Promise<void>>(() => cardsBuild?.promise ?? Promise.resolve()),
    prepareTransition: vi.fn<(from: Target, to: Target) => void>(),
    /** Notes the frames recorded so far as it readies `faces`. */
    prepareCards: vi.fn<(faces: readonly Target[]) => void>(() => {
      readied.push(frames.length);
    }),
    effects: {
      ready: vi.fn<(id: 'particles') => boolean>(() => effectsReady),
      prepare: vi.fn<(state: EffectState) => void>(),
      release: vi.fn<() => void>(),
      free: vi.fn<() => void>(),
    },
    frame(record: (frame: FrameRecorder) => void) {
      const frame: RecordedFrame = { passes: [], effects: [] };
      frames.push(frame);
      record(frameRecorder(frame));
    },
    onLost(callback: () => void) {
      lostCallbacks.push(callback);
    },
    onError: noop,
    restore: vi.fn<() => Promise<boolean>>(() => new Promise<boolean>(noop)),
    dispose: vi.fn<() => void>(),
  } satisfies StageBackend;
  return {
    backend,
    frames,
    readied,
    uploads,
    /** Loses the device: the store forgets its textures and the stage hears of it. */
    lose(): void {
      shown.clear();
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- what the stage passed
      (made.options as WebgpuBackendOptions).onLost();
      for (const callback of lostCallbacks) {
        callback();
      }
    },
  };
}

type FakeBackend = ReturnType<typeof fakeBackend>;

/**
 * The view the last frame drew at rest, from the step it composited into the canvas; null
 * without one.
 */
function lastFrameView(backend: FakeBackend): ViewState | null {
  return passView(backend.frames.at(-1)?.passes.find((pass) => pass.target === 'canvas'));
}

/** The view `pass` drew, from the step it composited; null without one. */
function passView(pass: RecordedPass | undefined): ViewState | null {
  for (const draw of pass?.draws ?? []) {
    const element: unknown =
      draw.kind === 'composite' ? Reflect.get(Object(draw.source), 'element') : null;
    const root =
      element instanceof HTMLElement ? element.closest<HTMLElement>('section.page') : null;
    if (element instanceof HTMLElement && root !== null) {
      return {
        slide: Number(root.dataset.slide) - 1,
        step: stepElements(root).indexOf(element),
        variant: VARIANTS.find((variant) => variant === root.dataset.layout) ?? 'keynote',
      };
    }
  }
  return null;
}

/** Whether a frame drew cards in perspective, as a move does. */
function drewCards(frame: RecordedFrame): boolean {
  return frame.passes.some((pass) => pass.draws.some((draw) => draw.kind === 'cards'));
}

/** Whether a frame drew a screen-space transition. */
function drewTransition(frame: RecordedFrame): boolean {
  return frame.passes.some((pass) => pass.draws.some((draw) => draw.kind === 'transition'));
}

// ---------- Mounting ----------

const cleanups: (() => void)[] = [];

interface StageOptions {
  readonly deck?: DeckData;
  readonly params?: Partial<DevParams>;
}

/** A renderer on a fake backend, not mounted yet. */
function stage(options: StageOptions = {}) {
  const backend = fakeBackend();
  made.backend = backend.backend;
  const root = document.createElement('div');
  document.body.append(root);
  const fail = vi.fn<(error: unknown) => void>();
  const renderer = new CanvasRenderer({
    deck: options.deck ?? DECK,
    root,
    view: window,
    params: { ...PARAMS, ...options.params },
    fail,
  });
  cleanups.push(() => {
    renderer.dispose();
  });
  return { renderer, root, fail, backend };
}

function canvasIn(root: HTMLElement): HTMLCanvasElement {
  const canvas = root.querySelector('canvas');
  if (canvas === null) {
    throw new Error('the stage canvas is missing');
  }
  return canvas;
}

/** A renderer mounted on `at`. */
async function mounted(options: StageOptions & { readonly at?: ViewState } = {}) {
  const staged = stage(options);
  await staged.renderer.mount(options.at ?? view(0));
  return { ...staged, canvas: canvasIn(staged.root) };
}

/** Lets `count` tasks run. */
async function tasks(count: number): Promise<void> {
  for (let turn = 0; turn < count; turn += 1) {
    // oxlint-disable-next-line no-await-in-loop -- each turn lets one round of tasks run
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
}

/** Lets `count` rounds of microtasks run, and no task. */
async function microtasks(count: number): Promise<void> {
  for (let turn = 0; turn < count; turn += 1) {
    // oxlint-disable-next-line no-await-in-loop -- each turn lets one round of microtasks run
    await Promise.resolve();
  }
}

/** Resolves with `promise`, or rejects after `ms`. */
function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return Promise.race([
    promise,
    new Promise<never>((_, reject) => {
      setTimeout(() => {
        reject(new Error(`timed out after ${ms} ms`));
      }, ms);
    }),
  ]);
}

beforeEach(() => {
  painted.clear();
  autoPaint = true;
  transitionsReady = false;
  effectsReady = false;
  cardsBuild = null;
  requestedChanges = [];
  installFonts(false);
  requestPaintSpy = vi.fn<(this: HTMLCanvasElement) => void>(requestPaint);
  geometrySpy = vi.fn<HTMLCanvasElement['updateElementGeometry']>();
  const methods: Record<(typeof CANVAS_METHODS)[number], unknown> = {
    requestPaint: requestPaintSpy,
    updateElementGeometry: geometrySpy,
  };
  for (const name of CANVAS_METHODS) {
    Object.defineProperty(HTMLCanvasElement.prototype, name, {
      configurable: true,
      writable: true,
      value: methods[name],
    });
  }
  for (const [name, value] of Object.entries(STAGE_SIZE)) {
    Object.defineProperty(HTMLCanvasElement.prototype, name, {
      configurable: true,
      get: () => value,
    });
  }
  let clock = performance.now();
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) =>
    setTimeout(() => {
      clock += FRAME_MS;
      callback(clock);
    }, 0),
  );
  vi.stubGlobal('cancelAnimationFrame', (handle: number) => {
    clearTimeout(handle);
  });
  newSlides.observe(document.body, { childList: true, subtree: true });
});

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) {
    cleanup();
  }
  newSlides.disconnect();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  for (const name of [...CANVAS_METHODS, ...Object.keys(STAGE_SIZE)]) {
    Reflect.deleteProperty(HTMLCanvasElement.prototype, name);
  }
  for (const name of ['fonts', 'hidden', 'visibilityState']) {
    Reflect.deleteProperty(document, name);
  }
  document.body.replaceChildren();
});

// ---------- Tests ----------

test('the first slide shows after its elements are painted, uploaded and fonts are ready', async () => {
  autoPaint = false;
  const fonts = installFonts(true);
  const { renderer, root, backend } = stage();
  let shown = false;
  const mounting = renderer.mount(view(0)).then(() => {
    shown = true;
  });
  const canvas = await vi.waitFor(() => {
    const found = canvasIn(root);
    expect(found.querySelector('section.page')).not.toBeNull();
    return found;
  });
  await tasks(3);
  expect(backend.uploads).toEqual([]);
  expect(lastFrameView(backend)).toBeNull();

  paint(canvas);
  expect(backend.uploads.map(({ element }) => element)).toEqual(drawablesIn(canvas));
  await tasks(3);
  expect(shown).toBe(false);
  expect(lastFrameView(backend)).toBeNull();

  fonts.settle();
  await mounting;
  expect(lastFrameView(backend)).toEqual(view(0));
});

test('uploads only on paint and bumps data-geometry-version after updateElementGeometry', async () => {
  const { canvas, backend } = await mounted();
  const before = backend.uploads.length;
  const framesBefore = backend.frames.length;
  await vi.waitFor(() => {
    expect(backend.frames.length).toBeGreaterThan(framesBefore + 2);
  });
  expect(backend.uploads).toHaveLength(before);
  expect(backend.uploads.every((upload) => upload.insidePaint)).toBe(true);

  const geometry = geometrySpy;
  geometry.mockClear();
  const setAttribute = vi.spyOn(canvas, 'setAttribute');
  const version = Number(canvas.getAttribute(GEOMETRY_VERSION_ATTRIBUTE));
  const slide = canvas.querySelector<HTMLElement>('section.page');
  const steps = slide === null ? [] : stepElements(slide);
  paint(canvas, steps.slice(0, 1));

  expect(backend.uploads.slice(before).map(({ element }) => element)).toEqual(steps.slice(0, 1));
  expect(geometry.mock.calls.map(([element]) => element)).toEqual(steps);
  expect(Number(canvas.getAttribute(GEOMETRY_VERSION_ATTRIBUTE))).toBe(version + 1);
  const bump = setAttribute.mock.calls.findIndex(([name]) => name === GEOMETRY_VERSION_ATTRIBUTE);
  expect(Math.max(...geometry.mock.invocationCallOrder)).toBeLessThan(
    setAttribute.mock.invocationCallOrder[bump] ?? 0,
  );
});

test('repeats requestPaint until a paint has no changed elements', async () => {
  // Two subsets of a split font arrive after `fonts.ready`, each repainting every drawable.
  requestedChanges = [drawablesIn, drawablesIn];
  const { canvas } = await mounted();
  expect(requestPaintSpy).toHaveBeenCalledTimes(3);
  expect(requestPaintSpy.mock.contexts).toEqual([canvas, canvas, canvas]);
});

test('a step change flies step-descend; a variant change flies card-flip; a move into an end slide flies grand-tour', async () => {
  const deck = makeDeck([{ steps: 2 }, {}, { layout: 'end' }]);
  const { renderer, canvas, backend } = await mounted({ deck });

  await renderer.show(view(0, 1), 'step');
  expect(canvas.getAttribute(LAST_TRANSITION_ATTRIBUTE)).toBe('step-descend');
  expect(lastFrameView(backend)).toEqual(view(0, 1));

  await renderer.show(view(0, 1, 'monolith'), 'variant');
  expect(canvas.getAttribute(LAST_TRANSITION_ATTRIBUTE)).toBe('card-flip');
  expect(lastFrameView(backend)).toEqual(view(0, 1, 'monolith'));

  const framesBefore = backend.frames.length;
  await renderer.show(view(2, 0, 'monolith'), 'page');
  expect(canvas.getAttribute(LAST_TRANSITION_ATTRIBUTE)).toBe('grand-tour');
  expect(canvas.hasAttribute(TRANSITION_ATTRIBUTE)).toBe(false);
  expect(backend.frames.slice(framesBefore).some(drewCards)).toBe(true);
  expect(lastFrameView(backend)).toEqual(view(2, 0, 'monolith'));
});

test('a jump to a neighbor slide uses the destination slide effect; ← and → use the later slide effect', async () => {
  const deck = makeDeck([{ effect: 'neon-burn' }, { effect: 'page-curl' }, {}]);
  const { renderer, canvas } = await mounted({ deck, at: view(1) });

  await renderer.show(view(0), 'jump');
  expect(canvas.getAttribute(LAST_TRANSITION_ATTRIBUTE)).toBe('neon-burn');
  await renderer.show(view(1), 'page');
  expect(canvas.getAttribute(LAST_TRANSITION_ATTRIBUTE)).toBe('page-curl');
  await renderer.show(view(0), 'page');
  expect(canvas.getAttribute(LAST_TRANSITION_ATTRIBUTE)).toBe('page-curl');
});

test('leaving the overview toward a neighbor slide flies overview-leave to that card', async () => {
  const { renderer, canvas, backend } = await mounted({ at: view(2) });

  await renderer.setOverview(true);
  expect(canvas.getAttribute(LAST_TRANSITION_ATTRIBUTE)).toBe('overview-enter');
  expect(lastFrameView(backend)).toBeNull();

  await renderer.setOverview(false, view(3));
  expect(canvas.getAttribute(LAST_TRANSITION_ATTRIBUTE)).toBe('overview-leave');
  expect(canvas.hasAttribute(TRANSITION_ATTRIBUTE)).toBe(false);
  expect(lastFrameView(backend)).toEqual(view(3));
});

/** The pointer input that moves over or hovers an element. */
const HOVER_EVENTS = [
  'pointermove',
  'pointerover',
  'mouseover',
  'mousemove',
  'pointerenter',
  'mouseenter',
  'pointerout',
  'mouseout',
  'pointerleave',
  'mouseleave',
] as const;

/** Whether a hover event of `type` bubbles: the enter and leave events do not. */
function bubbles(type: (typeof HOVER_EVENTS)[number]): boolean {
  return !type.endsWith('enter') && !type.endsWith('leave');
}

/** A link on the first step card of the slide shown, and the hover events that reach it. */
function hoverProbe(canvas: HTMLCanvasElement) {
  const step = canvas.querySelector('section.page .step');
  if (step === null) {
    throw new Error('the slide shows no step card');
  }
  const link = canvas.ownerDocument.createElement('a');
  link.href = '#/1';
  step.append(link);
  const reached: string[] = [];
  for (const type of HOVER_EVENTS) {
    link.addEventListener(type, () => reached.push(type));
  }
  /** Moves the pointer over the link to `(clientX, clientY)`. */
  const hover = (clientX: number, clientY: number): void => {
    for (const type of HOVER_EVENTS) {
      const init = { bubbles: bubbles(type), cancelable: true, clientX, clientY };
      link.dispatchEvent(
        type.startsWith('pointer') ? new PointerEvent(type, init) : new MouseEvent(type, init),
      );
    }
  };
  return { reached, hover };
}

test('pointer moves, hovers, enters and leaves reach no slide in the overview or during a move; the background follows the pointer', async () => {
  const { renderer, canvas } = await mounted();
  const pointTo = vi.spyOn(BackgroundMotion.prototype, 'pointTo');
  const probe = hoverProbe(canvas);
  probe.hover(0, 0);
  expect(probe.reached).toEqual([...HOVER_EVENTS]);

  await renderer.setOverview(true);
  probe.reached.length = 0;
  probe.hover(window.innerWidth / 4, window.innerHeight / 2);
  expect(probe.reached).toEqual([]);
  expect(pointTo).toHaveBeenLastCalledWith({ x: 0.25, y: 0.5 });
  await renderer.setOverview(false);

  // The pointer moves as the next move starts.
  const started = new MutationObserver(() => {
    if (canvas.hasAttribute(TRANSITION_ATTRIBUTE)) {
      started.disconnect();
      probe.hover(window.innerWidth / 2, window.innerHeight / 4);
    }
  });
  started.observe(canvas, { attributes: true, attributeFilter: [TRANSITION_ATTRIBUTE] });
  await renderer.show(view(1), 'page');
  expect(pointTo).toHaveBeenLastCalledWith({ x: 0.5, y: 0.25 });
  expect(probe.reached).toEqual([]);
});

test('a move whose pipeline is not built flies the swoop camera instead', async () => {
  const { renderer, canvas, backend } = await mounted({ params: { transition: 'neon-burn' } });
  const framesBefore = backend.frames.length;
  await renderer.show(view(1), 'page');
  expect(canvas.getAttribute(LAST_TRANSITION_ATTRIBUTE)).toBe('neon-burn');
  const frames = backend.frames.slice(framesBefore);
  expect(frames.some(drewTransition)).toBe(false);
  expect(backend.backend.prepareTransition).not.toHaveBeenCalled();
  // The camera flies: the card left, which the move's first frame draws alone, lands
  // elsewhere on the screen from frame to frame.
  const faces = frames
    .flatMap((frame) => frame.passes.flatMap((pass) => pass.draws))
    .flatMap((draw) => draw.cards ?? []);
  const left = faces.filter(({ face }) => face === faces[0]?.face);
  expect(left.length).toBeGreaterThan(1);
  expect(new Set(left.map(({ transform }) => transform.join())).size).toBeGreaterThan(1);
  expect(lastFrameView(backend)).toEqual(view(1));
});

test('a screen-space move draws both views over the live background and mixes them on the canvas', async () => {
  transitionsReady = true;
  const { renderer, canvas, backend } = await mounted({
    params: { transition: 'glitch-slit', freeze: 0.5 },
  });
  const done = renderer.show(view(2), 'page');
  await vi.waitFor(() => {
    expect(backend.frames.filter(drewTransition).length).toBeGreaterThan(2);
  });
  const { createTarget, prepareTransition } = backend.backend;
  const targetsMade = createTarget.mock.calls.length;
  const moveFrames = backend.frames.filter(drewTransition).length;
  await vi.waitFor(() => {
    expect(backend.frames.filter(drewTransition).length).toBeGreaterThan(moveFrames + 2);
  });
  // Frames make no targets and ready nothing: the move readied its two views as it started.
  expect(createTarget.mock.calls.length).toBe(targetsMade);
  expect(prepareTransition).toHaveBeenCalledTimes(1);
  const [from, to] = prepareTransition.mock.calls[0] ?? [];

  const frame = backend.frames.findLast(drewTransition);
  const passes = frame?.passes ?? [];
  const [background, fromView, backgroundAgain, toView, onCanvas] = passes;
  expect(passes).toHaveLength(5);
  expect(background?.draws.map(({ kind }) => kind)).toEqual(['background']);
  expect(backgroundAgain?.target).toBe(background?.target);
  expect(fromView?.target).toBe(from);
  expect(fromView?.draws[0]).toEqual({ kind: 'composite', source: background?.target });
  expect(passView(fromView)).toEqual(view(0));
  expect(toView?.target).toBe(to);
  expect(passView(toView)).toEqual(view(2));
  expect(onCanvas?.target).toBe('canvas');
  expect(onCanvas?.draws).toEqual([
    { kind: 'transition', source: { id: 'glitch-slit', progress: 0.5 } },
  ]);
  expect(backend.frames.some(drewCards)).toBe(false);
  expect(canvas.getAttribute(TRANSITION_ATTRIBUTE)).toBe('glitch-slit');

  // The move ends on its destination, at rest.
  setHidden(true);
  await done;
  expect(canvas.hasAttribute(TRANSITION_ATTRIBUTE)).toBe(false);
  expect(lastFrameView(backend)).toEqual(view(2));
});

/** Whether a frame drew its cards among an effect layer. */
function drewEffect(frame: RecordedFrame): boolean {
  return frame.passes.some((pass) => pass.draws.some((draw) => draw.kind === 'effect'));
}

test('a particles move prepares its effect before its first frame and draws the cards among its layer', async () => {
  effectsReady = true;
  const { renderer, canvas, backend } = await mounted({
    params: { transition: 'particles', freeze: 0.5 },
  });
  const done = renderer.show(view(2), 'page');
  await vi.waitFor(() => {
    expect(backend.frames.filter(drewEffect).length).toBeGreaterThan(2);
  });
  const { createTarget, effects } = backend.backend;
  expect(effects.prepare).toHaveBeenCalledTimes(1);
  const [state] = effects.prepare.mock.calls[0] ?? [];
  expect(state?.id).toBe('particles');
  // The camera is the move's: its own pose at both ends.
  expect(state?.camera(0)).toBe(state?.fromPose);
  expect(state?.camera(1)).toBe(state?.toPose);
  const prepared = backend.frames.findIndex(drewEffect);
  // The frame before the move's first composed both cards for the preparation.
  expect(backend.frames[prepared - 1]?.passes.map(({ target }) => target)).toEqual([
    state?.from,
    state?.to,
  ]);
  const targetsMade = createTarget.mock.calls.length;
  const moveFrames = backend.frames.filter(drewEffect).length;
  await vi.waitFor(() => {
    expect(backend.frames.filter(drewEffect).length).toBeGreaterThan(moveFrames + 2);
  });
  expect(createTarget.mock.calls.length).toBe(targetsMade);
  expect(effects.prepare).toHaveBeenCalledTimes(1);

  const frame = backend.frames.findLast(drewEffect);
  expect(frame?.effects).toEqual([0.5]);
  const onCanvas = frame?.passes.find(({ target }) => target === 'canvas');
  const drawn = onCanvas?.draws.find(({ kind }) => kind === 'effect')?.source;
  expect(Reflect.get(Object(drawn), 'tone')).toBe(toneWeight(0.5));
  const draws: unknown = Reflect.get(Object(drawn), 'draws');
  const masks = Array.isArray(draws) ? draws.map((draw) => Reflect.get(Object(draw), 'mask')) : [];
  expect(masks).toContain('from');
  expect(masks).toContain('to');
  expect(backend.frames.some(drewCards)).toBe(false);

  setHidden(true);
  await done;
  expect(effects.release).toHaveBeenCalledTimes(1);
  expect(canvas.hasAttribute(TRANSITION_ATTRIBUTE)).toBe(false);
  expect(lastFrameView(backend)).toEqual(view(2));
});

test('a hidden tab ends the particles move and frees the effect’s storage, which the next move prepares anew', async () => {
  effectsReady = true;
  const { renderer, backend } = await mounted({
    params: { transition: 'particles', freeze: 0.5 },
  });
  const { effects } = backend.backend;
  const done = renderer.show(view(2), 'page');
  await vi.waitFor(() => {
    expect(backend.frames.filter(drewEffect).length).toBeGreaterThan(0);
  });
  expect(effects.free).not.toHaveBeenCalled();
  setHidden(true);
  await done;
  expect(effects.release).toHaveBeenCalledTimes(1);
  expect(effects.free).toHaveBeenCalledTimes(1);
  // Freed once no frame draws the move any more.
  const [released = 0] = effects.release.mock.invocationCallOrder;
  const [freed = 0] = effects.free.mock.invocationCallOrder;
  expect(freed).toBeGreaterThan(released);

  setHidden(false);
  expect(effects.free).toHaveBeenCalledTimes(1);
  const next = renderer.show(view(1), 'page');
  await vi.waitFor(() => {
    expect(effects.prepare).toHaveBeenCalledTimes(2);
  });
  setHidden(true);
  await next;
});

test('a particles move whose effect is not ready flies the plain swoop camera', async () => {
  const { renderer, backend } = await mounted({ params: { transition: 'particles' } });
  const framesBefore = backend.frames.length;
  await renderer.show(view(1), 'page');
  const frames = backend.frames.slice(framesBefore);
  expect(backend.backend.effects.prepare).not.toHaveBeenCalled();
  expect(frames.some(drewEffect)).toBe(false);
  expect(frames.some(drewCards)).toBe(true);
  expect(frames.every((frame) => frame.effects.length === 0)).toBe(true);
  expect(lastFrameView(backend)).toEqual(view(1));
});

/** The faces the cards of `frame` drew, among an effect layer or not. */
function facesDrawn(frame: RecordedFrame): unknown[] {
  return frame.passes
    .flatMap((pass) => pass.draws)
    .flatMap((draw) => {
      if (draw.kind === 'cards') {
        return (draw.cards ?? []).map(({ face }) => face);
      }
      const draws: unknown =
        draw.kind === 'effect' ? Reflect.get(Object(draw.source), 'draws') : [];
      return Array.isArray(draws) ? draws.map((each) => Reflect.get(Object(each), 'face')) : [];
    })
    .filter((face) => face !== undefined);
}

test.each([
  ['a camera move', false, { transition: 'neon-burn' }],
  ['a particles move', true, { transition: 'particles' }],
] as const)(
  '%s draws the faces of its live cards from targets readied as they were made, before its first frame',
  async (_, effects, params) => {
    effectsReady = effects;
    const { renderer, backend } = await mounted({ params });
    const { prepareCards } = backend.backend;
    for (const [move, to] of [view(0, 1), view(2)].entries()) {
      const before = backend.frames.length;
      // oxlint-disable-next-line no-await-in-loop -- one move after the other
      await renderer.show(to, move === 0 ? 'step' : 'page');
      // The live cards' targets keep their size: made and readied once, for both moves.
      expect(prepareCards).toHaveBeenCalledTimes(1);
      const faces = new Set<unknown>(
        (prepareCards.mock.calls[0]?.[0] ?? []).map(({ texture }) => texture),
      );
      const drawing = backend.frames.slice(before).filter((frame) => facesDrawn(frame).length > 0);
      expect(drawing.length).toBeGreaterThan(0);
      expect(drawing.flatMap(facesDrawn).every((face) => faces.has(face))).toBe(true);
      // Readied outside the frames, before the first that draws a card.
      expect(backend.readied[0]).toBeLessThanOrEqual(backend.frames.indexOf(drawing[0]!));
    }
  },
);

test('the first slide shows while the cards’ pipelines build; the first move and the thumbnails wait for them', async () => {
  const build = Promise.withResolvers<void>();
  cardsBuild = build;
  const loads = installPrefetchFonts();
  const { renderer, backend, canvas } = await mounted();
  // The first slide showed without the cards' pipelines.
  expect(lastFrameView(backend)).toEqual(view(0));
  await vi.waitFor(() => {
    expect(loads).toHaveLength(1);
  });
  loads[0]?.settle();
  // Captures would start CAPTURE_GAP_MS after the prefetch ends; none starts while they build.
  await new Promise((resolve) => setTimeout(resolve, 300));
  expect(canvas.querySelector('.thumbnail-shelf')).toBeNull();
  expect(canvas.getAttribute('data-thumbnails')).toMatch(/^0\//);

  let shown = false;
  const showing = renderer.show(view(1), 'page').then(() => {
    shown = true;
  });
  const framesBefore = backend.frames.length;
  await tasks(10);
  expect(shown).toBe(false);
  expect(canvas.hasAttribute(TRANSITION_ATTRIBUTE)).toBe(false);
  expect(backend.frames.slice(framesBefore).some(drewCards)).toBe(false);

  cardsBuild = null;
  build.resolve();
  await showing;
  expect(lastFrameView(backend)).toEqual(view(1));
  expect(backend.frames.slice(framesBefore).some(drewCards)).toBe(true);
  await vi.waitFor(
    () => {
      expect(canvas.getAttribute('data-thumbnails')).not.toMatch(/^0\//);
    },
    { timeout: 3000 },
  );
});

/** How long the stage waits for the cards' pipelines before it moves without them. */
const CARD_PIPELINES_TIMEOUT_MS = 5000;
/** Turns of FRAME_MS of fake time that the move into the overview takes at most. */
const ENTER_TURNS = 50;

/** The passes of `frames` that composed a card into a target: a slide drawn off the canvas. */
function cardCompositions(frames: readonly RecordedFrame[]): RecordedPass[] {
  return frames.flatMap((frame) =>
    frame.passes.filter((pass) => pass.target !== 'canvas' && passView(pass) !== null),
  );
}

test('the overview composes its card again once the cards’ pipelines are built after the wait ran out', async () => {
  const build = Promise.withResolvers<void>();
  cardsBuild = build;
  const { renderer, backend } = await mounted();
  vi.useFakeTimers();
  let entered = false;
  void renderer.setOverview(true).then(() => {
    entered = true;
  });
  await vi.advanceTimersByTimeAsync(CARD_PIPELINES_TIMEOUT_MS);
  for (let turn = 0; turn < ENTER_TURNS; turn += 1) {
    if (entered) {
      break;
    }
    // oxlint-disable-next-line no-await-in-loop -- each turn runs the frames of FRAME_MS
    await vi.advanceTimersByTimeAsync(FRAME_MS);
  }
  expect(entered).toBe(true);
  // At rest in the overview, the card composed in the first frame is kept.
  const atRest = backend.frames.length;
  await vi.advanceTimersByTimeAsync(10 * FRAME_MS);
  expect(backend.frames.length).toBeGreaterThan(atRest);
  expect(cardCompositions(backend.frames.slice(atRest))).toEqual([]);

  cardsBuild = null;
  build.resolve();
  const built = backend.frames.length;
  await vi.advanceTimersByTimeAsync(10 * FRAME_MS);
  expect(cardCompositions(backend.frames.slice(built))).toHaveLength(1);
});

/**
 * Replaces ResizeObserver with one whose callbacks the test calls, and returns what reports a
 * device-pixel content box of `ratio` times the stage's CSS size to every observer, as Chrome
 * does for a new device pixel ratio.
 */
function installResizeObserver(): (ratio: number) => void {
  const callbacks: ResizeObserverCallback[] = [];
  class FakeResizeObserver {
    constructor(callback: ResizeObserverCallback) {
      callbacks.push(callback);
    }
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  }
  vi.stubGlobal('ResizeObserver', FakeResizeObserver);
  return (ratio) => {
    const width = STAGE_SIZE.clientWidth;
    const height = STAGE_SIZE.clientHeight;
    const entry = {
      contentBoxSize: [{ inlineSize: width, blockSize: height }],
      devicePixelContentBoxSize: [{ inlineSize: width * ratio, blockSize: height * ratio }],
    };
    for (const callback of callbacks) {
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the members the stage reads
      callback([entry as unknown as ResizeObserverEntry], {} as ResizeObserver);
    }
  };
}

test('the overview after a change of size draws the faces of new targets readied as they were made', async () => {
  const resize = installResizeObserver();
  const { renderer, backend } = await mounted();
  await renderer.setOverview(true);
  const { prepareCards, createTarget } = backend.backend;
  const readiedBefore = prepareCards.mock.calls.length;
  // A new device pixel ratio: the live cards' targets change size in the next overview frame.
  resize(2);
  const before = backend.frames.length;
  await vi.waitFor(() => {
    expect(backend.frames.length).toBeGreaterThan(before + 1);
  });
  const targets: Target[] = createTarget.mock.results.map((result) => result.value);
  expect(prepareCards.mock.calls.length).toBeGreaterThan(readiedBefore);
  const readied = new Set(prepareCards.mock.calls.flatMap(([faces]) => faces));
  const drawnFaces = new Set(backend.frames.slice(before).flatMap(facesDrawn));
  const liveTargets = targets.filter((target) => drawnFaces.has(target.texture));
  expect(liveTargets.length).toBeGreaterThan(0);
  expect(liveTargets.every((target) => readied.has(target))).toBe(true);
});

test('the live cards of a move glow with their slides’ gradients at the move’s energy', async () => {
  // Slide 2 has an accent pair of its own, so the two cards glow differently.
  const base = makeDeck([{}, {}, {}]);
  const [, , third] = base.slides;
  if (third === undefined) {
    throw new Error('the deck has three slides');
  }
  const deck: DeckData = {
    ...base,
    slides: base.slides.with(2, { ...third, accent: { a: '#00f0e0', b: '#c8ff00' } }),
  };
  const { renderer, backend } = await mounted({
    deck,
    params: { transition: 'neon-burn', freeze: 0.25 },
  });
  const done = renderer.show(view(2), 'page');
  await vi.waitFor(() => {
    expect(backend.frames.filter(drewCards).length).toBeGreaterThan(2);
  });
  // The slide each card target holds, from the passes that composed it.
  const slideOf = new Map<unknown, number>();
  for (const pass of backend.frames.flatMap(({ passes }) => passes)) {
    const shown = passView(pass);
    if (pass.target !== 'canvas' && shown !== null) {
      slideOf.set(pass.target.texture, shown.slide);
    }
  }
  const faces = (backend.frames.findLast(drewCards)?.passes ?? [])
    .flatMap(({ draws }) => draws)
    .flatMap((draw) => draw.cards ?? []);
  expect(faces.map(({ face }) => slideOf.get(face) ?? -1).toSorted((a, b) => a - b)).toEqual([
    0, 2,
  ]);
  // The move is held a quarter of the way, where its energy is neither 0 nor 1.
  const energy = moveEnergy('neon-burn', 0.25);
  expect(energy).toBeGreaterThan(0);
  expect(energy).toBeLessThan(1);
  for (const { face, opacity, glow } of faces) {
    const slide = deck.slides[slideOf.get(face) ?? -1];
    if (slide === undefined) {
      throw new Error('every face drawn is a card target of a slide');
    }
    expect(glow.gradient).toEqual(slideGradient(slide));
    // cardDraws fades the glow with the card.
    expect(glow.strength).toBeCloseTo(energy * opacity);
  }
  setHidden(true);
  await done;
});

test('a background blend between two slides’ colors writes the frames at rest and the frames of a move into one block', async () => {
  // Frames BLEND_FRAME_MS apart on the clock the renderer reads, so the blend spans many frames.
  const BLEND_FRAME_MS = 20;
  /** Frames at rest that run after the blend starts and before the move does. */
  const REST_FRAMES = 4;
  let clock = 0;
  vi.spyOn(window.performance, 'now').mockImplementation(() => clock);
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) =>
    setTimeout(() => {
      clock += BLEND_FRAME_MS;
      callback(clock);
    }, 0),
  );
  expect(BACKGROUND_ACCENT_MIX_MS).toBeGreaterThan(REST_FRAMES * BLEND_FRAME_MS);
  const deck = makeDeck([{ steps: 2 }, {}]);
  const [first] = deck.slides;
  if (first === undefined) {
    throw new Error('the deck has a first slide');
  }
  const { renderer, backend } = await mounted({ deck });
  // The first slide's colors show at once, though for BACKGROUND_ACCENT_MIX_MS its frames draw
  // them as a blend from themselves; those frames pass first, so the blend below starts from
  // the slide's own block.
  await tasks(BACKGROUND_ACCENT_MIX_MS / BLEND_FRAME_MS);
  // A deck update that gives the slide shown other colors swaps it in without a move, and the
  // background blends to them from the colors on screen.
  const start = backend.frames.length;
  await renderer.updateDeck(
    { ...deck, slides: deck.slides.with(0, { ...first, accent: { a: '#00f0e0', b: '#c8ff00' } }) },
    view(0),
  );
  await tasks(REST_FRAMES);
  // Within the slide shown: the move's frames draw the background's colors, not a pair of its own.
  await renderer.show(view(0, 1), 'step');
  await tasks(BACKGROUND_ACCENT_MIX_MS / BLEND_FRAME_MS);

  const drawn = backend.frames.slice(start).flatMap((frame) =>
    frame.passes
      .flatMap(({ draws }) => draws)
      .filter((draw) => draw.kind === 'background')
      .map((draw) => ({ block: draw.source, colors: draw.colors, moving: drewCards(frame) })),
  );
  const from = drawn[0]?.block;
  const to = drawn.at(-1)?.block;
  expect(from).not.toBe(to);
  const between = drawn.filter(({ block }) => block !== from && block !== to);
  // Every frame between the blend's ends draws in one block, written again each frame.
  expect(new Set(between.map(({ block }) => block)).size).toBe(1);
  expect(between.some(({ moving }) => !moving)).toBe(true);
  expect(between.some(({ moving }) => moving)).toBe(true);
  expect(new Set(between.map(({ colors }) => String(colors))).size).toBe(between.length);
});

test('a hidden document ends the running move at its destination', async () => {
  // `?freeze=` holds the move halfway until something ends it.
  const { renderer, canvas, backend } = await mounted({ params: { freeze: 0.5 } });
  const done = renderer.show(view(2), 'page');
  await vi.waitFor(() => {
    expect(canvas.getAttribute(TRANSITION_ATTRIBUTE)).not.toBeNull();
    expect(drewCards(backend.frames.at(-1) ?? { passes: [], effects: [] })).toBe(true);
  });
  setHidden(true);
  await done;
  expect(canvas.getAttribute(TRANSITION_ATTRIBUTE)).toBeNull();
  expect(lastFrameView(backend)).toEqual(view(2));
});

test('a document hidden while the next slide is prepared shows it once it is painted', async () => {
  const { renderer, canvas, backend } = await mounted();
  const done = renderer.show(view(2), 'page');
  setHidden(true);
  await done;
  expect(canvas.hasAttribute(LAST_TRANSITION_ATTRIBUTE)).toBe(false);
  await vi.waitFor(() => {
    expect(lastFrameView(backend)).toEqual(view(2));
  });
});

test('afterNextFrame resolves without waiting when the document is hidden', async () => {
  const { renderer } = await mounted();
  requestPaintSpy.mockClear();
  setHidden(true);
  await expect(withTimeout(renderer.afterNextFrameForTest(), 10)).resolves.toBeUndefined();
  expect(requestPaintSpy).not.toHaveBeenCalled();
});

/** DECK with the `background` setting `background` and the `seed` setting `seed`. */
function deckWith(background: BackgroundChoice, seed: number | null = null): DeckData {
  return { ...DECK, settings: { ...DECK.settings, background, seed } };
}

/** The background the renderer handed to the latest backend it made. */
function madeBackground(): string {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- what the stage passed
  return (made.options as WebgpuBackendOptions).background;
}

test('the backend draws the named background, else one drawn from the seed, unless ?bg= names one', async () => {
  await mounted({ deck: deckWith('bokeh') });
  expect(madeBackground()).toBe('bokeh');

  // PARAMS sets ?seed=1.
  await mounted({ deck: deckWith(RANDOM_CHOICE) });
  expect(madeBackground()).toBe(resolveBackground(RANDOM_CHOICE, 1));

  await mounted({ deck: deckWith(RANDOM_CHOICE, 2026), params: { seed: null } });
  expect(madeBackground()).toBe(resolveBackground(RANDOM_CHOICE, 2026));

  await mounted({ deck: deckWith(RANDOM_CHOICE), params: { background: 'nebula' } });
  expect(madeBackground()).toBe('nebula');
  await mounted({ deck: deckWith('bokeh'), params: { background: 'nebula' } });
  expect(madeBackground()).toBe('nebula');
});

/** The page moves a renderer of `deck` flies from slide 0 through each later slide. */
async function pageMovesOf(deck: DeckData): Promise<(string | null)[]> {
  const { renderer, canvas } = await mounted({ deck });
  const moves: (string | null)[] = [];
  for (let slide = 1; slide < deck.slides.length; slide += 1) {
    // oxlint-disable-next-line no-await-in-loop -- each move starts after the previous one
    await renderer.show(view(slide), 'page');
    moves.push(canvas.getAttribute(LAST_TRANSITION_ATTRIBUTE));
  }
  return moves;
}

test('a random background leaves the page moves of the same seed unchanged', async () => {
  // PARAMS sets ?seed=1; every slide of the deck picks its page move at random.
  const deck = makeDeck(Array.from({ length: PAGE_MOVE_SLIDES }, () => ({})));
  const named = await pageMovesOf({
    ...deck,
    settings: { ...deck.settings, background: 'aurora' },
  });
  const drawn = await pageMovesOf({
    ...deck,
    settings: { ...deck.settings, background: RANDOM_CHOICE },
  });
  expect(named).not.toContain(null);
  expect(drawn).toEqual(named);
});

test('a deck update applies a new effects pool to the next random page moves', async () => {
  // PARAMS sets ?seed=1; every slide picks its page move at random.
  const deck = makeDeck([{}, {}, {}, {}]);
  const { renderer, canvas } = await mounted({ deck });
  await renderer.updateDeck(
    { ...deck, settings: { ...deck.settings, effects: ['page-curl'] } },
    view(0),
  );

  for (const slide of [1, 2, 3]) {
    // oxlint-disable-next-line no-await-in-loop -- each move starts after the previous one
    await renderer.show(view(slide), 'page');
    expect(canvas.getAttribute(LAST_TRANSITION_ATTRIBUTE)).toBe('page-curl');
  }
});

test('a deck update passes a changed background to the backend, unless ?bg= names one', async () => {
  const { renderer, backend } = await mounted({ deck: deckWith('aurora') });
  const { setBackground } = backend.backend;
  await renderer.updateDeck(deckWith('bokeh'), view(0));
  expect(setBackground.mock.calls).toEqual([['bokeh']]);
  await renderer.updateDeck(deckWith('bokeh'), view(1));
  expect(setBackground.mock.calls).toEqual([['bokeh']]);
  // PARAMS sets ?seed=1: `random` draws from the seed of the page load.
  await renderer.updateDeck(deckWith(RANDOM_CHOICE), view(0));
  expect(setBackground.mock.calls).toEqual([['bokeh'], [resolveBackground(RANDOM_CHOICE, 1)]]);

  const named = await mounted({ deck: deckWith('aurora'), params: { background: 'nebula' } });
  await named.renderer.updateDeck(deckWith('bokeh'), view(0));
  expect(named.backend.backend.setBackground).not.toHaveBeenCalled();
});

test('the backend is made for the deck’s cards, and a deck update sets the new deck’s count', async () => {
  // Five step cards: two of the first slide, one of each other.
  const { renderer, backend } = await mounted();
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- what the stage passed
  expect((made.options as WebgpuBackendOptions).cards).toBe(5);
  const { setCardCount } = backend.backend;
  expect(setCardCount).not.toHaveBeenCalled();
  await renderer.updateDeck(makeDeck([{ steps: 3 }, { steps: 2 }, {}, {}, {}, {}]), view(0));
  expect(setCardCount.mock.calls).toEqual([[9]]);
});

test('a deck update during the font prefetch prefetches the new deck, then captures thumbnails', async () => {
  const loads = installPrefetchFonts();
  const start = vi.spyOn(Thumbnails.prototype, 'start');
  const { renderer } = await mounted();
  await vi.waitFor(() => {
    expect(loads).toHaveLength(1);
  });
  // `Q` and `z` are in no text of DECK.
  expect(loads[0]?.text).not.toMatch(/[Qz]/);

  await renderer.updateDeck({ ...DECK, title: 'Quiz deck' }, view(0));
  await vi.waitFor(() => {
    expect(loads).toHaveLength(2);
  });
  expect(loads[1]?.text).toMatch(/Q.*z/);

  // The prefetch of the old deck ends: the new deck's subsets are still on their way.
  loads[0]?.settle();
  await tasks(2);
  expect(start).not.toHaveBeenCalled();
  loads[1]?.settle();
  await vi.waitFor(() => {
    expect(start).toHaveBeenCalledTimes(1);
  });
});

test("a font prefetch that ends before the update's prefetch starts captures no thumbnails", async () => {
  const loads = installPrefetchFonts();
  const start = vi.spyOn(Thumbnails.prototype, 'start');
  const { renderer } = await mounted();
  await vi.waitFor(() => {
    expect(loads).toHaveLength(1);
  });

  // The update schedules the prefetch of the new deck in a task; the old one ends before it.
  const updating = renderer.updateDeck({ ...DECK, title: 'Quiz deck' }, view(0));
  loads[0]?.settle();
  await microtasks(20);
  expect(loads, 'the prefetch of the new deck has not started').toHaveLength(1);
  expect(start).not.toHaveBeenCalled();

  await updating;
  await vi.waitFor(() => {
    expect(loads).toHaveLength(2);
  });
  expect(start).not.toHaveBeenCalled();
  loads[1]?.settle();
  await vi.waitFor(() => {
    expect(start).toHaveBeenCalledTimes(1);
  });
});

test('a restored device makes no new backend', async () => {
  const { backend, fail } = await mounted({ deck: deckWith(RANDOM_CHOICE) });
  const count = made.count;
  const restored = Promise.withResolvers<boolean>();
  backend.backend.restore.mockImplementationOnce(() => restored.promise);
  backend.lose();
  restored.resolve(true);
  await tasks(2);
  expect(fail).not.toHaveBeenCalled();
  expect(made.count).toBe(count);
});

test('a lost device fails over at once when restore() finds no new device', async () => {
  const { backend, fail } = await mounted();
  backend.backend.restore.mockResolvedValueOnce(false);
  vi.useFakeTimers();
  backend.lose();
  // 1 ms of the 5000 ms that a lost device has to come back.
  await vi.advanceTimersByTimeAsync(1);
  expect(fail).toHaveBeenCalledTimes(1);
  const [error] = fail.mock.calls[0] ?? [];
  expect(error).toBeInstanceOf(Error);
  expect(error).not.toBeInstanceOf(FallbackRequested);
  expect(String(error)).toContain('no new device came');
});

test('dispose deletes every target the renderer made, unless the device that made them is lost', async () => {
  transitionsReady = true;
  const params = { transition: 'glitch-slit' } as const;
  const drawing = await mounted({ params });
  // The still frames' background, a step move's card targets and a page move's view targets.
  await drawing.renderer.show(view(0, 1), 'step');
  await drawing.renderer.show(view(2), 'page');
  const { createTarget, deleteTarget } = drawing.backend.backend;
  const targets = createTarget.mock.results.map(({ value }) => value);
  expect(targets).toHaveLength(5);
  expect(deleteTarget).not.toHaveBeenCalled();
  drawing.renderer.dispose();
  const deleted = deleteTarget.mock.calls.map(([target]) => target);
  expect(deleted).toHaveLength(targets.length);
  expect(new Set(deleted)).toEqual(new Set(targets));

  const lost = await mounted({ params });
  await lost.renderer.show(view(0, 1), 'step');
  expect(lost.backend.backend.createTarget).toHaveBeenCalled();
  lost.backend.lose();
  lost.renderer.dispose();
  expect(lost.backend.backend.deleteTarget).not.toHaveBeenCalled();
});

test('a lost device that is not restored within 5000 ms of visible time fails over', async () => {
  const { backend, fail } = await mounted();
  vi.useFakeTimers();
  backend.lose();
  expect(backend.backend.restore).toHaveBeenCalledTimes(1);

  vi.advanceTimersByTime(CONTEXT_RESTORE_TIMEOUT_MS - 1);
  expect(fail).not.toHaveBeenCalled();
  // Hidden time does not count.
  setHidden(true);
  vi.advanceTimersByTime(CONTEXT_RESTORE_TIMEOUT_MS * 2);
  expect(fail).not.toHaveBeenCalled();
  setHidden(false);
  vi.advanceTimersByTime(1);
  expect(fail).toHaveBeenCalledTimes(1);
  const [error] = fail.mock.calls[0] ?? [];
  expect(error).toBeInstanceOf(Error);
  expect(error).not.toBeInstanceOf(FallbackRequested);
});

test('a device lost again during a restore restarts the 5000 ms countdown', async () => {
  const { backend, fail } = await mounted();
  vi.useFakeTimers();
  backend.lose();
  vi.advanceTimersByTime(CONTEXT_RESTORE_TIMEOUT_MS - 100);
  backend.lose();
  // The second loss came with 100 ms left of the first loss's 5000 ms and starts 5000 ms of
  // its own: the first loss's deadline passes 100 ms into them without a failover.
  vi.advanceTimersByTime(CONTEXT_RESTORE_TIMEOUT_MS - 1);
  expect(fail).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(fail).toHaveBeenCalledTimes(1);
});

test('a viewport below 1024x640 requests the fallback', async () => {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1000 });
  try {
    const fail = vi.fn<(error: unknown) => void>();
    const renderer = createCanvasRenderer({
      deck: DECK,
      root: document.body,
      view: window,
      params: PARAMS,
      fail,
    });
    renderer.dispose();
    expect(fail).toHaveBeenCalledWith(expect.any(FallbackRequested));
  } finally {
    Reflect.deleteProperty(window, 'innerWidth');
  }

  const shrunk = await mounted();
  expect(shrunk.fail).not.toHaveBeenCalled();
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: 600 });
  try {
    window.dispatchEvent(new Event('resize'));
  } finally {
    Reflect.deleteProperty(window, 'innerHeight');
  }
  expect(shrunk.fail).toHaveBeenCalledWith(expect.any(FallbackRequested));
});

test('the fixed stage scales a 1920x1080 canvas into the viewport with letterboxing', () => {
  const canvas = document.createElement('canvas');

  const wide = layOutFixedStage(canvas, { width: 2560, height: 1080 });
  expect(wide).toEqual({ scale: 1, x: 320, y: 0 });
  expect(canvas.style.width).toBe(`${FIXED_STAGE_SIZE.width}px`);
  expect(canvas.style.height).toBe(`${FIXED_STAGE_SIZE.height}px`);
  expect(canvas.style.transform).toBe('translate(320px, 0px) scale(1)');

  const tall = layOutFixedStage(canvas, { width: 1280, height: 800 });
  expect(tall.scale).toBeCloseTo(2 / 3);
  expect(tall.x).toBeCloseTo(0);
  expect(tall.y).toBeCloseTo(40);
  expect(canvas.style.width).toBe(`${FIXED_STAGE_SIZE.width}px`);
});
