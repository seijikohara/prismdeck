/**
 * The static display: every step card of every slide in one scrolling column, drawn by the
 * theme's CSS with no canvas. A change of view scrolls to the target card; a change of
 * variant renders the slides again in the new variant. It has no overview.
 *
 * Every card shows, so the display removes `inert` from the step cards; the theme hides
 * inert steps outside the stage canvas. `static.css` stacks the cards of a slide.
 */
import type { DeckData, Variant } from '../../deck-data.ts';
import { renderSlide, stepElements } from '../dom/slide-dom.ts';
import type { Renderer, TransitionKind, ViewState } from '../stage/types.ts';

/** Class of the column that holds the slides. */
const COLUMN_CLASS = 'static-display';

export class StaticDisplay implements Renderer {
  readonly mode = 'static';
  readonly #root: HTMLElement;
  #deck: DeckData;
  readonly #column: HTMLElement;
  /** The variant the slides are rendered in, or null before the first render. */
  #variant: Variant | null = null;

  constructor(root: HTMLElement, deck: DeckData) {
    this.#root = root;
    this.#deck = deck;
    this.#column = document.createElement('main');
    this.#column.className = COLUMN_CLASS;
  }

  mount(view: ViewState): Promise<void> {
    this.#root.append(this.#column);
    this.#render(view.variant);
    this.#scrollTo(view);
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
    this.#column.remove();
  }

  #render(variant: Variant): void {
    const slides = this.#deck.slides.map((slide) => {
      const root = renderSlide(slide, this.#deck, variant);
      for (const step of stepElements(root)) {
        step.inert = false;
      }
      return root;
    });
    this.#column.replaceChildren(...slides);
    this.#variant = variant;
  }

  /** Scrolls the card of `view` into view; a view outside the deck scrolls nowhere. */
  #scrollTo(view: ViewState): void {
    const slide = this.#column.children.item(view.slide);
    if (slide instanceof HTMLElement) {
      stepElements(slide)[view.step]?.scrollIntoView({ block: 'start' });
    }
  }
}
