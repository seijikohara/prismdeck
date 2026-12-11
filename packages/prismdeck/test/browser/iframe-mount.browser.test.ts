/**
 * A deck mounted into the document of a same-origin iframe. Tier 1 cannot hold it: happy-dom
 * shares one set of element classes between its windows, while each Chrome window has its
 * own, so only Chrome tells whether the deck's elements belong to the iframe's window and
 * whether the runtime recognizes them without the `instanceof` of its own window. happy-dom
 * also lays nothing out, so only Chrome tells which card crosses the middle of the iframe's
 * viewport as the iframe's page scrolls.
 */
import { onTestFinished } from 'vitest';
import type { ModeEnvironment } from '../../src/runtime/detect.ts';
import { mountDeck, type ChannelPort } from '../../src/runtime/index.ts';
import { makeDeck } from '../unit/deck/decks.ts';

/** A browser that runs the deck, where reduced motion chooses the static display. */
const STATIC_ENVIRONMENT: ModeEnvironment = {
  htmlInCanvas: true,
  webgpu: true,
  reducedMotion: true,
  width: 1280,
  height: 800,
};

/** The page that the iframe loads: an empty document. */
const BLANK_PAGE = '<!doctype html><html><body></body></html>';

/** A channel port that delivers nothing, so the test window talks to no other window. */
const SILENT_PORT: ChannelPort = {
  postMessage: () => undefined,
  addEventListener: () => undefined,
  removeEventListener: () => undefined,
  close: () => undefined,
};

/** The `HTMLElement` class of `view`, which differs from this window's in Chrome. */
function htmlElementOf(view: Window): typeof HTMLElement {
  const constructor: unknown = Reflect.get(view, 'HTMLElement');
  if (typeof constructor !== 'function' || !('prototype' in constructor)) {
    throw new Error('the window has no HTMLElement class');
  }
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the class of another window
  return constructor as typeof HTMLElement;
}

function press(target: EventTarget, key: string): void {
  target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
}

/**
 * A same-origin iframe with an empty page of its own URL, so the deck can write its hash: an
 * `about:blank` iframe resolves `#/1` against the URL of the page that holds it.
 */
async function blankFrame(): Promise<HTMLIFrameElement> {
  const url = URL.createObjectURL(new Blob([BLANK_PAGE], { type: 'text/html' }));
  const frame = document.createElement('iframe');
  const loaded = new Promise((resolve) => {
    frame.addEventListener('load', resolve, { once: true });
  });
  frame.src = url;
  document.body.append(frame);
  onTestFinished(() => {
    frame.remove();
    URL.revokeObjectURL(url);
  });
  await loaded;
  return frame;
}

test('a deck mounted into an iframe builds its elements in the iframe window, reads its keys and focus there, and follows its scroll', async () => {
  const frame = await blankFrame();
  const view = frame.contentWindow;
  if (view === null) {
    throw new Error('the iframe has no window');
  }
  const FrameElement = htmlElementOf(view);
  expect(FrameElement).not.toBe(HTMLElement);
  const scrolled: Element[] = [];
  vi.spyOn(FrameElement.prototype, 'scrollIntoView').mockImplementation(function record(
    this: HTMLElement,
  ) {
    scrolled.push(this);
  });
  const root = view.document.createElement('div');
  view.document.body.append(root);
  const handle = mountDeck({
    deck: makeDeck([{ steps: 2 }, { steps: 1 }]),
    root,
    view,
    environment: STATIC_ENVIRONMENT,
    channelFactory: () => SILENT_PORT,
  });
  onTestFinished(() => {
    handle.dispose();
  });

  const elements = [...root.querySelectorAll('*')];
  expect(elements.length).toBeGreaterThan(0);
  expect(elements.filter((element) => !(element instanceof FrameElement))).toEqual([]);
  // The static display finds the step cards of the iframe's window and scrolls to the first.
  const cards = [...root.querySelectorAll('.static-display .step')];
  expect(cards).toHaveLength(3);
  expect(scrolled).toEqual([cards[0]]);

  // Enter on a focused button stays with the button; a text field keeps every key.
  const button = root.querySelector<HTMLButtonElement>('.variant-switch button');
  if (button === null) {
    throw new Error('the header has no variant button');
  }
  button.focus();
  press(button, 'Enter');
  const field = view.document.createElement('input');
  cards[0]?.append(field);
  field.focus();
  press(field, 'ArrowRight');
  expect(handle.view).toMatchObject({ slide: 0, step: 0 });

  // The key list returns focus to the button in the iframe's document.
  button.focus();
  press(button, '?');
  const dialog = root.querySelector('dialog');
  expect(dialog?.open).toBe(true);
  press(dialog ?? button, 'Escape');
  expect(dialog?.open).toBe(false);
  expect(view.document.activeElement).toBe(button);

  // A scroll of the iframe's page moves the view to the card that crosses the middle of the
  // iframe's own viewport.
  for (const card of root.querySelectorAll<HTMLElement>('.static-display .step')) {
    card.style.height = `${view.innerHeight}px`;
  }
  const second = cards[1];
  if (second === undefined) {
    throw new Error('the static display has no second card');
  }
  view.scrollBy({ top: second.getBoundingClientRect().top, behavior: 'instant' });
  await vi.waitFor(() => {
    expect(handle.view).toMatchObject({ slide: 0, step: 1 });
  });
  expect(view.location.hash).toBe('#/1/2');
});
