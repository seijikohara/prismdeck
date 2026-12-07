// @vitest-environment happy-dom
import type { NotesData } from '../../../src/deck-data.ts';
import { VARIANT_STORAGE_KEY } from '../../../src/runtime/deck/settings.ts';
import {
  mountPresenter,
  type MountPresenterOptions,
  type PresenterHandle,
} from '../../../src/runtime/index.ts';
import {
  channelName,
  DeckChannel,
  type SyncMessage,
} from '../../../src/runtime/presenter/channel.ts';
import { makeDeck } from '../deck/decks.ts';
import { FakeBus, settle } from './fake-channel.ts';

const deck = makeDeck([{ steps: 1 }, { steps: 2 }, { steps: 1 }]);
const notes: NotesData = { notes: ['<p>Open with the question</p>', null, '<p>Thank them</p>'] };
const CHANNEL = channelName(deck.title, '/');

let bus: FakeBus;
let root: HTMLElement;
let handle: PresenterHandle | null = null;

/**
 * Mounts the presenter at `hash` on the presenter page in `view`, `window` by default. With
 * `defaultChannel`, the presenter opens its channel without the factory of `bus`.
 */
function mount(
  hash = '',
  options: { readonly view?: Window; readonly defaultChannel?: boolean } = {},
): HTMLElement {
  history.replaceState(null, '', `/presenter/${hash}`);
  root = document.createElement('div');
  document.body.replaceChildren(root);
  const presenterOptions: MountPresenterOptions = {
    deck,
    notes,
    root,
    view: options.view ?? window,
  };
  handle = mountPresenter(
    options.defaultChannel === true
      ? presenterOptions
      : { ...presenterOptions, channelFactory: bus.factory },
  );
  return root;
}

/** A second window on the deck's channel that records what it receives. */
function otherWindow(): { readonly channel: DeckChannel; readonly seen: SyncMessage[] } {
  const channel = new DeckChannel(CHANNEL, bus.factory);
  const seen: SyncMessage[] = [];
  channel.onMessage((message) => seen.push(message));
  return { channel, seen };
}

function press(key: string): void {
  document.body.dispatchEvent(
    new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }),
  );
}

function shownPage(view: 'current' | 'next'): HTMLElement | null {
  return root.querySelector<HTMLElement>(`.presenter-${view} .page`);
}

function listButtons(): HTMLButtonElement[] {
  return [...root.querySelectorAll<HTMLButtonElement>('.presenter-list button')];
}

/** The messages of `type` in `seen`, without their sender ids. */
function received(seen: readonly SyncMessage[], type: SyncMessage['type']): unknown[] {
  return seen.filter((message) => message.type === type).map(({ from: _from, ...rest }) => rest);
}

beforeEach(() => {
  bus = new FakeBus();
  localStorage.clear();
});

afterEach(async () => {
  handle?.dispose();
  handle = null;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  await settle();
});

test('shows the current and next views, the notes and the slide list', () => {
  mount();
  expect(shownPage('current')).toMatchObject({ dataset: { slide: '1', step: '1' } });
  expect(shownPage('next')).toMatchObject({ dataset: { slide: '2', step: '1' } });
  expect(root.querySelector('.presenter-notes-body')?.innerHTML).toBe(
    '<p>Open with the question</p>',
  );
  expect(listButtons().map((button) => button.textContent)).toEqual([
    '1Slide 1',
    '2Slide 2',
    '3Slide 3',
  ]);
  expect(listButtons()[0]?.getAttribute('aria-current')).toBe('true');
  expect(root.querySelector('.presenter-position')?.textContent).toBe('Slide 1 / 3 · Step 1 / 1');
  expect(root.querySelector('.presenter-elapsed')?.textContent).toBe('0:00');

  // The previews are the slides' static DOM at the stage size, scaled, and take no input.
  const stage = root.querySelector<HTMLElement>('.presenter-current .presenter-stage');
  expect(stage?.style.width).toBe('1920px');
  expect(stage?.style.height).toBe('1080px');
  expect(root.querySelector<HTMLElement>('.presenter-current .presenter-view')?.inert).toBe(true);
});

test('shows the next step of the same slide and a note placeholder', () => {
  mount('#/2');
  expect(shownPage('current')).toMatchObject({ dataset: { slide: '2', step: '1' } });
  expect(shownPage('next')).toMatchObject({ dataset: { slide: '2', step: '2' } });
  expect(root.querySelector('.presenter-notes-body')?.textContent).toBe('No notes for this slide.');
});

test('the next view of the last step of the last slide is empty', () => {
  mount('#/3');
  expect(shownPage('current')).toMatchObject({ dataset: { slide: '3' } });
  expect(root.querySelector('.presenter-next .presenter-view')?.childElementCount).toBe(0);
});

test('a key moves the presenter and posts the position', async () => {
  mount();
  const other = otherWindow();
  press('ArrowRight');
  expect(shownPage('current')).toMatchObject({ dataset: { slide: '2', step: '1' } });
  expect(location.hash).toBe('#/2');
  expect(listButtons()[1]?.getAttribute('aria-current')).toBe('true');

  listButtons()[2]?.click();
  expect(shownPage('current')).toMatchObject({ dataset: { slide: '3' } });
  await settle();
  expect(received(other.seen, 'position')).toEqual([
    { type: 'position', position: { slide: 1, step: 0 } },
    { type: 'position', position: { slide: 2, step: 0 } },
  ]);
});

test('a variant key renders the previews in the other variant and posts it', async () => {
  mount();
  const other = otherWindow();
  press('l');
  expect(shownPage('current')?.dataset.layout).toBe('monolith');
  await settle();
  expect(received(other.seen, 'variant')).toEqual([{ type: 'variant', variant: 'monolith' }]);
});

test('follows the position and the variant that another window posts, without echo', async () => {
  mount();
  const other = otherWindow();
  other.channel.post({ type: 'position', position: { slide: 1, step: 1 } });
  other.channel.post({ type: 'variant', variant: 'monolith' });
  await settle();
  expect(shownPage('current')).toMatchObject({
    dataset: { slide: '2', step: '2', layout: 'monolith' },
  });
  expect(location.hash).toBe('#/2/2');
  expect(received(other.seen, 'position')).toEqual([]);
  expect(received(other.seen, 'variant')).toEqual([]);
});

test('answers hello with its position and variant', async () => {
  localStorage.setItem(VARIANT_STORAGE_KEY, 'monolith');
  mount('#/2/2');
  const other = otherWindow();
  other.channel.post({ type: 'hello' });
  await settle();
  expect(other.seen.map(({ from: _from, ...rest }) => rest)).toEqual([
    { type: 'position', position: { slide: 1, step: 1 } },
    { type: 'variant', variant: 'monolith' },
  ]);
});

test('a remount with a shorter deck keeps the position, clamped to the new deck', () => {
  mount('#/3');
  const previous = handle;
  expect(previous?.position).toEqual({ slide: 2, step: 0 });
  previous?.dispose();
  // A development remount after the last slide was deleted, as the presenter entry does it.
  handle = mountPresenter({
    deck: makeDeck([{ steps: 1 }, { steps: 2 }]),
    notes,
    root,
    view: window,
    channelFactory: bus.factory,
    ...(previous === null ? {} : { position: previous.position }),
  });
  expect(shownPage('current')).toMatchObject({ dataset: { slide: '2', step: '1' } });
  expect(handle.position).toEqual({ slide: 1, step: 0 });
  expect(location.hash).toBe('#/2');
});

test('the fixed-stage checkbox adds ?stage=fixed to the audience URL', async () => {
  const open = vi.spyOn(window, 'open').mockReturnValue(null);
  mount('#/2');
  const button = root.querySelector<HTMLButtonElement>('.presenter-open');
  const checkbox = root.querySelector<HTMLInputElement>('.presenter-fixed input');
  expect(button?.textContent).toBe('Open audience window');
  expect(checkbox?.parentElement?.textContent).toBe('Fixed 1920×1080 stage');

  button?.click();
  await settle();
  checkbox?.click();
  button?.click();
  await settle();

  const urls = open.mock.calls.map(([url]) => new URL(String(url)));
  expect(urls.map((url) => [url.pathname, url.search, url.hash])).toEqual([
    ['/index.html', '', '#/2'],
    ['/index.html', '?stage=fixed', '#/2'],
  ]);
  expect(open.mock.calls[0]?.[1]).toBe('prismdeck-audience');
});

test('counts the elapsed time from the first slide after the first', () => {
  const now = vi.spyOn(window.performance, 'now').mockReturnValue(1000);
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  try {
    mount();
    now.mockReturnValue(5000);
    vi.advanceTimersByTime(1000);
    expect(root.querySelector('.presenter-elapsed')?.textContent).toBe('0:00');
    press('ArrowRight');
    now.mockReturnValue(5000 + 65_000);
    vi.advanceTimersByTime(1000);
    expect(root.querySelector('.presenter-elapsed')?.textContent).toBe('1:05');
  } finally {
    vi.useRealTimers();
  }
});

test('dispose empties the root, leaves the channel and stops following keys', async () => {
  mount();
  handle?.dispose();
  handle = null;
  expect(root.childElementCount).toBe(0);
  expect(bus.openPorts(CHANNEL)).toBe(0);
  press('ArrowRight');
  await settle();
  expect(location.hash).toBe('#/1');
});

test('asks to allow pop-ups when the browser blocks the audience window', async () => {
  const open = vi.spyOn(window, 'open').mockReturnValue(null);
  mount();
  const button = root.querySelector<HTMLButtonElement>('.presenter-open');
  const message = (): HTMLElement | null =>
    root.querySelector<HTMLElement>('.presenter-popup-blocked');
  expect(message()?.hidden).toBe(true);

  button?.click();
  await settle();
  expect(message()?.hidden).toBe(false);
  expect(message()?.textContent).toBe(
    'The browser blocked the audience window. Allow pop-ups for this page and try again.',
  );

  open.mockReturnValue(window);
  button?.click();
  await settle();
  expect(message()?.hidden).toBe(true);
});

test('keeps the variant in the storage of its view', () => {
  const stored = new Map<string, string>([[VARIANT_STORAGE_KEY, 'monolith']]);
  const storage: Pick<Storage, 'getItem' | 'setItem'> = {
    getItem: (key) => stored.get(key) ?? null,
    setItem: (key, value) => {
      stored.set(key, value);
    },
  };
  const view = new Proxy(window, {
    get: (target, property) =>
      property === 'localStorage' ? storage : Reflect.get(target, property),
  });
  mount('', { view });
  expect(shownPage('current')?.dataset.layout).toBe('monolith');
  press('l');
  expect(stored.get(VARIANT_STORAGE_KEY)).toBe('keynote');
  expect(localStorage.getItem(VARIANT_STORAGE_KEY)).toBeNull();
});

test('works without sync where BroadcastChannel is missing', () => {
  vi.stubGlobal('BroadcastChannel', undefined);
  expect(() => mount('', { defaultChannel: true })).not.toThrow();
  press('ArrowRight');
  expect(shownPage('current')).toMatchObject({ dataset: { slide: '2', step: '1' } });
});

test('counts the elapsed time from the mount when it mounts after the first slide', () => {
  const now = vi.spyOn(window.performance, 'now').mockReturnValue(1000);
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  try {
    mount('#/2');
    now.mockReturnValue(1000 + 65_000);
    vi.advanceTimersByTime(1000);
    expect(root.querySelector('.presenter-elapsed')?.textContent).toBe('1:05');
  } finally {
    vi.useRealTimers();
  }
});
