/**
 * The presenter screen. This version shows a heading only; the deck and the notes it receives
 * are the inputs of the full presenter.
 */
import type { DeckData, NotesData } from '../../deck-data.ts';

export interface MountPresenterOptions {
  readonly deck: DeckData;
  readonly notes: NotesData;
  /** The element the presenter fills; its content is replaced. */
  readonly root: HTMLElement;
  /** The window of the presenter page; `window` by default. */
  readonly view?: Window;
}

/** The control of a mounted presenter. */
export interface PresenterHandle {
  /** Removes the presenter from its root. */
  dispose(): void;
}

export const PRESENTER_HEADING = 'Presenter screen';

/** Mounts the presenter screen into `options.root`. */
export function mountPresenter(options: MountPresenterOptions): PresenterHandle {
  const { root } = options;
  const document = (options.view ?? window).document;
  const heading = document.createElement('h1');
  heading.textContent = PRESENTER_HEADING;
  root.replaceChildren(heading);
  return {
    dispose(): void {
      root.replaceChildren();
    },
  };
}
