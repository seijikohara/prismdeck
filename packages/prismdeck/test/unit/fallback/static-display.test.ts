// @vitest-environment happy-dom
import type { Variant } from '../../../src/deck-data.ts';
import type { Position } from '../../../src/runtime/deck/position.ts';
import { StaticDisplay } from '../../../src/runtime/fallback/static-display.ts';
import type { ViewState } from '../../../src/runtime/stage/types.ts';
import { makeDeck } from '../deck/decks.ts';
import { openOtherWindow } from '../other-window.ts';
import {
  FakeIntersectionObserver,
  stubIntersectionObserver,
} from './fake-intersection-observer.ts';

const deck = makeDeck([{ steps: 1 }, { steps: 2 }, { steps: 1 }]);

function at(slide: number, step = 0, variant: Variant = 'keynote'): ViewState {
  return { slide, step, variant };
}

function setup() {
  const root = document.createElement('div');
  document.body.replaceChildren(root);
  const scrolled: Element[] = [];
  vi.spyOn(HTMLElement.prototype, 'scrollIntoView').mockImplementation(function record(
    this: HTMLElement,
  ) {
    scrolled.push(this);
  });
  return { root, scrolled, display: new StaticDisplay(root, deck) };
}

/** The step card of the one-based hash position `#/<slide>/<step>`. */
function card(root: HTMLElement, slide: number, step: number): Element | null {
  return root.querySelector(`.page[data-slide="${slide}"] > .step[data-step="${step}"]`);
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

test('runs in the static mode', () => {
  expect(setup().display.mode).toBe('static');
});

test('renders every step card in one column and scrolls the target into view', async () => {
  const { root, scrolled, display } = setup();
  await display.mount(at(1, 1));
  const column = root.querySelector('.static-display');
  expect(column?.querySelectorAll(':scope > .page')).toHaveLength(3);
  const steps = [...root.querySelectorAll<HTMLElement>('.step')];
  expect(steps).toHaveLength(4);
  expect(steps.some((step) => step.inert)).toBe(false);
  expect(scrolled).toEqual([card(root, 2, 2)]);
});

test('scrolls to the card of each view it shows', async () => {
  const { root, scrolled, display } = setup();
  await display.mount(at(0));
  await display.show(at(1), 'page');
  await display.show(at(1, 1), 'step');
  expect(scrolled).toEqual([card(root, 1, 1), card(root, 2, 1), card(root, 2, 2)]);
});

test('shows the recap card of an end slide as its last step and scrolls to it', async () => {
  const root = document.createElement('div');
  document.body.replaceChildren(root);
  const scrolled: Element[] = [];
  vi.spyOn(HTMLElement.prototype, 'scrollIntoView').mockImplementation(function record(
    this: HTMLElement,
  ) {
    scrolled.push(this);
  });
  const recapDeck = makeDeck([{ steps: 1 }, { layout: 'end', steps: 1, recap: true }]);
  const display = new StaticDisplay(root, recapDeck);
  await display.mount(at(1, 1));
  const recapCard = card(root, 2, 2);
  expect(recapCard?.querySelector('ul.recap')).not.toBeNull();
  expect(recapCard instanceof HTMLElement && recapCard.inert).toBe(false);
  expect(scrolled).toEqual([recapCard]);
});

test('renders the slides again in the variant of the view', async () => {
  const { root, display } = setup();
  await display.mount(at(0));
  const before = root.querySelector('.page');
  await display.show(at(0, 0, 'monolith'), 'variant');
  const pages = [...root.querySelectorAll<HTMLElement>('.page')];
  expect(pages.map((page) => page.dataset.layout)).toEqual(['monolith', 'monolith', 'monolith']);
  expect(pages[0]).not.toBe(before);
  expect(root.querySelectorAll('.static-display')).toHaveLength(1);
});

test('keeps the slides when only the position changes', async () => {
  const { root, display } = setup();
  await display.mount(at(0));
  const before = root.querySelector('.page');
  await display.show(at(2), 'page');
  expect(root.querySelector('.page')).toBe(before);
});

test('has no overview and resolves its requests at once', async () => {
  const { display } = setup();
  await display.mount(at(0));
  await expect(display.setOverview(true)).resolves.toBeUndefined();
  await expect(display.setOverview(false, at(1))).resolves.toBeUndefined();
});

test('renders a new deck and scrolls to the view of the new deck', async () => {
  const { root, scrolled, display } = setup();
  await display.mount(at(0));
  await display.updateDeck(makeDeck([{}, {}, {}, { steps: 3 }]), at(3, 2));
  expect(root.querySelectorAll('.page')).toHaveLength(4);
  expect(scrolled.at(-1)).toBe(card(root, 4, 3));
});

test('removes its column on dispose', async () => {
  const { root, display } = setup();
  await display.mount(at(0));
  display.dispose();
  expect(root.querySelector('.static-display')).toBeNull();
});

/** The options of each `scrollIntoView` call. */
function recordScrollOptions(): unknown[] {
  const options: unknown[] = [];
  vi.spyOn(HTMLElement.prototype, 'scrollIntoView').mockImplementation((arg) => {
    options.push(arg);
  });
  return options;
}

test('jumps to the card of the view at mount, and lets the page scroll smoothly afterwards', async () => {
  const root = document.createElement('div');
  document.body.replaceChildren(root);
  const options = recordScrollOptions();
  const display = new StaticDisplay(root, deck);
  await display.mount(at(1, 1));
  await display.show(at(2), 'page');
  // The page's `scroll-behavior: smooth` would animate a deep link from the top at mount.
  expect(options).toEqual([{ block: 'start', behavior: 'instant' }, { block: 'start' }]);
});

/** A display on a fresh root that records the positions it reports after a scroll. */
function scrolling() {
  const observer = stubIntersectionObserver();
  const root = document.createElement('div');
  document.body.replaceChildren(root);
  recordScrollOptions();
  const reported: Position[] = [];
  const display = new StaticDisplay(root, deck, {
    onScroll: (position) => reported.push(position),
  });
  return { root, display, reported, observer };
}

/** Lays `element` out across the middle of the viewport, or above it. */
function layOut(element: Element | null, crossesMiddle: boolean): void {
  const top = crossesMiddle ? 0 : -2 * window.innerHeight;
  vi.spyOn(element ?? document.body, 'getBoundingClientRect').mockReturnValue(
    DOMRect.fromRect({ x: 0, y: top, width: window.innerWidth, height: window.innerHeight }),
  );
}

test('reports each card that the reader scrolls across the middle of the viewport', async () => {
  const { root, display, reported, observer } = scrolling();
  await display.mount(at(0));
  expect(observer().options?.rootMargin).toBe('-50% 0px -50% 0px');
  // The card the display scrolled to is the view shown already.
  observer().cross(card(root, 1, 1));
  expect(reported).toEqual([]);

  observer().cross(card(root, 2, 1));
  observer().cross(card(root, 2, 2));
  observer().cross(null);
  observer().cross(card(root, 2, 2));
  expect(reported).toEqual([
    { slide: 1, step: 0 },
    { slide: 1, step: 1 },
  ]);
});

test('watches the middle line of the viewport of its own document, such as an iframe’s', async () => {
  const other = openOtherWindow();
  try {
    Reflect.set(other.view, 'IntersectionObserver', FakeIntersectionObserver);
    const otherDocument = other.view.document;
    const root = otherDocument.createElement('div');
    otherDocument.body.append(root);
    const display = new StaticDisplay(root, deck);
    expect(FakeIntersectionObserver.latest?.options).toEqual({
      root: otherDocument,
      rootMargin: '-50% 0px -50% 0px',
    });
    display.dispose();
  } finally {
    await other.close();
  }
});

test('reports no card on the way to the card it scrolls to', async () => {
  const { root, display, reported, observer } = scrolling();
  await display.mount(at(2));
  observer().cross(card(root, 3, 1));
  await display.show(at(0), 'page');
  observer().cross(card(root, 2, 2));
  observer().cross(card(root, 2, 1));
  observer().cross(card(root, 1, 1));
  expect(reported).toEqual([]);

  // After a change of variant, the new cards are observed.
  await display.show(at(0, 0, 'monolith'), 'variant');
  observer().cross(card(root, 1, 1));
  observer().cross(card(root, 2, 1));
  expect(reported).toEqual([{ slide: 1, step: 0 }]);
});

test('reports the card where a scroll that the reader took over comes to rest', async () => {
  const { root, display, reported, observer } = scrolling();
  await display.mount(at(0));
  observer().cross(card(root, 1, 1));
  await display.show(at(2), 'page');
  observer().cross(card(root, 2, 1));
  expect(reported).toEqual([]);

  layOut(card(root, 2, 1), true);
  document.dispatchEvent(new Event('scrollend'));
  expect(reported).toEqual([{ slide: 1, step: 0 }]);
});

test('at the end of an instant scroll, waits for the observer to report the card reached', async () => {
  const { root, display, reported, observer } = scrolling();
  await display.mount(at(0));
  observer().cross(card(root, 1, 1));
  // The observer has not reported the card reached yet: the card it reported last has left.
  await display.show(at(2), 'page');
  layOut(card(root, 1, 1), false);
  document.dispatchEvent(new Event('scrollend'));
  observer().cross(card(root, 3, 1));
  expect(reported).toEqual([]);
});

test('stops following the page on dispose', async () => {
  const { root, display, reported, observer } = scrolling();
  await display.mount(at(0));
  observer().cross(card(root, 1, 1));
  await display.show(at(2), 'page');
  observer().cross(card(root, 2, 1));
  const disconnect = vi.spyOn(observer(), 'disconnect');
  layOut(card(root, 2, 1), true);
  display.dispose();
  expect(disconnect).toHaveBeenCalled();
  document.dispatchEvent(new Event('scrollend'));
  expect(reported).toEqual([]);
});
