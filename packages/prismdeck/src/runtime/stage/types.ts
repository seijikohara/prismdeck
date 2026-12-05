/**
 * Types shared by the navigator and the renderers of the canvas mode and the static
 * display.
 */
import type { DeckData, Variant } from '../../deck-data.ts';

/** What changes between two views: the slide, the step within a slide, or the variant. */
export type TransitionKind = 'page' | 'step' | 'variant';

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
  /** Moves to `view` with the move that `kind` calls for; resolves once `view` shows at rest. */
  show(view: ViewState, kind: TransitionKind): Promise<void>;
  /**
   * Enters the overview over the view shown (`on`), or leaves it. Leaving returns to the view
   * the overview was entered from, or moves straight to `leaveTo` when it is given. Resolves
   * once the move ends. A renderer without an overview resolves at once.
   */
  setOverview(on: boolean, leaveTo?: ViewState): Promise<void>;
  /** Replaces the deck after a source update and shows `view` of the new deck. */
  updateDeck(deck: DeckData, view: ViewState): Promise<void>;
  dispose(): void;
}
