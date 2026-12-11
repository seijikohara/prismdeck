/**
 * The page layer of the canvas mode. A PageLayer holds one slide's DOM inside the stage
 * canvas and marks its step cards and its hero element (the keynote `.slab-frame` or the
 * monolith `.glyph`) `drawable`. A drawable element inside another is left out of the outer
 * snapshot, so each step texture shows its step without the hero element, which the stage
 * draws as an effect of its own. Every step card stays laid out and painted; the ones not
 * shown are inert.
 *
 * Textures are copied from the element snapshots on `paint` events only, never per frame,
 * into the backend's ElementTextureStore, which applies the upload rule (`upload-rule.ts`).
 */
import type { DeckData, SlideData, Variant } from '../../deck-data.ts';
import { DRAWABLE } from '../detect.ts';
import { heroElement, renderSlide, setStep, stepElements } from '../dom/slide-dom.ts';
import type { ElementTextureStore } from './backend.ts';
import type { ViewState } from './types.ts';

export interface PageLayerOptions {
  /** The stage canvas (`content="drawable"`) the slide's DOM goes into. */
  readonly canvas: HTMLCanvasElement;
  readonly deck: DeckData;
  /** The slide, the step shown and the variant. */
  readonly view: ViewState;
  /** The backend's store the drawables upload into. */
  readonly store: ElementTextureStore;
}

/** Element snapshots of the page layer keep one level: the stage draws them at rest at full density. */
const UPLOAD_OPTIONS = { mipmaps: false } as const;

/** One slide inside the stage canvas, and its drawable elements. */
export class PageLayer {
  readonly slide: SlideData;
  readonly variant: Variant;
  /** The slide root made by `renderSlide`, a child of the canvas. */
  readonly root: HTMLElement;
  /** The step cards, in order, each drawable. */
  readonly steps: readonly HTMLElement[];
  /** The hero element, drawable, or null when the slide has none in its variant. */
  readonly hero: HTMLElement | null;
  readonly #store: ElementTextureStore;
  #step: number;

  /** Builds the slide of `view` and appends it to the canvas. Throws RangeError for a missing slide. */
  constructor(options: PageLayerOptions) {
    const { canvas, deck, view, store } = options;
    const slide = deck.slides[view.slide];
    if (slide === undefined) {
      throw new RangeError(`The deck has no slide ${view.slide + 1}`);
    }
    this.slide = slide;
    this.variant = view.variant;
    this.#store = store;
    this.root = renderSlide(slide, deck, view.variant, canvas.ownerDocument);
    this.steps = stepElements(this.root);
    this.hero = heroElement(this.root);
    for (const element of this.drawables) {
      element.setAttribute(DRAWABLE, '');
    }
    this.#step = view.step;
    setStep(this.root, view.step);
    canvas.append(this.root);
  }

  /** The zero-based index of the step shown. */
  get step(): number {
    return this.#step;
  }

  /** Every drawable of the slide: the step cards, then the hero element. */
  get drawables(): readonly HTMLElement[] {
    return this.hero === null ? this.steps : [...this.steps, this.hero];
  }

  /** Shows the step at the zero-based index `step` and makes the other step cards inert. */
  setStep(step: number): void {
    this.#step = step;
    setStep(this.root, step);
  }

  /**
   * Uploads the drawables a `paint` event reported in `changed`, and those whose texture shows
   * nothing yet (an element painted for the first time, or every element after the device came
   * back).
   */
  uploadChanged(changed: readonly Element[]): void {
    const reported = new Set(changed);
    for (const element of this.drawables) {
      if (reported.has(element) || this.#store.snapshot(element) === null) {
        this.#store.upload(element, UPLOAD_OPTIONS);
      }
    }
  }

  /** Frees the texture of every drawable and takes the slide out of the canvas. */
  dispose(): void {
    for (const element of this.drawables) {
      this.#store.release(element);
    }
    this.root.remove();
  }
}
