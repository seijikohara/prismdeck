// @vitest-environment happy-dom
import type { Variant } from '../../../src/deck-data.ts';
import { StaticDisplay } from '../../../src/runtime/fallback/static-display.ts';
import type { ViewState } from '../../../src/runtime/stage/types.ts';
import { makeDeck } from '../deck/decks.ts';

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
