/**
 * The full screen toggle (key F). Some browsers, such as Safari on iPhone, have no
 * Fullscreen API on elements; there the toggle does nothing instead of throwing.
 */

/** The Fullscreen API of a document, each member possibly missing. */
type FullscreenDocument = Partial<Pick<Document, 'fullscreenElement' | 'exitFullscreen'>>;
type FullscreenElement = Partial<Pick<Element, 'requestFullscreen'>>;

/**
 * Enters full screen on the root element, or leaves it when an element is in full screen.
 * Resolves at once where the browser lacks the call; a refused request rejects.
 */
export async function toggleFullscreen(document: Document): Promise<void> {
  // The DOM types declare these members as always present; some browsers lack them.
  const api: FullscreenDocument = document;
  if (api.fullscreenElement !== null && api.fullscreenElement !== undefined) {
    await api.exitFullscreen?.();
    return;
  }
  await enterFullscreen(document);
}

/**
 * Enters full screen on the root element. Resolves at once where the browser lacks the
 * call; a refused request, such as one without a user activation, rejects.
 */
export async function enterFullscreen(document: Document): Promise<void> {
  const root: FullscreenElement = document.documentElement;
  await root.requestFullscreen?.();
}
