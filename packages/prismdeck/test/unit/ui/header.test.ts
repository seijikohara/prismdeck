// @vitest-environment happy-dom
import { PRESETS } from '../../../src/config/presets.ts';
import type { DeckData, SlideData, Variant } from '../../../src/deck-data.ts';
import type { ViewState } from '../../../src/runtime/stage/types.ts';
import { mountHeader } from '../../../src/runtime/ui/header.ts';
import { makeDeck } from '../deck/decks.ts';

const SPECTRUM_GRADIENT = `linear-gradient(90deg, ${PRESETS.neon.colors.spectrum.join(', ')})`;

const base = makeDeck([{}, {}, {}]);

/** Slide `index` of `base` with `change` applied. */
function slideWith(index: number, change: Partial<SlideData> = {}): SlideData {
  const found = base.slides[index];
  if (found === undefined) {
    throw new Error(`no slide at ${index}`);
  }
  return { ...found, ...change };
}

const deck: DeckData = {
  ...base,
  title: 'Shipping small',
  slides: [
    slideWith(0),
    slideWith(1, { accent: { a: '#00a8ff', b: '#00f0e0' } }),
    slideWith(2, { spectrum: true }),
  ],
};

function at(slide: number, variant: Variant = 'keynote'): ViewState {
  return { slide, step: 0, variant };
}

function setup() {
  const root = document.createElement('div');
  document.body.replaceChildren(root);
  const picked: Variant[] = [];
  const header = mountHeader(root, { deck, onVariant: (variant) => picked.push(variant) });
  const items = [...header.element.querySelectorAll<HTMLElement>('.indicator li')];
  const buttons = [...header.element.querySelectorAll<HTMLButtonElement>('button')];
  return { root, header, items, buttons, picked };
}

function button(buttons: readonly HTMLButtonElement[], variant: Variant): HTMLButtonElement {
  const found = buttons.find((candidate) => candidate.dataset.variant === variant);
  if (found === undefined) {
    throw new Error(`no ${variant} button`);
  }
  return found;
}

test('mounts a header with the deck title as the wordmark in the full spectrum', () => {
  const { root, header } = setup();
  expect(header.element.parentElement).toBe(root);
  expect(header.element.querySelector('.header-wordmark')?.textContent).toBe('Shipping small');
  expect(header.element.style.getPropertyValue('--spectrum')).toBe(SPECTRUM_GRADIENT);
});

test('shows one indicator item per slide with its accent gradient', () => {
  const { items } = setup();
  expect(items.map((item) => item.style.getPropertyValue('--dot'))).toEqual([
    'linear-gradient(90deg, #ff2bd6, #a033ff)',
    'linear-gradient(90deg, #00a8ff, #00f0e0)',
    SPECTRUM_GRADIENT,
  ]);
  expect(items.map((item) => item.textContent)).toEqual(['Slide 1', 'Slide 2', 'Slide 3']);
});

test('marks the current item with aria-current="step"', () => {
  const { header, items } = setup();
  header.update(at(1));
  expect(items.map((item) => item.getAttribute('aria-current'))).toEqual([null, 'step', null]);
  header.update(at(2));
  expect(items.map((item) => item.getAttribute('aria-current'))).toEqual([null, null, 'step']);
});

test('ignores a view outside the deck', () => {
  const { header, items } = setup();
  header.update(at(1));
  header.update(at(7));
  expect(items.map((item) => item.getAttribute('aria-current'))).toEqual([null, null, null]);
});

test('presses the button of the variant shown and reports a pick of the other one', () => {
  const { header, buttons, picked } = setup();
  header.update(at(0, 'keynote'));
  expect(button(buttons, 'keynote').getAttribute('aria-pressed')).toBe('true');
  expect(button(buttons, 'monolith').getAttribute('aria-pressed')).toBe('false');

  button(buttons, 'keynote').click();
  expect(picked).toEqual([]);
  button(buttons, 'monolith').click();
  expect(picked).toEqual(['monolith']);

  header.update(at(0, 'monolith'));
  expect(button(buttons, 'monolith').getAttribute('aria-pressed')).toBe('true');
  expect(button(buttons, 'keynote').getAttribute('aria-pressed')).toBe('false');
});
