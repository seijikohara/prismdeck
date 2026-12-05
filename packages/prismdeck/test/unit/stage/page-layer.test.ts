// @vitest-environment happy-dom
import { makeDeck } from '../deck/decks.ts';
import type { DeckData } from '../../../src/deck-data.ts';
import { DRAWABLE } from '../../../src/runtime/detect.ts';
import type { ElementSnapshot, ElementTextureStore } from '../../../src/runtime/stage/backend.ts';
import { PageLayer } from '../../../src/runtime/stage/page-layer.ts';
import { textureExtent } from '../../../src/runtime/stage/texels.ts';

/**
 * A store that records its calls: an element shows a snapshot once uploaded, except the
 * `blank` ones, which have none to copy.
 */
class RecordingStore implements ElementTextureStore {
  readonly uploads: Element[] = [];
  readonly released: Element[] = [];
  readonly blank = new Set<Element>();
  readonly #shown = new Set<Element>();

  upload(element: Element): boolean {
    this.uploads.push(element);
    if (this.blank.has(element)) {
      return false;
    }
    this.#shown.add(element);
    return true;
  }

  snapshot(element: Element): ElementSnapshot | null {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- a tag, never drawn
    const texture = {} as GPUTexture;
    return this.#shown.has(element)
      ? { texture, extent: textureExtent({ width: 1, height: 1 }), version: 1 }
      : null;
  }

  release(element: Element): void {
    this.released.push(element);
    this.#shown.delete(element);
  }

  reset(): void {
    this.#shown.clear();
  }
}

/** A deck whose second slide has three steps and a keynote slab. */
function deckWithSlab(): DeckData {
  const deck = makeDeck([{}, { steps: 3 }]);
  const [first, second] = deck.slides;
  if (first === undefined || second === undefined) {
    throw new Error('the deck has two slides');
  }
  return { ...deck, slides: [first, { ...second, slabHtml: 'Fail small.' }] };
}

function layerOf(step = 0) {
  const canvas = document.createElement('canvas');
  const store = new RecordingStore();
  const layer = new PageLayer({
    canvas,
    deck: deckWithSlab(),
    view: { slide: 1, step, variant: 'keynote' },
    store,
  });
  return { canvas, store, layer };
}

test('holds the slide DOM inside the canvas with its step cards and hero drawable', () => {
  const { canvas, layer } = layerOf();
  expect(layer.root.parentElement).toBe(canvas);
  expect(layer.root.dataset.slide).toBe('2');
  expect(layer.steps).toHaveLength(3);
  expect(layer.hero?.classList.contains('slab-frame')).toBe(true);
  expect(layer.drawables).toEqual([...layer.steps, layer.hero]);
  for (const element of layer.drawables) {
    expect(element.hasAttribute(DRAWABLE)).toBe(true);
  }
});

test('has no hero drawable on a slide without one', () => {
  const canvas = document.createElement('canvas');
  const layer = new PageLayer({
    canvas,
    deck: makeDeck([{ steps: 2 }]),
    view: { slide: 0, step: 0, variant: 'keynote' },
    store: new RecordingStore(),
  });
  expect(layer.hero).toBeNull();
  expect(layer.drawables).toEqual(layer.steps);
});

test('shows the view’s step and makes the other step cards inert', () => {
  const { layer } = layerOf(1);
  expect(layer.step).toBe(1);
  expect(layer.root.dataset.step).toBe('2');
  expect(layer.steps.map((element) => element.inert)).toEqual([true, false, true]);
  layer.setStep(2);
  expect(layer.step).toBe(2);
  expect(layer.steps.map((element) => element.inert)).toEqual([true, true, false]);
});

test('uploads the drawables that changed and those that show nothing yet', () => {
  const { layer, store } = layerOf();
  layer.uploadChanged([]);
  expect(store.uploads).toEqual(layer.drawables);
  const [first, second] = layer.steps;
  if (first === undefined || second === undefined) {
    throw new Error('the slide has three steps');
  }
  store.blank.add(second);
  store.release(second);
  store.uploads.length = 0;
  layer.uploadChanged([first]);
  expect(store.uploads).toEqual([first, second]);
  store.uploads.length = 0;
  layer.uploadChanged([document.createElement('div')]);
  expect(store.uploads).toEqual([second]);
});

test('frees every texture and leaves the canvas on dispose', () => {
  const { canvas, layer, store } = layerOf();
  layer.uploadChanged([]);
  layer.dispose();
  expect(store.released).toEqual(layer.drawables);
  expect(canvas.children).toHaveLength(0);
});

test('rejects a view of a slide the deck does not have', () => {
  expect(
    () =>
      new PageLayer({
        canvas: document.createElement('canvas'),
        deck: makeDeck([{}]),
        view: { slide: 3, step: 0, variant: 'keynote' },
        store: new RecordingStore(),
      }),
  ).toThrow(RangeError);
});
