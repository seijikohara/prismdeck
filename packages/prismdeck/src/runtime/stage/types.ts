/**
 * Types shared by the navigator and the renderers of the canvas mode and the static
 * display.
 */
import type { DeckData, Variant } from '../../deck-data.ts';
import type { DevParams } from '../deck/params.ts';

/**
 * What changes between two views: the slide (`page`, by → or ←, or by a request that names no
 * kind), the slide by a jump (`jump`: Home, End, a hash change, or a pick from the presenter's
 * slide list or step strip), the step within a slide, or the variant.
 */
export type TransitionKind = 'page' | 'jump' | 'step' | 'variant';

/** Everything that decides what the stage shows outside the overview. */
export interface ViewState {
  /** Zero-based slide index. */
  readonly slide: number;
  /** Zero-based step index within the slide. */
  readonly step: number;
  readonly variant: Variant;
}

export interface Renderer {
  readonly mode: 'canvas' | 'static';
  /** Builds the renderer's DOM and resolves once `view` shows. */
  mount(view: ViewState): Promise<void>;
  /**
   * Moves to `view` with the move that `kind` calls for; resolves once `view` shows at rest. A
   * rejection is reported by the navigator, which treats `view` as reached all the same.
   */
  show(view: ViewState, kind: TransitionKind): Promise<void>;
  /**
   * Enters the overview over the view shown (`on`), or leaves it. Leaving returns to the view
   * the overview was entered from, or moves straight to `leaveTo` when it is given. Resolves
   * once the move ends. A renderer without an overview resolves at once. A rejection is
   * reported by the navigator, which treats the requested overview state as reached all the
   * same.
   */
  setOverview(on: boolean, leaveTo?: ViewState): Promise<void>;
  /** Replaces the deck after a source update and shows `view` of the new deck. */
  updateDeck(deck: DeckData, view: ViewState): Promise<void>;
  dispose(): void;
}

/** What a canvas renderer factory gets from `mountDeck`. */
export interface CanvasRendererArgs {
  readonly deck: DeckData;
  /** The element the renderer builds its DOM in. */
  readonly root: HTMLElement;
  readonly view: Window;
  readonly params: DevParams;
  /**
   * Replaces the renderer with the static display for the rest of the page's life, at the
   * latest requested view. A `FallbackRequested` error marks a planned switch.
   */
  readonly fail: (error: unknown) => void;
}

/** Creates the renderer of the canvas mode. */
export type CanvasRendererFactory = (args: CanvasRendererArgs) => Renderer;
