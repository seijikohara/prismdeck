import { Window as HappyWindow } from 'happy-dom';

/** A window apart from the test's own, with a document of its own. */
export interface OtherWindow {
  readonly view: Window;
  /** Closes the window and frees what it holds. */
  close(): Promise<void>;
}

/**
 * Opens a second happy-dom window at `url`, as an iframe or a pop-up has a window and a
 * document of its own. happy-dom shares its element classes between windows, so the window
 * tells documents apart, not realms.
 */
export function openOtherWindow(url = 'about:blank'): OtherWindow {
  const happy = new HappyWindow({ url });
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- happy-dom's window implements the DOM Window
  const view = happy as unknown as Window;
  return { view, close: () => happy.happyDOM.close() };
}
