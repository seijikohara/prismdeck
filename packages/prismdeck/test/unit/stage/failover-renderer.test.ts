import { makeDeck } from '../deck/decks.ts';
import type { DeckData } from '../../../src/deck-data.ts';
import {
  FailoverRenderer,
  FallbackRequested,
} from '../../../src/runtime/stage/failover-renderer.ts';
import type { Renderer, TransitionKind, ViewState } from '../../../src/runtime/stage/types.ts';

type Call = readonly [name: string, ...args: unknown[]];

/** A renderer that records its calls; `hold` keeps `show` running until `release`. */
class RecordingRenderer implements Renderer {
  readonly calls: Call[] = [];
  hold = false;
  #release: (() => void) | null = null;
  mountError: unknown = null;
  readonly mode: 'canvas' | 'static';

  constructor(mode: 'canvas' | 'static') {
    this.mode = mode;
  }

  mount(view: ViewState): Promise<void> {
    this.calls.push(['mount', view]);
    return this.mountError === null ? Promise.resolve() : Promise.reject(this.mountError);
  }

  show(view: ViewState, kind: TransitionKind): Promise<void> {
    this.calls.push(['show', view, kind]);
    if (!this.hold) {
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      this.#release = resolve;
    });
  }

  setOverview(on: boolean, leaveTo?: ViewState): Promise<void> {
    this.calls.push(leaveTo === undefined ? ['setOverview', on] : ['setOverview', on, leaveTo]);
    return Promise.resolve();
  }

  updateDeck(deck: DeckData, view: ViewState): Promise<void> {
    this.calls.push(['updateDeck', deck, view]);
    return Promise.resolve();
  }

  dispose(): void {
    this.calls.push(['dispose']);
  }

  release(): void {
    this.#release?.();
  }
}

function at(slide: number, step = 0): ViewState {
  return { slide, step, variant: 'keynote' };
}

function notCreated(): never {
  throw new Error('the primary renderer was not created');
}

function setup() {
  const primary = new RecordingRenderer('canvas');
  const fallback = new RecordingRenderer('static');
  let fail: (error: unknown) => void = notCreated;
  let fallbacks = 0;
  const renderer = new FailoverRenderer({
    primary: (callback) => {
      fail = callback;
      return primary;
    },
    fallback: () => {
      fallbacks += 1;
      return fallback;
    },
  });
  return {
    renderer,
    primary,
    fallback,
    fail: (error: unknown) => fail(error),
    fallbacks: () => fallbacks,
  };
}

const reported: unknown[] = [];

beforeEach(() => {
  reported.length = 0;
  vi.stubGlobal('reportError', (error: unknown) => reported.push(error));
});

afterEach(() => {
  vi.unstubAllGlobals();
});

test('passes every call to the primary renderer while it works', async () => {
  const { renderer, primary, fallbacks } = setup();
  const deck = makeDeck([{}, {}]);
  await renderer.mount(at(0));
  await renderer.show(at(1), 'page');
  await renderer.setOverview(true);
  await renderer.setOverview(false, at(0));
  await renderer.updateDeck(deck, at(1));
  expect(renderer.mode).toBe('canvas');
  expect(primary.calls).toEqual([
    ['mount', at(0)],
    ['show', at(1), 'page'],
    ['setOverview', true],
    ['setOverview', false, at(0)],
    ['updateDeck', deck, at(1)],
  ]);
  expect(fallbacks()).toBe(0);
});

test('switches to the fallback for good and shows the latest requested view', async () => {
  const { renderer, primary, fallback, fail, fallbacks } = setup();
  await renderer.mount(at(0));
  primary.hold = true;
  const running = renderer.show(at(2), 'page');
  const failure = new Error('device lost');
  fail(failure);
  await running;

  expect(renderer.mode).toBe('static');
  expect(primary.calls.at(-1)).toEqual(['dispose']);
  expect(fallback.calls).toEqual([['mount', at(2)]]);
  expect(reported).toEqual([failure]);

  fail(new Error('later failure'));
  await renderer.show(at(1), 'page');
  expect(fallbacks()).toBe(1);
  expect(reported).toEqual([failure]);
  expect(fallback.calls.at(-1)).toEqual(['show', at(1), 'page']);
  primary.release();
});

test('a FallbackRequested switch is not reported as an error', async () => {
  const { renderer, fallback, fail } = setup();
  await renderer.mount(at(1));
  fail(new FallbackRequested('the viewport is below 1024x640'));
  await renderer.show(at(1, 0), 'step');
  expect(renderer.mode).toBe('static');
  expect(fallback.calls[0]).toEqual(['mount', at(1)]);
  expect(reported).toEqual([]);
});

test('switches when the primary renderer cannot mount', async () => {
  const { renderer, primary, fallback } = setup();
  const failure = new Error('no adapter');
  primary.mountError = failure;
  await renderer.mount(at(1));
  expect(renderer.mode).toBe('static');
  expect(fallback.calls).toEqual([['mount', at(1)]]);
  expect(reported).toEqual([failure]);
});

test('a switch before mount mounts the fallback at the view mount asks for', async () => {
  const { renderer, primary, fallback, fail } = setup();
  fail(new Error('device lost'));
  await renderer.mount(at(1));
  expect(primary.calls).toEqual([['dispose']]);
  expect(fallback.calls).toEqual([['mount', at(1)]]);
});

test('tells its listeners once the fallback shows after a switch', async () => {
  const { renderer, fallback, fail } = setup();
  const heard: unknown[][] = [];
  renderer.onFailOver(() => heard.push(fallback.calls.map(([name]) => name)));
  await renderer.mount(at(0));
  expect(heard).toEqual([]);
  fail(new FallbackRequested('the viewport is below 1024x640'));
  await renderer.show(at(1), 'page');
  fail(new Error('later failure'));
  await renderer.show(at(2), 'page');
  expect(heard).toEqual([['mount']]);
});

test('disposes the renderer in use', async () => {
  const { renderer, primary, fallback, fail } = setup();
  await renderer.mount(at(0));
  fail(new Error('device lost'));
  await renderer.show(at(0), 'page');
  renderer.dispose();
  expect(primary.calls.filter(([name]) => name === 'dispose')).toHaveLength(1);
  expect(fallback.calls.at(-1)).toEqual(['dispose']);
});
