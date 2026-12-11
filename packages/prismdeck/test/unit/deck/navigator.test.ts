import type { DeckData } from '../../../src/deck-data.ts';
import { Navigator } from '../../../src/runtime/deck/navigator.ts';
import { next, overviewTarget } from '../../../src/runtime/deck/position.ts';
import type { Renderer, TransitionKind, ViewState } from '../../../src/runtime/stage/types.ts';
import { deckOf, makeDeck } from './decks.ts';

interface Pending {
  readonly resolve: () => void;
  readonly reject: (error: unknown) => void;
}

interface ShowCall extends Pending {
  readonly view: ViewState;
  readonly kind: TransitionKind;
}

interface OverviewCall extends Pending {
  readonly args: readonly unknown[];
}

interface UpdateCall extends Pending {
  readonly deck: DeckData;
  readonly view: ViewState;
}

/** A renderer whose moves run until the test settles them. */
class FakeRenderer implements Renderer {
  readonly mode = 'canvas';
  readonly shows: ShowCall[] = [];
  readonly overviews: OverviewCall[] = [];

  mount(): Promise<void> {
    return Promise.resolve();
  }

  show(view: ViewState, kind: TransitionKind): Promise<void> {
    return new Promise((resolve, reject) => {
      this.shows.push({ view, kind, resolve, reject });
    });
  }

  setOverview(...args: [on: boolean, leaveTo?: ViewState]): Promise<void> {
    return new Promise((resolve, reject) => {
      this.overviews.push({ args, resolve, reject });
    });
  }

  readonly updates: UpdateCall[] = [];

  updateDeck(deck: DeckData, view: ViewState): Promise<void> {
    return new Promise((resolve, reject) => {
      this.updates.push({ deck, view, resolve, reject });
    });
  }

  disposed = false;

  dispose(): void {
    this.disposed = true;
  }

  showCall(index: number): ShowCall {
    const call = this.shows[index];
    if (call === undefined) {
      throw new Error(`no show call at ${index}`);
    }
    return call;
  }

  updateCall(index: number): UpdateCall {
    const call = this.updates[index];
    if (call === undefined) {
      throw new Error(`no updateDeck call at ${index}`);
    }
    return call;
  }

  overviewCall(index: number): OverviewCall {
    const call = this.overviews[index];
    if (call === undefined) {
      throw new Error(`no setOverview call at ${index}`);
    }
    return call;
  }
}

/**
 * Lets pending promise callbacks run: a task runs only once the microtask queue is empty, so
 * every promise chain the navigator started settles first, however many hops it takes.
 */
async function flush(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0));
}

const deck: DeckData = makeDeck([{ steps: 1 }, { steps: 2 }, { steps: 1 }, { steps: 1 }]);

function at(slide: number, step = 0): ViewState {
  return { slide, step, variant: 'keynote' };
}

const INITIAL = at(0);

function setup(initial: ViewState = INITIAL) {
  const renderer = new FakeRenderer();
  const changes: ViewState[] = [];
  const navigator = new Navigator({
    renderer,
    deck,
    initial,
    onChange: (changed) => changes.push(changed),
  });
  return { renderer, changes, navigator };
}

/** Enters the overview from `initial` and lets the renderer land there. */
async function inOverview(initial: ViewState = INITIAL) {
  const harness = setup(initial);
  harness.navigator.toggleOverview();
  harness.renderer.overviewCall(0).resolve();
  await flush();
  return harness;
}

test('starts at the initial view, out of the overview', () => {
  const { navigator } = setup(at(1, 1));
  expect(navigator.current).toEqual(at(1, 1));
  expect(navigator.target).toEqual(at(1, 1));
  expect(navigator.overview).toBe(false);
});

test('shows a requested view, then makes it current and calls onChange', async () => {
  const { renderer, changes, navigator } = setup();
  navigator.request(at(1), 'page');
  expect(renderer.shows.map((call) => [call.view, call.kind])).toEqual([[at(1), 'page']]);
  expect(navigator.current).toEqual(INITIAL);
  expect(changes).toEqual([]);

  renderer.showCall(0).resolve();
  await flush();
  expect(navigator.current).toEqual(at(1));
  expect(changes).toEqual([at(1)]);
});

test('keeps only the latest request while a move runs', async () => {
  const { renderer, changes, navigator } = setup();
  navigator.request(at(1), 'page');
  navigator.request(at(1, 1), 'step');
  navigator.request(at(2), 'page');
  expect(renderer.shows).toHaveLength(1);

  renderer.showCall(0).resolve();
  await flush();
  expect(renderer.shows.map((call) => [call.view, call.kind])).toEqual([
    [at(1), 'page'],
    [at(2), 'page'],
  ]);

  renderer.showCall(1).resolve();
  await flush();
  expect(renderer.shows).toHaveLength(2);
  expect(navigator.current).toEqual(at(2));
  expect(changes).toEqual([at(1), at(2)]);
});

test('reports the latest request as target, so key presses chain from it', async () => {
  const { renderer, navigator } = setup();
  const advance = () => {
    const pos = next(navigator.target, deck);
    if (pos === null) {
      throw new Error('no next position');
    }
    navigator.request({ ...pos, variant: navigator.target.variant }, 'page');
  };

  advance();
  expect(navigator.target).toEqual(at(1));
  advance();
  advance();
  expect(navigator.target).toEqual(at(2));
  expect(navigator.current).toEqual(INITIAL);

  renderer.showCall(0).resolve();
  await flush();
  renderer.showCall(1).resolve();
  await flush();
  expect(renderer.shows.map((call) => call.view)).toEqual([at(1), at(2)]);
  expect(navigator.current).toEqual(at(2));
  expect(navigator.target).toEqual(at(2));
});

test('does nothing for a request of the view it is already headed to', async () => {
  const { renderer, changes, navigator } = setup();
  navigator.request(INITIAL, 'page');
  expect(renderer.shows).toHaveLength(0);

  navigator.request(at(1), 'page');
  navigator.request(at(2), 'page');
  navigator.request(at(1), 'page');
  renderer.showCall(0).resolve();
  await flush();
  expect(renderer.shows).toHaveLength(1);
  expect(changes).toEqual([at(1)]);
});

test('runs a request made after the queue drains at once', async () => {
  const { renderer, navigator } = setup();
  navigator.request(at(1), 'page');
  renderer.showCall(0).resolve();
  await flush();

  const monolith: ViewState = { ...at(1), variant: 'monolith' };
  navigator.request(monolith, 'variant');
  expect(renderer.showCall(1)).toMatchObject({ view: monolith, kind: 'variant' });
  renderer.showCall(1).resolve();
  await flush();
  expect(navigator.current).toEqual(monolith);
});

test('shows the recap card of an end slide as one more step', async () => {
  const renderer = new FakeRenderer();
  const recapDeck = makeDeck([{ steps: 1 }, { layout: 'end', steps: 1, recap: true }]);
  const navigator = new Navigator({
    renderer,
    deck: recapDeck,
    initial: at(1),
    onChange: () => {},
  });
  const recapCard = next(at(1), recapDeck);
  expect(recapCard).toEqual({ slide: 1, step: 1 });
  navigator.request(at(1, 1), 'step');
  renderer.showCall(0).resolve();
  await flush();
  expect(navigator.current).toEqual(at(1, 1));
  expect(() => navigator.request(at(1, 2), 'step')).toThrow(RangeError);
});

test('rejects a view outside the deck without calling the renderer', () => {
  const { renderer, navigator } = setup();
  expect(() => navigator.request(at(4), 'page')).toThrow(RangeError);
  expect(() => navigator.request(at(0, 1), 'step')).toThrow(RangeError);
  expect(() => navigator.request(at(-1), 'page')).toThrow(RangeError);
  expect(renderer.shows).toHaveLength(0);
});

test('keeps draining the queue and reports the error when a move fails', async () => {
  const reported: unknown[] = [];
  vi.stubGlobal('reportError', (error: unknown) => reported.push(error));
  try {
    const { renderer, changes, navigator } = setup();
    const failure = new Error('device lost');
    navigator.request(at(1), 'page');
    navigator.request(at(2), 'page');
    renderer.showCall(0).reject(failure);
    await flush();
    expect(reported).toEqual([failure]);
    expect(changes).toEqual([at(1)]);

    expect(renderer.showCall(1).view).toEqual(at(2));
    renderer.showCall(1).resolve();
    await flush();
    expect(navigator.current).toEqual(at(2));
    expect(changes).toEqual([at(1), at(2)]);
  } finally {
    vi.unstubAllGlobals();
  }
});

test('enters the overview over the current view without a change of view', async () => {
  const { renderer, changes, navigator } = setup();
  navigator.toggleOverview();
  expect(navigator.overview).toBe(true);
  expect(renderer.overviews.map((call) => call.args)).toEqual([[true]]);
  renderer.overviewCall(0).resolve();
  await flush();
  expect(navigator.current).toEqual(INITIAL);
  expect(changes).toEqual([]);
});

test('a request for a view in the overview leaves it straight to that view', async () => {
  const { renderer, changes, navigator } = await inOverview();
  const neighbor = overviewTarget('next', navigator.target, deck);
  expect(neighbor).toEqual({ slide: 1, step: 0 });

  navigator.request(at(1), 'page');
  expect(navigator.overview).toBe(false);
  expect(renderer.overviews.map((call) => call.args)).toEqual([[true], [false, at(1)]]);
  expect(renderer.shows).toHaveLength(0);

  renderer.overviewCall(1).resolve();
  await flush();
  expect(renderer.shows).toHaveLength(0);
  expect(navigator.current).toEqual(at(1));
  expect(changes).toEqual([at(1)]);

  navigator.toggleOverview();
  expect(renderer.overviews.map((call) => call.args)).toEqual([[true], [false, at(1)], [true]]);
});

async function leaveWith(command: 'toggleOverview' | 'leaveOverview') {
  const { renderer, changes, navigator } = await inOverview(at(1, 1));
  navigator[command]();
  const leaving = navigator.overview;
  renderer.overviewCall(1).resolve();
  await flush();
  return {
    leaving,
    overviewCalls: renderer.overviews.map((call) => call.args),
    shows: renderer.shows.length,
    current: navigator.current,
    changes,
  };
}

test('O and Escape leave the overview back to the slide it was entered from', async () => {
  const expected = {
    leaving: false,
    overviewCalls: [[true], [false]],
    shows: 0,
    current: at(1, 1),
    changes: [],
  };
  expect(await leaveWith('toggleOverview')).toEqual(expected);
  expect(await leaveWith('leaveOverview')).toEqual(expected);
});

test('Escape outside the overview does nothing', () => {
  const { renderer, navigator } = setup();
  navigator.leaveOverview();
  expect(renderer.overviews).toHaveLength(0);
  expect(navigator.overview).toBe(false);
});

test('a request made while the overview opens leaves it once it is open', async () => {
  const { renderer, changes, navigator } = setup();
  navigator.toggleOverview();
  navigator.request(at(1), 'page');
  expect(navigator.overview).toBe(false);
  expect(navigator.target).toEqual(at(1));

  renderer.overviewCall(0).resolve();
  await flush();
  expect(renderer.overviews.map((call) => call.args)).toEqual([[true], [false, at(1)]]);
  renderer.overviewCall(1).resolve();
  await flush();
  expect(renderer.shows).toHaveLength(0);
  expect(navigator.current).toEqual(at(1));
  expect(changes).toEqual([at(1)]);
});

test('O pressed during a move opens the overview over its destination', async () => {
  const { renderer, navigator } = setup();
  navigator.request(at(1), 'page');
  navigator.request(at(2), 'page');
  navigator.toggleOverview();
  expect(navigator.overview).toBe(true);
  expect(navigator.target).toEqual(at(2));

  renderer.showCall(0).resolve();
  await flush();
  expect(renderer.showCall(1)).toMatchObject({ view: at(2), kind: 'page' });
  expect(renderer.overviews).toHaveLength(0);
  renderer.showCall(1).resolve();
  await flush();
  expect(renderer.overviews.map((call) => call.args)).toEqual([[true]]);
  renderer.overviewCall(0).resolve();
  await flush();
  expect(navigator.current).toEqual(at(2));
  expect(navigator.overview).toBe(true);
});

test('O pressed twice during a move leaves nothing to run', async () => {
  const { renderer, navigator } = setup();
  navigator.request(at(1), 'page');
  navigator.toggleOverview();
  navigator.toggleOverview();
  expect(navigator.overview).toBe(false);
  renderer.showCall(0).resolve();
  await flush();
  expect(renderer.overviews).toHaveLength(0);
  expect(renderer.shows).toHaveLength(1);
});

/** A navigator over a deck whose slides carry `ids`, one step each, at `initial`. */
function setupWithIds(ids: readonly string[], initial: ViewState = INITIAL) {
  const renderer = new FakeRenderer();
  const changes: ViewState[] = [];
  const navigator = new Navigator({
    renderer,
    deck: deckOf(ids),
    initial,
    onChange: (changed) => changes.push(changed),
  });
  return { renderer, changes, navigator };
}

test('adopt takes a view that the stage shows already, without a renderer call', async () => {
  const { renderer, changes, navigator } = setup();
  expect(navigator.adopt(at(2))).toBe(true);
  expect(navigator.current).toEqual(at(2));
  expect(navigator.target).toEqual(at(2));
  expect(navigator.adopt(at(2))).toBe(false);
  expect(renderer.shows).toEqual([]);
  expect(changes).toEqual([]);

  // A request after it moves from the adopted view.
  navigator.request(at(3), 'page');
  renderer.showCall(0).resolve();
  await flush();
  expect(changes).toEqual([at(3)]);
  expect(() => navigator.adopt(at(4))).toThrow(RangeError);
});

test('adopt does nothing while a change runs or waits, or in the overview', async () => {
  const { renderer, navigator } = setup();
  navigator.request(at(1), 'page');
  expect(navigator.adopt(at(2))).toBe(false);
  renderer.showCall(0).resolve();
  await flush();
  expect(navigator.current).toEqual(at(1));

  navigator.toggleOverview();
  renderer.overviewCall(0).resolve();
  await flush();
  expect(navigator.adopt(at(2))).toBe(false);
  expect(navigator.current).toEqual(at(1));
});

test('adopt ignores a card of the previous deck while the deck update waits or runs', async () => {
  const { renderer, navigator } = setupWithIds(['a', 'b', 'c'], at(0));
  navigator.replaceDeck(deckOf(['a', 'b']));
  expect(navigator.adopt(at(2))).toBe(false);
  renderer.updateCall(0).resolve();
  await flush();

  navigator.request(at(1), 'page');
  navigator.replaceDeck(deckOf(['a']));
  expect(navigator.adopt(at(1))).toBe(false);
  renderer.showCall(0).resolve();
  await flush();
  renderer.updateCall(1).resolve();
  await flush();
  expect(navigator.current).toEqual(at(0));
});

test('a request that replaces a waiting jump and leaves the slide reached first stays a jump', async () => {
  const { renderer, navigator } = setup(at(1, 1));
  navigator.request(at(2), 'page');
  navigator.request(at(0), 'jump');
  // → from the jump's destination: a step to slide 1, the neighbor of slide 2 reached first.
  navigator.request(at(1), 'page');
  renderer.showCall(0).resolve();
  await flush();
  expect(renderer.showCall(1)).toMatchObject({ view: at(1), kind: 'jump' });
  renderer.showCall(1).resolve();
  await flush();

  // A request that stays on the slide reached first keeps its kind.
  navigator.request(at(1, 1), 'step');
  navigator.request(at(0), 'jump');
  navigator.request(at(1), 'page');
  renderer.showCall(2).resolve();
  await flush();
  expect(renderer.shows.map((call) => [call.view, call.kind]).slice(2)).toEqual([
    [at(1, 1), 'step'],
    [at(1), 'page'],
  ]);
});

test('replaceDeck shows the slide with the same id in the new deck', async () => {
  const { renderer, changes, navigator } = setupWithIds(['a', 'b', 'c'], at(1));
  const updated = deckOf(['a', 'x', 'b', 'c']);
  navigator.replaceDeck(updated);
  expect(navigator.target).toEqual(at(2));
  expect(renderer.updates.map((call) => [call.deck, call.view])).toEqual([[updated, at(2)]]);

  renderer.updateCall(0).resolve();
  await flush();
  expect(navigator.current).toEqual(at(2));
  expect(changes).toEqual([at(2)]);
});

test('replaceDeck keeps the index, clamped, when the slide is gone', async () => {
  const { renderer, changes, navigator } = setupWithIds(['a', 'b', 'c'], at(2));
  navigator.replaceDeck(deckOf(['a', 'b']));
  renderer.updateCall(0).resolve();
  await flush();
  expect(navigator.current).toEqual(at(1));
  expect(changes).toEqual([at(1)]);
});

test('replaceDeck reports an unchanged view, so the caller redraws for the new deck', async () => {
  const { renderer, changes, navigator } = setupWithIds(['a', 'b'], at(1));
  navigator.replaceDeck(deckOf(['a', 'b']));
  renderer.updateCall(0).resolve();
  await flush();
  expect(changes).toEqual([at(1)]);
});

test('replaceDeck during a move follows the latest request and runs after the move', async () => {
  const { renderer, changes, navigator } = setupWithIds(['a', 'b', 'c']);
  navigator.request(at(1), 'page');
  navigator.request(at(2), 'page');
  navigator.replaceDeck(deckOf(['c', 'a', 'b']));
  expect(navigator.target).toEqual(at(0));
  expect(renderer.updates).toHaveLength(0);

  renderer.showCall(0).resolve();
  await flush();
  expect(renderer.shows).toHaveLength(1);
  expect(renderer.updateCall(0).view).toEqual(at(0));
  renderer.updateCall(0).resolve();
  await flush();
  // The move reached slide 1 of the old deck, which `onChange` does not hear of.
  expect(changes).toEqual([at(0)]);
  expect(navigator.current).toEqual(at(0));
});

test('a move whose deck an update replaced reports no view of the old deck', async () => {
  const { renderer, changes, navigator } = setupWithIds(['a', 'b', 'c', 'd']);
  navigator.request(at(3), 'page');
  // Slide d moves to index 0; index 3 is past the end of the new deck.
  navigator.replaceDeck(deckOf(['d', 'a']));

  renderer.showCall(0).resolve();
  await flush();
  expect(changes).toEqual([]);
  renderer.updateCall(0).resolve();
  await flush();
  expect(changes).toEqual([at(0)]);
  expect(navigator.current).toEqual(at(0));
});

test('leaving the overview for a view whose deck an update replaced reports no view of the old deck', async () => {
  const { renderer, changes, navigator } = setupWithIds(['a', 'b', 'c']);
  navigator.toggleOverview();
  renderer.overviewCall(0).resolve();
  await flush();
  navigator.request(at(2), 'page');
  expect(renderer.overviewCall(1).args).toEqual([false, at(2)]);
  navigator.replaceDeck(deckOf(['c', 'a']));

  renderer.overviewCall(1).resolve();
  await flush();
  expect(renderer.shows).toHaveLength(0);
  expect(changes).toEqual([]);
  renderer.updateCall(0).resolve();
  await flush();
  expect(changes).toEqual([at(0)]);
});

test('a request after replaceDeck uses the new deck and runs after the update', async () => {
  const { renderer, navigator } = setupWithIds(['a', 'b']);
  navigator.replaceDeck(deckOf(['a', 'b', 'c']));
  navigator.request(at(2), 'page');
  expect(renderer.shows).toHaveLength(0);

  renderer.updateCall(0).resolve();
  await flush();
  expect(renderer.showCall(0).view).toEqual(at(2));
  renderer.showCall(0).resolve();
  await flush();
  expect(navigator.current).toEqual(at(2));
});

test('a request for the view of a running move still runs after a queued deck update', async () => {
  const { renderer, navigator } = setupWithIds(['a', 'b', 'c']);
  navigator.request(at(1), 'page');
  navigator.replaceDeck(deckOf(['b', 'a', 'c']));
  expect(navigator.target).toEqual(at(0));
  navigator.request(at(1), 'page');
  expect(navigator.target).toEqual(at(1));

  renderer.showCall(0).resolve();
  await flush();
  renderer.updateCall(0).resolve();
  await flush();
  expect(renderer.showCall(1).view).toEqual(at(1));
  renderer.showCall(1).resolve();
  await flush();
  expect(navigator.current).toEqual(at(1));
});

test('replaceDeck in the overview leaves it before the update', async () => {
  const { renderer, navigator } = setupWithIds(['a', 'b'], at(1));
  navigator.toggleOverview();
  renderer.overviewCall(0).resolve();
  await flush();

  navigator.replaceDeck(deckOf(['b']));
  expect(navigator.overview).toBe(false);
  expect(renderer.overviewCall(1).args).toEqual([false]);
  renderer.overviewCall(1).resolve();
  await flush();
  expect(renderer.updateCall(0).view).toEqual(at(0));
  renderer.updateCall(0).resolve();
  await flush();
  expect(navigator.current).toEqual(at(0));
  expect(navigator.overview).toBe(false);
});
