// @vitest-environment happy-dom
import type { DeckData } from '../../src/deck-data.ts';
import { VARIANT_STORAGE_KEY } from '../../src/runtime/deck/settings.ts';
import {
  UNSUPPORTED_NOTICE,
  UNSUPPORTED_README_LINK_TEXT,
  type ModeEnvironment,
} from '../../src/runtime/detect.ts';
import { StaticDisplay } from '../../src/runtime/fallback/static-display.ts';
import { mountDeck, type CanvasRendererFactory, type DeckHandle } from '../../src/runtime/index.ts';
import { FallbackRequested } from '../../src/runtime/stage/failover-renderer.ts';
import type { Renderer, TransitionKind, ViewState } from '../../src/runtime/stage/types.ts';
import { deckOf, makeDeck } from './deck/decks.ts';
import { stubIntersectionObserver } from './fallback/fake-intersection-observer.ts';
import { openOtherWindow } from './other-window.ts';

/**
 * The default canvas renderer factory: happy-dom has no WebGPU, so it asks for the static
 * display while it creates its renderer, as on a viewport too small for the canvas mode.
 */
const defaultFactory = vi.hoisted(() => ({ calls: [] as unknown[] }));

vi.mock('../../src/runtime/stage/canvas-renderer.ts', async () => {
  const { FallbackRequested: Requested } =
    await import('../../src/runtime/stage/failover-renderer.ts');
  const createCanvasRenderer: CanvasRendererFactory = (args) => {
    defaultFactory.calls.push(args);
    args.fail(new Requested('no WebGPU in happy-dom'));
    return {
      mode: 'canvas',
      mount: () => Promise.resolve(),
      show: () => Promise.resolve(),
      setOverview: () => Promise.resolve(),
      updateDeck: () => Promise.resolve(),
      dispose: () => undefined,
    };
  };
  return { createCanvasRenderer };
});

/** A supported browser with a viewport large enough for the canvas mode. */
const CANVAS_ENVIRONMENT: ModeEnvironment = {
  htmlInCanvas: true,
  webgpu: true,
  reducedMotion: false,
  width: 1280,
  height: 800,
};

/** The whole text of the root in the unsupported mode: the notice, then the README link. */
const NOTICE_TEXT = UNSUPPORTED_NOTICE + UNSUPPORTED_README_LINK_TEXT;

const deck: DeckData = makeDeck([{ steps: 1 }, { steps: 2 }, { steps: 1 }, { steps: 1 }]);

let root: HTMLElement;
let handle: DeckHandle | null = null;

interface MountOptions {
  readonly deck?: DeckData;
  readonly createCanvasRenderer?: CanvasRendererFactory;
}

/** Mounts a deck on a fresh root in a browser described by `environment`. */
function mount(environment: Partial<ModeEnvironment> = {}, options: MountOptions = {}) {
  root = document.createElement('div');
  document.body.replaceChildren(root);
  handle = mountDeck({
    deck: options.deck ?? deck,
    root,
    view: window,
    environment: { ...CANVAS_ENVIRONMENT, ...environment },
    ...(options.createCanvasRenderer === undefined
      ? {}
      : { createCanvasRenderer: options.createCanvasRenderer }),
  });
  return root;
}

function mounted(): DeckHandle {
  if (handle === null) {
    throw new Error('no deck is mounted');
  }
  return handle;
}

/** Lets the pending moves, renderer calls and history events run. */
async function settle(): Promise<void> {
  for (let turn = 0; turn < 5; turn += 1) {
    // oxlint-disable-next-line no-await-in-loop -- each turn lets one round of tasks run
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
}

function press(key: string, target: EventTarget = document.body): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
  target.dispatchEvent(event);
  return event;
}

function at(slide: number, step = 0): Pick<ViewState, 'slide' | 'step'> {
  return { slide, step };
}

/** A canvas renderer that records its calls and finishes every move at once. */
class FakeCanvasRenderer implements Renderer {
  readonly mode = 'canvas';
  readonly calls: (readonly unknown[])[] = [];

  mount(view: ViewState): Promise<void> {
    this.calls.push(['mount', view]);
    return Promise.resolve();
  }

  show(view: ViewState, kind: TransitionKind): Promise<void> {
    this.calls.push(['show', view, kind]);
    return Promise.resolve();
  }

  setOverview(on: boolean, leaveTo?: ViewState): Promise<void> {
    this.calls.push(leaveTo === undefined ? ['setOverview', on] : ['setOverview', on, leaveTo]);
    return Promise.resolve();
  }

  updateDeck(next: DeckData, view: ViewState): Promise<void> {
    this.calls.push(['updateDeck', next, view]);
    return Promise.resolve();
  }

  dispose(): void {
    this.calls.push(['dispose']);
  }
}

/** A canvas renderer factory that keeps the renderer it made and its arguments. */
function canvasFactory() {
  const made: {
    renderer: FakeCanvasRenderer | null;
    args: Parameters<CanvasRendererFactory>[0] | null;
  } = { renderer: null, args: null };
  const factory: CanvasRendererFactory = (args) => {
    made.args = args;
    made.renderer = new FakeCanvasRenderer();
    return made.renderer;
  };
  return { factory, made };
}

beforeEach(() => {
  history.replaceState(null, '', '/');
  localStorage.clear();
});

afterEach(async () => {
  handle?.dispose();
  handle = null;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  await settle();
});

test('shows only the notice in an unsupported browser', () => {
  const shown = mount({ htmlInCanvas: false });
  expect(shown.textContent).toBe(NOTICE_TEXT);
  expect(shown.querySelector('.page')).toBeNull();
  press('ArrowRight');
  mounted().go({ slide: 2, step: 0 });
  expect(shown.textContent).toBe(NOTICE_TEXT);
});

test('shows only the notice without WebGPU element uploads', () => {
  expect(mount({ webgpu: false }).textContent).toBe(NOTICE_TEXT);
});

test('opens the hash position and writes the hash after each move', async () => {
  history.replaceState(null, '', '/#/2/2');
  mount();
  expect(mounted().view).toMatchObject(at(1, 1));
  press('ArrowRight');
  await settle();
  expect(mounted().view).toMatchObject(at(2));
  expect(location.hash).toBe('#/3');
  press('ArrowLeft');
  await settle();
  expect(location.hash).toBe('#/2/2');
});

test('writes the canonical hash of a malformed hash at start', async () => {
  history.replaceState(null, '', '/#/9/x');
  mount();
  await settle();
  expect(mounted().view).toMatchObject(at(0));
  expect(location.hash).toBe('#/1');
});

test('keys pressed during a move chain from its destination', async () => {
  mount();
  press('ArrowRight');
  press('ArrowRight');
  press('ArrowRight');
  await settle();
  expect(mounted().view).toMatchObject(at(2));
  expect(location.hash).toBe('#/3');
});

test('follows a hash change', async () => {
  mount();
  location.hash = '#/4';
  await settle();
  expect(mounted().view).toMatchObject(at(3));
});

test('Home and End go to the first and the last slide', async () => {
  mount();
  press('End');
  await settle();
  expect(mounted().view).toMatchObject(at(3));
  press('Home');
  await settle();
  expect(mounted().view).toMatchObject(at(0));
});

test('Home, End and a hash change move as jumps, also to a neighbor; arrows do not', async () => {
  history.replaceState(null, '', '/#/2');
  const { factory, made } = canvasFactory();
  mount({}, { createCanvasRenderer: factory });
  await settle();
  press('Home');
  await settle();
  press('ArrowRight');
  await settle();
  location.hash = '#/3';
  await settle();
  press('End');
  await settle();
  press('ArrowLeft');
  await settle();
  expect(
    made.renderer?.calls.filter(([name]) => name === 'show').map(([, view, kind]) => [view, kind]),
  ).toEqual([
    [{ slide: 0, step: 0, variant: 'keynote' }, 'jump'],
    [{ slide: 1, step: 0, variant: 'keynote' }, 'page'],
    [{ slide: 2, step: 0, variant: 'keynote' }, 'jump'],
    [{ slide: 3, step: 0, variant: 'keynote' }, 'jump'],
    [{ slide: 2, step: 0, variant: 'keynote' }, 'page'],
  ]);
});

test('Home pressed during a move stays a jump when → replaces it before it starts', async () => {
  history.replaceState(null, '', '/#/2/2');
  const { factory, made } = canvasFactory();
  mount({}, { createCanvasRenderer: factory });
  await settle();
  const renderer = made.renderer;
  if (renderer === null) {
    throw new Error('no canvas renderer was made');
  }
  // The move to the third slide runs until the test ends it.
  const move = Promise.withResolvers<void>();
  const show = vi.spyOn(renderer, 'show').mockImplementationOnce((view, kind) => {
    renderer.calls.push(['show', view, kind]);
    return move.promise;
  });
  press('ArrowRight');
  press('Home');
  // → from the first slide, where Home leads: the second slide, a neighbor of the third.
  press('ArrowRight');
  await settle();
  move.resolve();
  await settle();
  expect(show).toHaveBeenCalledTimes(2);
  expect(
    renderer.calls.filter(([name]) => name === 'show').map(([, view, kind]) => [view, kind]),
  ).toEqual([
    [{ slide: 2, step: 0, variant: 'keynote' }, 'page'],
    [{ slide: 1, step: 0, variant: 'keynote' }, 'jump'],
  ]);
});

test('Enter on a focused button does not advance', async () => {
  const shown = mount();
  const button = shown.querySelector('button');
  if (button === null) {
    throw new Error('the header has no button');
  }
  button.focus();
  const event = press('Enter', button);
  press(' ', button);
  await settle();
  expect(event.defaultPrevented).toBe(false);
  expect(mounted().view).toMatchObject(at(0));

  press('Enter');
  await settle();
  expect(mounted().view).toMatchObject(at(1));
});

test('leaves every key to a text field on a slide', async () => {
  const shown = mount();
  await settle();
  const field = document.createElement('input');
  const step = shown.querySelector('.page .step');
  if (step === null) {
    throw new Error('the deck shows no step card');
  }
  step.append(field);
  field.focus();
  const events = ['l', 'ArrowRight', 'End', '?'].map((key) => press(key, field));
  await settle();
  expect(events.map((event) => event.defaultPrevented)).toEqual([false, false, false, false]);
  expect(mounted().view).toEqual({ slide: 0, step: 0, variant: 'keynote' });
  expect(shown.querySelector('dialog')?.open).toBe(false);
});

test('leaves keys held with a modifier to the browser', async () => {
  mount();
  const event = new KeyboardEvent('keydown', {
    key: 'ArrowRight',
    metaKey: true,
    bubbles: true,
    cancelable: true,
  });
  document.body.dispatchEvent(event);
  await settle();
  expect(event.defaultPrevented).toBe(false);
  expect(mounted().view).toMatchObject(at(0));
});

test('re-renders on the same slide by id after a deck update', async () => {
  mount({}, { deck: deckOf(['a', 'b', 'c']) });
  const deckHandle = mounted();
  deckHandle.go({ slide: 1, step: 0 });
  deckHandle.updateDeck(deckOf(['a', 'x', 'b', 'c']));
  await settle();
  expect(deckHandle.view).toMatchObject({ slide: 2, step: 0 });
  expect(location.hash).toBe('#/3');
  expect(root.querySelectorAll('.indicator li')).toHaveLength(4);
  expect(root.querySelectorAll('.static-display .page')).toHaveLength(4);
});

test('re-renders at the same index, clamped, when the current slide was removed', async () => {
  mount({}, { deck: deckOf(['a', 'b', 'c']) });
  const deckHandle = mounted();
  deckHandle.go({ slide: 2, step: 0 });
  await settle();
  deckHandle.updateDeck(deckOf(['a', 'b']));
  await settle();
  expect(deckHandle.view).toMatchObject({ slide: 1, step: 0 });
  expect(location.hash).toBe('#/2');
  press('ArrowRight');
  await settle();
  expect(deckHandle.view).toMatchObject({ slide: 1, step: 0 });
});

test('keeps the HUD in the header after a deck update', async () => {
  mount();
  press('t');
  mounted().updateDeck(deckOf(['a', 'b']));
  await settle();
  expect(root.querySelectorAll('header')).toHaveLength(1);
  expect(root.querySelector('header .hud')?.hasAttribute('hidden')).toBe(false);
});

test('stores the variant on L and survives a throwing storage', async () => {
  mount();
  press('l');
  await settle();
  expect(mounted().view.variant).toBe('monolith');
  expect(localStorage.getItem(VARIANT_STORAGE_KEY)).toBe('monolith');
  expect(root.querySelector<HTMLElement>('.page')?.dataset.layout).toBe('monolith');

  mounted().dispose();
  mount();
  expect(mounted().view.variant).toBe('monolith');

  mounted().dispose();
  const reported: unknown[] = [];
  vi.stubGlobal('reportError', (error: unknown) => reported.push(error));
  // Blocked site data: reading `localStorage` itself throws.
  vi.spyOn(window, 'localStorage', 'get').mockImplementation(() => {
    throw new DOMException('blocked', 'SecurityError');
  });
  mount();
  expect(mounted().view.variant).toBe('keynote');
  press('l');
  await settle();
  expect(mounted().view.variant).toBe('monolith');
  expect(reported).toEqual([]);
});

test('the variant switch in the header changes the variant', async () => {
  const shown = mount();
  shown.querySelector<HTMLButtonElement>('button[data-variant="monolith"]')?.click();
  await settle();
  expect(mounted().view.variant).toBe('monolith');
  expect(shown.querySelector('button[data-variant="monolith"]')?.getAttribute('aria-pressed')).toBe(
    'true',
  );
});

test('? opens the key list, which holds the deck keys until it closes', async () => {
  const shown = mount();
  press('?');
  const dialog = shown.querySelector('dialog');
  expect(dialog?.open).toBe(true);
  press('ArrowRight', dialog ?? document.body);
  await settle();
  expect(mounted().view).toMatchObject(at(0));

  press('Escape', dialog ?? document.body);
  expect(dialog?.open).toBe(false);
  press('ArrowRight');
  await settle();
  expect(mounted().view).toMatchObject(at(1));
});

test('T shows and hides the HUD', () => {
  const shown = mount();
  const hud = shown.querySelector<HTMLElement>('.hud');
  expect(hud?.hidden).toBe(true);
  press('t');
  expect(hud?.hidden).toBe(false);
  press('t');
  expect(hud?.hidden).toBe(true);
});

test('shows the static display under reduced motion, where the overview keys do nothing', async () => {
  const overview = vi.spyOn(StaticDisplay.prototype, 'setOverview');
  const { factory, made } = canvasFactory();
  const shown = mount({ reducedMotion: true }, { createCanvasRenderer: factory });
  expect(made.renderer).toBeNull();
  expect(shown.querySelector('.static-display')).not.toBeNull();
  const event = press('o');
  press('Escape');
  await settle();
  expect(event.defaultPrevented).toBe(false);
  expect(overview).not.toHaveBeenCalled();
});

test('shows the static display under ?mode=fallback', () => {
  history.replaceState(null, '', '/?mode=fallback');
  const { factory, made } = canvasFactory();
  mount({}, { createCanvasRenderer: factory });
  expect(made.renderer).toBeNull();
  expect(root.querySelector('.static-display')).not.toBeNull();
});

test('the canvas mode uses the canvas renderer of the stage by default', async () => {
  defaultFactory.calls.length = 0;
  const shown = mount();
  expect(defaultFactory.calls).toEqual([
    expect.objectContaining({ deck, root: shown.querySelector('.deck-stage'), view: window }),
  ]);
  // The default renderer asked for the static display (see the mock above).
  await settle();
  expect(shown.querySelector('.static-display')).not.toBeNull();
});

test('hands the canvas renderer factory the deck, the stage root and the URL parameters', async () => {
  history.replaceState(null, '', '/?seed=7#/2');
  const { factory, made } = canvasFactory();
  mount({}, { createCanvasRenderer: factory });
  await settle();
  expect(made.args?.deck).toBe(deck);
  expect(made.args?.view).toBe(window);
  expect(made.args?.params.seed).toBe(7);
  expect(root.contains(made.args?.root ?? null)).toBe(true);
  expect(made.renderer?.calls[0]).toEqual(['mount', { slide: 1, step: 0, variant: 'keynote' }]);
});

test('in the canvas mode, O and Escape toggle the overview and arrows leave it to a neighbor', async () => {
  history.replaceState(null, '', '/#/2');
  const { factory, made } = canvasFactory();
  mount({}, { createCanvasRenderer: factory });
  await settle();
  const calls = () => made.renderer?.calls.slice(1) ?? [];

  press('o');
  await settle();
  press('Escape');
  await settle();
  expect(calls()).toEqual([
    ['setOverview', true],
    ['setOverview', false],
  ]);

  press('o');
  await settle();
  press('ArrowRight');
  await settle();
  expect(calls().slice(2)).toEqual([
    ['setOverview', true],
    ['setOverview', false, { slide: 2, step: 0, variant: 'keynote' }],
  ]);
  expect(location.hash).toBe('#/3');
});

test('a failing canvas renderer gives way to the static display at the latest requested view', async () => {
  const { factory, made } = canvasFactory();
  mount({}, { createCanvasRenderer: factory });
  await settle();
  const reported: unknown[] = [];
  vi.stubGlobal('reportError', (error: unknown) => reported.push(error));
  press('ArrowRight');
  press('ArrowRight');
  made.args?.fail(new Error('device lost'));
  await settle();
  expect(root.querySelector('.static-display')).not.toBeNull();
  expect(made.renderer?.calls.at(-1)).toEqual(['dispose']);
  expect(mounted().view).toMatchObject(at(1, 1));
  expect(reported).toHaveLength(1);

  press('ArrowRight');
  await settle();
  expect(mounted().view).toMatchObject(at(2));
});

test('a switch to the static display leaves the overview, so → steps again', async () => {
  history.replaceState(null, '', '/#/2');
  const { factory, made } = canvasFactory();
  mount({}, { createCanvasRenderer: factory });
  await settle();
  press('o');
  await settle();
  made.args?.fail(new FallbackRequested('the viewport is below 1024x640'));
  await settle();
  expect(root.querySelector('.static-display')).not.toBeNull();

  // In the overview, → would leave it for slide 3; out of it, → shows step 2 of slide 2.
  press('ArrowRight');
  await settle();
  expect(mounted().view).toMatchObject(at(1, 1));
  expect(location.hash).toBe('#/2/2');
});

test('O pressed while the canvas renderer mounts leaves no overview after a failed mount', async () => {
  history.replaceState(null, '', '/#/2');
  const reported: unknown[] = [];
  vi.stubGlobal('reportError', (error: unknown) => reported.push(error));
  const failure = new Error('no adapter');
  mount(
    {},
    {
      createCanvasRenderer: () => {
        const renderer = new FakeCanvasRenderer();
        renderer.mount = () => Promise.reject(failure);
        return renderer;
      },
    },
  );
  press('o');
  await settle();
  expect(root.querySelector('.static-display')).not.toBeNull();
  expect(reported).toEqual([failure]);

  press('ArrowRight');
  await settle();
  expect(mounted().view).toMatchObject(at(1, 1));
});

/** Records the elements scrolled into view; the static display scrolls to the card shown. */
function recordScrolls(): Element[] {
  const scrolled: Element[] = [];
  vi.spyOn(HTMLElement.prototype, 'scrollIntoView').mockImplementation(function record(
    this: HTMLElement,
  ) {
    scrolled.push(this);
  });
  return scrolled;
}

/** The step card of the one-based hash position `#/<slide>/<step>`. */
function card(slide: number, step: number): Element | null {
  return root.querySelector(`.page[data-slide="${slide}"] > .step[data-step="${step}"]`);
}

test('a canvas renderer that asks for the fallback while it is created gives way to the static display', async () => {
  history.replaceState(null, '', '/#/2');
  const scrolled = recordScrolls();
  const reported: unknown[] = [];
  vi.stubGlobal('reportError', (error: unknown) => reported.push(error));
  const made: FakeCanvasRenderer[] = [];
  mount(
    {},
    {
      createCanvasRenderer: ({ fail }) => {
        fail(new FallbackRequested('the viewport is below 1024x640'));
        const renderer = new FakeCanvasRenderer();
        made.push(renderer);
        return renderer;
      },
    },
  );
  await settle();
  expect(root.querySelector('.static-display')).not.toBeNull();
  expect(made.map((renderer) => renderer.calls)).toEqual([[['dispose']]]);
  expect(scrolled).toEqual([card(2, 1)]);
  expect(reported).toEqual([]);

  press('ArrowRight');
  await settle();
  expect(mounted().view).toMatchObject(at(1, 1));
  expect(scrolled.at(-1)).toBe(card(2, 2));
  expect(location.hash).toBe('#/2/2');
});

test('a canvas renderer factory that throws gives way to the static display', async () => {
  history.replaceState(null, '', '/#/2');
  const scrolled = recordScrolls();
  const reported: unknown[] = [];
  vi.stubGlobal('reportError', (error: unknown) => reported.push(error));
  const failure = new Error('no adapter');
  mount(
    {},
    {
      createCanvasRenderer: () => {
        throw failure;
      },
    },
  );
  await settle();
  expect(root.querySelector('.static-display')).not.toBeNull();
  expect(scrolled).toEqual([card(2, 1)]);
  expect(reported).toEqual([failure]);

  press('ArrowRight');
  await settle();
  expect(mounted().view).toMatchObject(at(1, 1));
  expect(scrolled.at(-1)).toBe(card(2, 2));
  expect(location.hash).toBe('#/2/2');
});

test('the static display follows a scroll with the view and the hash, and moves nothing back', async () => {
  const observer = stubIntersectionObserver();
  const shown = mount({ reducedMotion: true });
  await settle();
  observer().cross(card(1, 1));
  const scrolled = recordScrolls();
  const views: ViewState[] = [];
  mounted().onViewChange((view) => views.push(view));
  const entries = history.length;

  observer().cross(card(2, 2));
  await settle();
  expect(mounted().view).toEqual({ slide: 1, step: 1, variant: 'keynote' });
  expect(views).toEqual([{ slide: 1, step: 1, variant: 'keynote' }]);
  expect(location.hash).toBe('#/2/2');
  expect(history.length).toBe(entries);
  expect(
    [...shown.querySelectorAll('.indicator li')].map((item) => item.hasAttribute('aria-current')),
  ).toEqual([false, true, false, false]);
  expect(scrolled).toEqual([]);

  // The next key moves on from the card scrolled to.
  press('ArrowRight');
  await settle();
  expect(mounted().view).toMatchObject(at(2));
  expect(scrolled).toEqual([card(3, 1)]);
});

test('a deck mounted into another document builds its elements there and returns focus there', async () => {
  const other = openOtherWindow(location.href);
  const otherView = other.view;
  try {
    const otherRoot = otherView.document.createElement('div');
    otherView.document.body.append(otherRoot);
    const created = vi.spyOn(document, 'createElement');
    handle = mountDeck({
      deck,
      root: otherRoot,
      view: otherView,
      environment: { ...CANVAS_ENVIRONMENT, reducedMotion: true },
    });
    await settle();
    expect(
      otherRoot.querySelectorAll('.deck-header, .hud, dialog, .static-display .page'),
    ).toHaveLength(3 + deck.slides.length);
    expect(created).not.toHaveBeenCalled();

    const opener = otherRoot.querySelector<HTMLButtonElement>('.variant-switch button');
    opener?.focus();
    press('?', opener ?? otherView.document.body);
    const dialog = otherRoot.querySelector('dialog');
    expect(dialog?.open).toBe(true);
    press('Escape', dialog ?? otherView.document.body);
    expect(dialog?.open).toBe(false);
    expect(otherView.document.activeElement).toBe(opener);
  } finally {
    handle?.dispose();
    handle = null;
    await other.close();
  }
});

test('go moves to a position, clamped to the deck', async () => {
  mount();
  mounted().go({ slide: 1, step: 1 });
  await settle();
  expect(mounted().view).toMatchObject(at(1, 1));
  mounted().go({ slide: 9, step: 0 });
  await settle();
  expect(mounted().view).toMatchObject(at(3));
});

test('calls view listeners after each completed change until they unsubscribe', async () => {
  mount();
  const views: ViewState[] = [];
  const unsubscribe = mounted().onViewChange((view) => views.push(view));
  press('ArrowRight');
  await settle();
  unsubscribe();
  press('ArrowRight');
  await settle();
  expect(views).toEqual([{ slide: 1, step: 0, variant: 'keynote' }]);
});

test('dispose removes the deck and stops listening to keys', async () => {
  mount();
  const deckHandle = mounted();
  deckHandle.dispose();
  press('ArrowRight');
  await settle();
  expect(deckHandle.view).toMatchObject(at(0));
  expect(root.childElementCount).toBe(0);
});
