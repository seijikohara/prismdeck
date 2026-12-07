/**
 * The Window Management members that the presenter uses, declared from the specification
 * (https://w3c.github.io/window-management/). TypeScript ships no declarations for the API,
 * and browsers other than Chromium lack it, so every member that extends an existing
 * interface is optional. This file is ambient: the TypeScript project includes it, and no
 * module imports it.
 */

interface Screen {
  /** Whether the device has more than one screen; `undefined` without the API. */
  readonly isExtended?: boolean;
}

/** One screen of the device, as `getScreenDetails()` reports it. */
interface ScreenDetailed extends Screen {
  /** The left edge of the screen area available to windows, in multi-screen CSS px. */
  readonly availLeft: number;
  /** The top edge of the screen area available to windows, in multi-screen CSS px. */
  readonly availTop: number;
  readonly left: number;
  readonly top: number;
  readonly isPrimary: boolean;
  readonly isInternal: boolean;
  readonly devicePixelRatio: number;
  readonly label: string;
}

interface ScreenDetails extends EventTarget {
  readonly screens: readonly ScreenDetailed[];
  /** The screen that holds the window that asked. */
  readonly currentScreen: ScreenDetailed;
}

interface Window {
  /**
   * Resolves the screens of the device once the `window-management` permission is granted;
   * rejects when it is denied. `undefined` without the API.
   */
  getScreenDetails?(): Promise<ScreenDetails>;
}
