/**
 * The audience window: where the presenter opens it, and how it enters full screen (spec §8).
 *
 * With more than one screen and the `window-management` permission
 * (https://w3c.github.io/window-management/), the window opens on the first screen other than
 * the presenter's, filling that screen's available area; otherwise it opens where the browser
 * puts new windows. Full screen needs a user activation in the window itself, so the audience
 * window asks for it once at start and again on its first click, and shows a one-line prompt
 * while no request has succeeded.
 */
import { enterFullscreen } from '../ui/fullscreen.ts';

/** The name of the audience window; opening it again reuses the window. */
export const AUDIENCE_WINDOW_NAME = 'prismdeck-audience';

/** The prompt that the audience window shows after a refused full-screen request. */
export const FULLSCREEN_PROMPT = 'Click to enter full screen';

const PROMPT_CLASS = 'fullscreen-prompt';

/** The area of a screen that `window.open` features take. */
export type ScreenArea = Pick<
  ScreenDetailed,
  'availLeft' | 'availTop' | 'availWidth' | 'availHeight'
>;

/** The members of a window that opening the audience window uses. */
export interface AudienceOpener {
  readonly screen: Pick<Screen, 'isExtended'>;
  getScreenDetails?(): Promise<{
    readonly screens: readonly ScreenArea[];
    readonly currentScreen: ScreenArea;
  }>;
  open(url: string, target: string, features?: string): Window | null;
}

/** The first screen in `details.screens` other than the current one, or null. */
export function pickAudienceScreen<S>(details: {
  readonly screens: readonly S[];
  readonly currentScreen: S;
}): S | null {
  return details.screens.find((screen) => screen !== details.currentScreen) ?? null;
}

/** The `window.open` features that place a window over `area`. */
function placement(area: ScreenArea): string {
  return [
    `left=${area.availLeft}`,
    `top=${area.availTop}`,
    `width=${area.availWidth}`,
    `height=${area.availHeight}`,
  ].join(',');
}

/** The screen for the audience window, or null when there is none or the permission is denied. */
async function audienceScreen(view: AudienceOpener): Promise<ScreenArea | null> {
  if (view.screen.isExtended !== true || view.getScreenDetails === undefined) {
    return null;
  }
  try {
    return pickAudienceScreen(await view.getScreenDetails());
  } catch {
    // A denied permission leaves the window to the browser's default place.
    return null;
  }
}

/**
 * Opens `url` in the window named AUDIENCE_WINDOW_NAME, on another screen when the device
 * has one and the permission is granted. Resolves the window, or null when the browser
 * blocked it.
 */
export async function openAudienceWindow(
  view: AudienceOpener,
  url: string,
): Promise<Window | null> {
  const screen = await audienceScreen(view);
  return screen === null
    ? view.open(url, AUDIENCE_WINDOW_NAME)
    : view.open(url, AUDIENCE_WINDOW_NAME, placement(screen));
}

/** The control of a full-screen prompt. */
export interface FullscreenPrompt {
  /** Removes the prompt and stops listening for clicks. */
  dispose(): void;
}

/**
 * Requests full screen for `document` now and on each click until a request succeeds. While
 * the last request was refused, the one-line prompt FULLSCREEN_PROMPT shows at the end of
 * `root`.
 */
export function mountFullscreenPrompt(root: HTMLElement, document: Document): FullscreenPrompt {
  const prompt = document.createElement('p');
  prompt.className = PROMPT_CLASS;
  prompt.textContent = FULLSCREEN_PROMPT;
  prompt.hidden = true;
  root.append(prompt);
  let entered = false;
  let disposed = false;

  function request(): void {
    enterFullscreen(document).then(
      () => {
        entered = true;
        prompt.hidden = true;
        document.removeEventListener('click', onClick);
      },
      () => {
        prompt.hidden = disposed || entered;
      },
    );
  }

  function onClick(): void {
    if (!entered) {
      request();
    }
  }

  document.addEventListener('click', onClick);
  request();
  return {
    dispose(): void {
      disposed = true;
      document.removeEventListener('click', onClick);
      prompt.remove();
    },
  };
}
