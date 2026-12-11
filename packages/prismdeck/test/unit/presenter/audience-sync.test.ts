// @vitest-environment happy-dom
import type { DeckData } from '../../../src/deck-data.ts';
import type { ModeEnvironment } from '../../../src/runtime/detect.ts';
import { mountDeck, mountPresenter, type DeckHandle } from '../../../src/runtime/index.ts';
import {
  channelName,
  DeckChannel,
  type SyncMessage,
} from '../../../src/runtime/presenter/channel.ts';
import { AUDIENCE_WINDOW_NAME, FULLSCREEN_PROMPT } from '../../../src/runtime/presenter/screens.ts';
import type { Renderer, TransitionKind, ViewState } from '../../../src/runtime/stage/types.ts';
import { deckOf, makeDeck } from '../deck/decks.ts';
import { FakeBus, settle } from './fake-channel.ts';

/** A supported browser with a viewport large enough for the canvas mode. */
const CANVAS_ENVIRONMENT: ModeEnvironment = {
  htmlInCanvas: true,
  webgpu: true,
  reducedMotion: false,
  width: 1280,
  height: 800,
};

/** A viewport below the canvas-mode minimum, which gets the static display. */
const STATIC_ENVIRONMENT: ModeEnvironment = { ...CANVAS_ENVIRONMENT, width: 800 };

const deck: DeckData = makeDeck([{ steps: 1 }, { steps: 2 }, { steps: 1 }, { steps: 1 }]);

/** A canvas renderer that records its moves and finishes each at once. */
class RecordingRenderer implements Renderer {
  readonly mode = 'canvas';
  readonly moves: [ViewState, TransitionKind][] = [];

  mount(): Promise<void> {
    return Promise.resolve();
  }

  show(view: ViewState, kind: TransitionKind): Promise<void> {
    this.moves.push([view, kind]);
    return Promise.resolve();
  }

  setOverview(): Promise<void> {
    return Promise.resolve();
  }

  updateDeck(): Promise<void> {
    return Promise.resolve();
  }

  dispose(): void {}
}

let bus: FakeBus;
let root: HTMLElement;
let renderer: RecordingRenderer;
let handle: DeckHandle | null = null;

function mount(
  options: { readonly deck?: DeckData; readonly environment?: ModeEnvironment } = {},
): DeckHandle {
  root = document.createElement('div');
  document.body.replaceChildren(root);
  renderer = new RecordingRenderer();
  handle = mountDeck({
    deck: options.deck ?? deck,
    root,
    view: window,
    environment: options.environment ?? CANVAS_ENVIRONMENT,
    createCanvasRenderer: () => renderer,
    channelFactory: bus.factory,
  });
  return handle;
}

/** The presenter's end of the channel, recording what it receives. */
function presenter(title = deck.title): {
  readonly channel: DeckChannel;
  readonly seen: SyncMessage[];
} {
  const channel = new DeckChannel(channelName(title, '/'), bus.factory);
  const seen: SyncMessage[] = [];
  channel.onMessage((message) => seen.push(message));
  return { channel, seen };
}

function press(key: string): void {
  document.body.dispatchEvent(
    new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }),
  );
}

/** The messages in `seen`, without their sender ids. */
function withoutSender(seen: readonly SyncMessage[]): unknown[] {
  return seen.map(({ from: _from, ...rest }) => rest);
}

/** Replaces the root element's `requestFullscreen` with `impl`. */
function stubFullscreen(impl: () => Promise<void>): ReturnType<typeof vi.fn<() => Promise<void>>> {
  const request = vi.fn<() => Promise<void>>(impl);
  Object.defineProperty(document.documentElement, 'requestFullscreen', {
    configurable: true,
    value: request,
  });
  return request;
}

beforeEach(() => {
  bus = new FakeBus();
  history.replaceState(null, '', '/');
  localStorage.clear();
  window.name = '';
});

afterEach(async () => {
  handle?.dispose();
  handle = null;
  Reflect.deleteProperty(document.documentElement, 'requestFullscreen');
  window.name = '';
  vi.restoreAllMocks();
  await settle();
});

test('the audience follows position messages with its usual moves and posts its own key moves', async () => {
  const other = presenter();
  const deckHandle = mount();
  await settle();
  expect(withoutSender(other.seen)).toEqual([{ type: 'hello' }]);

  other.channel.post({ type: 'position', position: { slide: 2, step: 0 }, jump: false });
  await settle();
  other.channel.post({ type: 'position', position: { slide: 1, step: 1 }, jump: false });
  await settle();
  other.channel.post({ type: 'variant', variant: 'monolith' });
  await settle();
  expect(renderer.moves).toEqual([
    [{ slide: 2, step: 0, variant: 'keynote' }, 'page'],
    [{ slide: 1, step: 1, variant: 'keynote' }, 'page'],
    [{ slide: 1, step: 1, variant: 'monolith' }, 'variant'],
  ]);
  expect(deckHandle.view).toEqual({ slide: 1, step: 1, variant: 'monolith' });
  // Following a message posts nothing back.
  expect(other.seen).toHaveLength(1);

  press('ArrowRight');
  press('l');
  await settle();
  expect(withoutSender(other.seen.slice(1))).toEqual([
    { type: 'position', position: { slide: 2, step: 0 }, jump: false },
    { type: 'variant', variant: 'keynote' },
  ]);
});

test('follows a jump with a jump, and a position without the jump flag as a step', async () => {
  const other = presenter();
  mount();
  await settle();
  other.channel.post({ type: 'position', position: { slide: 1, step: 0 }, jump: true });
  await settle();
  // A window of an earlier version posts no jump flag.
  bus.rawPost(channelName(deck.title, '/'), {
    type: 'position',
    from: 'earlier',
    position: { slide: 0, step: 0 },
  });
  await settle();
  expect(renderer.moves).toEqual([
    [{ slide: 1, step: 0, variant: 'keynote' }, 'jump'],
    [{ slide: 0, step: 0, variant: 'keynote' }, 'page'],
  ]);
});

test('posts Home, End and a hash change as jumps', async () => {
  const other = presenter();
  mount();
  await settle();
  press('End');
  await settle();
  press('Home');
  await settle();
  location.hash = '#/2';
  await settle();
  expect(withoutSender(other.seen.slice(1))).toEqual([
    { type: 'position', position: { slide: 3, step: 0 }, jump: true },
    { type: 'position', position: { slide: 0, step: 0 }, jump: true },
    { type: 'position', position: { slide: 1, step: 0 }, jump: true },
  ]);
});

test('answers hello with its position and variant', async () => {
  const other = presenter();
  mount();
  other.channel.post({ type: 'position', position: { slide: 2, step: 0 }, jump: true });
  await settle();
  other.channel.post({ type: 'hello' });
  await settle();
  expect(withoutSender(other.seen)).toEqual([
    { type: 'hello' },
    { type: 'position', position: { slide: 2, step: 0 }, jump: false },
    { type: 'variant', variant: 'keynote' },
  ]);
});

/** The presenter page's window: `window` with a location and a history of its own. */
function presenterView(): Window {
  const location = { href: new URL('presenter/', window.location.href).href, hash: '' };
  const history = {
    replaceState: (_state: unknown, _unused: string, hash: string) => {
      location.hash = hash;
    },
  };
  return new Proxy(window, {
    get: (target, property) => {
      if (property === 'location') {
        return location;
      }
      return property === 'history' ? history : Reflect.get(target, property);
    },
  });
}

test('a presenter that mounts after the audience moved follows the audience', async () => {
  const deckHandle = mount();
  press('End');
  await settle();
  expect(deckHandle.view.slide).toBe(3);

  const presenterRoot = document.createElement('div');
  document.body.append(presenterRoot);
  const presenterHandle = mountPresenter({
    deck,
    notes: { notes: deck.slides.map(() => null) },
    root: presenterRoot,
    view: presenterView(),
    channelFactory: bus.factory,
  });
  try {
    await settle();
    expect(
      presenterRoot.querySelector<HTMLElement>('.presenter-current .page')?.dataset.slide,
    ).toBe('4');
    // The answer moves the presenter only: the audience stays where it was.
    expect(deckHandle.view.slide).toBe(3);
  } finally {
    presenterHandle.dispose();
  }
});

test('clamps a position outside the deck and ignores other decks', async () => {
  const other = presenter();
  const stranger = presenter('Another deck');
  const deckHandle = mount();
  stranger.channel.post({ type: 'position', position: { slide: 1, step: 0 }, jump: false });
  await settle();
  expect(deckHandle.view.slide).toBe(0);

  other.channel.post({ type: 'position', position: { slide: 9, step: 4 }, jump: false });
  await settle();
  expect(deckHandle.view).toMatchObject({ slide: 3, step: 0 });
});

test('the static display follows the presenter too', async () => {
  const other = presenter();
  const deckHandle = mount({ environment: STATIC_ENVIRONMENT });
  other.channel.post({ type: 'position', position: { slide: 1, step: 1 }, jump: false });
  await settle();
  expect(deckHandle.view).toMatchObject({ slide: 1, step: 1 });
});

test('posts the position of the updated deck after a deck update', async () => {
  const other = presenter();
  const deckHandle = mount({ deck: deckOf(['a', 'b', 'c']) });
  other.channel.post({ type: 'position', position: { slide: 1, step: 0 }, jump: false });
  await settle();

  deckHandle.updateDeck(deckOf(['a', 'x', 'b', 'c']));
  await settle();
  expect(withoutSender(other.seen.slice(1))).toEqual([
    { type: 'position', position: { slide: 2, step: 0 }, jump: false },
  ]);
});

test('dispose leaves the channel', () => {
  mount();
  expect(bus.openPorts(channelName(deck.title, '/'))).toBe(1);
  handle?.dispose();
  handle = null;
  expect(bus.openPorts(channelName(deck.title, '/'))).toBe(0);
});

test('a rejected full-screen request shows the click prompt', async () => {
  window.name = AUDIENCE_WINDOW_NAME;
  const request = stubFullscreen(() => Promise.reject(new TypeError('Permissions check failed')));
  mount();
  await settle();
  const prompt = root.querySelector<HTMLElement>('.fullscreen-prompt');
  expect(prompt?.textContent).toBe(FULLSCREEN_PROMPT);
  expect(prompt?.hidden).toBe(false);

  request.mockImplementation(() => Promise.resolve());
  document.body.click();
  await settle();
  expect(request).toHaveBeenCalledTimes(2);
  expect(prompt?.hidden).toBe(true);

  document.body.click();
  await settle();
  expect(request).toHaveBeenCalledTimes(2);
});

test('a window other than the audience window requests no full screen', async () => {
  const request = stubFullscreen(() => Promise.resolve());
  mount();
  document.body.click();
  await settle();
  expect(request).not.toHaveBeenCalled();
  expect(root.querySelector('.fullscreen-prompt')).toBeNull();
});
