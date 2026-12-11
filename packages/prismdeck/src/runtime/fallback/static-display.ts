/**
 * The static display: every step card of every slide in one scrolling column, drawn by the
 * theme's CSS with no canvas. A change of view scrolls to the target card; a change of
 * variant renders the slides again in the new variant. It has no overview.
 *
 * The mount jumps to the card of its view at once, so a deep link does not animate from the
 * top under the page's `scroll-behavior: smooth`. Afterwards, an `IntersectionObserver` whose
 * root is the middle line of the deck document's viewport tells which step card crosses that
 * line; a card that the page reaches by other means than this display, such as the reader's
 * wheel, is reported through `onScroll`. The cards that a scroll of this display passes on its
 * way do not count. That scroll ends when its card crosses the middle line or, when the reader
 * took it over, when the page comes to rest (`scrollend`).
 *
 * Every card shows, so the display removes `inert` from the step cards; the theme hides
 * inert steps outside the stage canvas. `static.css` stacks the cards of a slide.
 */
import type { DeckData, Variant } from '../../deck-data.ts';
import type { Position } from '../deck/position.ts';
import { isHtmlElement } from '../dom/nodes.ts';
import { renderSlide, stepElements } from '../dom/slide-dom.ts';
import type { Renderer, TransitionKind, ViewState } from '../stage/types.ts';

export interface StaticDisplayOptions {
  /** Called with the position of the card that the page scrolled to by other means. */
  readonly onScroll?: (position: Position) => void;
}

/** Class of the column that holds the slides. */
const COLUMN_CLASS = 'static-display';

/**
 * The observer's root margin: the middle line of the viewport, which one card crosses at a
 * time.
 */
const MIDDLE_LINE = '-50% 0px -50% 0px';

/** Puts the top of a card at the top of the viewport. */
const SCROLL_OPTIONS: ScrollIntoViewOptions = { block: 'start' };

/** The members of an `IntersectionObserverEntry` that the display reads. */
type Crossing = Pick<IntersectionObserverEntry, 'target' | 'isIntersecting'>;

export class StaticDisplay implements Renderer {
  readonly mode = 'static';
  readonly #root: HTMLElement;
  #deck: DeckData;
  readonly #column: HTMLElement;
  readonly #onScroll: (position: Position) => void;
  /** Watches which card crosses the middle line; null where the browser lacks the observer. */
  readonly #observer: IntersectionObserver | null;
  /** The position of each step card shown. */
  #positions = new Map<Element, Position>();
  /** The card that crosses the middle line, as the observer reported last; null for none. */
  #inView: Element | null = null;
  /** The card of the view shown: the card scrolled to last, or the card reported last. */
  #shown: Element | null = null;
  /** The card that a scroll of this display heads for, until it arrives or the page rests. */
  #heading: Element | null = null;
  /** The variant the slides are rendered in, or null before the first render. */
  #variant: Variant | null = null;

  constructor(root: HTMLElement, deck: DeckData, options: StaticDisplayOptions = {}) {
    this.#root = root;
    this.#deck = deck;
    this.#onScroll = options.onScroll ?? (() => undefined);
    this.#column = root.ownerDocument.createElement('main');
    this.#column.className = COLUMN_CLASS;
    // The DOM types declare `IntersectionObserver` as always present; some environments lack it.
    const Observer: typeof IntersectionObserver | undefined =
      root.ownerDocument.defaultView?.IntersectionObserver;
    // The root is the deck's own document, so the middle line is the middle of the viewport
    // that shows the deck, also inside an iframe, and `rootMargin` applies there.
    this.#observer =
      Observer === undefined
        ? null
        : new Observer(this.#onCrossing, { root: root.ownerDocument, rootMargin: MIDDLE_LINE });
  }

  mount(view: ViewState): Promise<void> {
    this.#root.append(this.#column);
    this.#root.ownerDocument.addEventListener('scrollend', this.#onScrollEnd);
    this.#render(view.variant);
    this.#scrollTo(view, 'instant');
    return Promise.resolve();
  }

  show(view: ViewState, _kind: TransitionKind): Promise<void> {
    if (view.variant !== this.#variant) {
      this.#render(view.variant);
    }
    this.#scrollTo(view);
    return Promise.resolve();
  }

  setOverview(_on: boolean, _leaveTo?: ViewState): Promise<void> {
    return Promise.resolve();
  }

  updateDeck(deck: DeckData, view: ViewState): Promise<void> {
    this.#deck = deck;
    this.#render(view.variant);
    this.#scrollTo(view);
    return Promise.resolve();
  }

  dispose(): void {
    this.#observer?.disconnect();
    this.#root.ownerDocument.removeEventListener('scrollend', this.#onScrollEnd);
    this.#column.remove();
  }

  #render(variant: Variant): void {
    this.#observer?.disconnect();
    this.#positions = new Map();
    this.#inView = null;
    const slides = this.#deck.slides.map((slide, index) => {
      const root = renderSlide(slide, this.#deck, variant, this.#root.ownerDocument);
      stepElements(root).forEach((step, stepIndex) => {
        step.inert = false;
        this.#positions.set(step, { slide: index, step: stepIndex });
      });
      return root;
    });
    this.#column.replaceChildren(...slides);
    for (const step of this.#positions.keys()) {
      this.#observer?.observe(step);
    }
    this.#variant = variant;
  }

  /**
   * Scrolls the card of `view` into view, with `behavior` or else the page's own; a view
   * outside the deck scrolls nowhere. The cards passed on the way are not reported.
   */
  #scrollTo(view: ViewState, behavior?: ScrollBehavior): void {
    const slide = this.#column.children.item(view.slide);
    const card =
      slide !== null && isHtmlElement(slide) ? stepElements(slide)[view.step] : undefined;
    if (card === undefined) {
      return;
    }
    this.#shown = card;
    // A card that crosses the middle line already stays there: the observer reports nothing.
    this.#heading = card === this.#inView ? null : card;
    card.scrollIntoView(behavior === undefined ? SCROLL_OPTIONS : { ...SCROLL_OPTIONS, behavior });
  }

  readonly #onCrossing = (entries: readonly Crossing[]): void => {
    for (const entry of entries) {
      if (entry.isIntersecting) {
        this.#inView = entry.target;
      } else if (entry.target === this.#inView) {
        this.#inView = null;
      }
    }
    this.#follow();
  };

  /**
   * The page has come to rest: a scroll of this display that the reader took over ends here.
   * After an instant scroll the observer reports the card reached only after this event, so
   * a card it reported earlier counts only while it still crosses the middle line.
   */
  readonly #onScrollEnd = (): void => {
    this.#heading = null;
    const card = this.#inView;
    if (card !== null && this.#crossesMiddle(card)) {
      this.#follow();
    }
  };

  /** Reports the card in view, unless it is the card shown or lies on the way to a heading. */
  #follow(): void {
    const card = this.#inView;
    if (card === null) {
      return;
    }
    if (this.#heading !== null) {
      if (card === this.#heading) {
        this.#heading = null;
      }
      return;
    }
    const position = this.#positions.get(card);
    if (card !== this.#shown && position !== undefined) {
      this.#shown = card;
      this.#onScroll(position);
    }
  }

  /** Whether `card` crosses the middle line of the viewport now; one layout read. */
  #crossesMiddle(card: Element): boolean {
    const middle = (this.#root.ownerDocument.defaultView?.innerHeight ?? 0) / 2;
    const { top, bottom } = card.getBoundingClientRect();
    return top <= middle && bottom >= middle;
  }
}
