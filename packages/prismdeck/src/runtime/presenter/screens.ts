/**
 * The audience window: where the presenter opens it, and how it enters full screen (spec §8).
 *
 * A pop-up needs the transient activation of the click that asks for it, and the activation
 * can expire while a permission prompt waits for an answer. So the window opens on the first
 * screen other than the presenter's, filling that screen's available area, only when the
 * `window-management` permission (https://w3c.github.io/window-management/) is already
 * granted. Otherwise it opens at once where the browser puts new windows; while the
 * permission is still to be asked, the window moves to the other screen once the user grants
 * it. Full screen needs a user activation in the window itself, so the audience window asks
 * for it once at start and again on its first click, and shows a one-line prompt while no
 * request has succeeded.
 */
import { enterFullscreen } from '../ui/fullscreen.ts';

/**
 * The name of the audience window. `window.open` with this name navigates the open audience
 * window, which reloads it and ends its full screen, instead of opening a second window.
 */
export const AUDIENCE_WINDOW_NAME = 'prismdeck-audience';

/** The permission that `getScreenDetails()` needs. */
export const WINDOW_MANAGEMENT_PERMISSION = 'window-management';

/** The prompt that the audience window shows after a refused full-screen request. */
export const FULLSCREEN_PROMPT = 'Click to enter full screen';

const PROMPT_CLASS = 'fullscreen-prompt';

const FRAGMENT_DELIMITER = '#';

/** The area of a screen that `window.open` features take. */
export type ScreenArea = Pick<
  ScreenDetailed,
  'availLeft' | 'availTop' | 'availWidth' | 'availHeight'
>;

/** The members of an opened audience window that the presenter uses. */
export type AudienceWindow = Pick<Window, 'closed' | 'focus' | 'moveTo' | 'resizeTo'>;

/** The query of `navigator.permissions`. */
interface PermissionQuery {
  query(descriptor: { readonly name: string }): Promise<Pick<PermissionStatus, 'state'>>;
}

/** The members of a window that opening the audience window uses. */
export interface AudienceOpener {
  readonly screen: Pick<Screen, 'isExtended'>;
  readonly navigator?: { readonly permissions?: PermissionQuery };
  getScreenDetails?(): Promise<{
    readonly screens: readonly ScreenArea[];
    readonly currentScreen: ScreenArea;
  }>;
  open(url: string, target: string, features?: string): AudienceWindow | null;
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

/**
 * The state of the `window-management` permission; null where the query is missing or
 * rejects, as it does in browsers that do not know the permission name. The query resolves
 * without a prompt.
 */
async function permissionState(view: AudienceOpener): Promise<PermissionState | null> {
  try {
    const status = await view.navigator?.permissions?.query({
      name: WINDOW_MANAGEMENT_PERMISSION,
    });
    return status?.state ?? null;
  } catch {
    return null;
  }
}

/**
 * The screen for the audience window, or null when there is none or `getScreenDetails()` is
 * missing or rejects. Without the granted permission, the call shows the permission prompt.
 */
async function audienceScreen(view: AudienceOpener): Promise<ScreenArea | null> {
  try {
    const details = await view.getScreenDetails?.();
    return details === undefined ? null : pickAudienceScreen(details);
  } catch {
    // A denied permission leaves the window to the browser's default place.
    return null;
  }
}

/** Moves `opened` over `area`; each step is best effort, and a refused one changes nothing. */
function moveOver(opened: AudienceWindow, area: ScreenArea): void {
  const steps = [
    () => opened.moveTo(area.availLeft, area.availTop),
    () => opened.resizeTo(area.availWidth, area.availHeight),
  ];
  for (const step of steps) {
    try {
      step();
    } catch {
      // A window that closed or that the browser does not let the opener move stays put.
    }
  }
}

/**
 * Opens `url` in the window named AUDIENCE_WINDOW_NAME. With more than one screen and the
 * granted `window-management` permission, the window opens over another screen. Otherwise it
 * opens at the default place before anything else is awaited, while the click's activation
 * holds; when the permission is still to be asked, the prompt follows, and a grant moves the
 * window over another screen. Resolves the window, or null when the browser blocked it.
 */
export async function openAudienceWindow(
  view: AudienceOpener,
  url: string,
): Promise<AudienceWindow | null> {
  if (view.screen.isExtended !== true || view.getScreenDetails === undefined) {
    return view.open(url, AUDIENCE_WINDOW_NAME);
  }
  const state = await permissionState(view);
  if (state === 'granted') {
    const screen = await audienceScreen(view);
    return screen === null
      ? view.open(url, AUDIENCE_WINDOW_NAME)
      : view.open(url, AUDIENCE_WINDOW_NAME, placement(screen));
  }
  const opened = view.open(url, AUDIENCE_WINDOW_NAME);
  if (opened !== null && state === 'prompt') {
    void audienceScreen(view).then((screen) => {
      if (screen !== null) {
        moveOver(opened, screen);
      }
    });
  }
  return opened;
}

/** `url` without its fragment. */
function withoutFragment(url: string): string {
  const fragment = url.indexOf(FRAGMENT_DELIMITER);
  return fragment === -1 ? url : url.slice(0, fragment);
}

/** Opens the audience window and keeps it, so that asking again does not reload it. */
export interface AudienceLauncher {
  /**
   * Focuses the audience window that this launcher opened when it is still open and was
   * opened with `url` apart from the fragment; otherwise opens `url` with
   * `openAudienceWindow`, which navigates an open audience window to `url`. Resolves the
   * window, or null when the browser blocked it.
   */
  open(url: string): Promise<AudienceWindow | null>;
}

/**
 * A launcher of the audience window from `view`. The fragment holds the position, which the
 * open audience window already follows through the deck's channel, so a URL that differs
 * only in the fragment focuses the window instead of navigating it.
 */
export function createAudienceLauncher(view: AudienceOpener): AudienceLauncher {
  let last: { readonly audience: AudienceWindow; readonly url: string } | null = null;
  return {
    async open(url: string): Promise<AudienceWindow | null> {
      if (
        last !== null &&
        !last.audience.closed &&
        withoutFragment(last.url) === withoutFragment(url)
      ) {
        last.audience.focus();
        return last.audience;
      }
      const audience = await openAudienceWindow(view, url);
      last = audience === null ? null : { audience, url };
      return audience;
    },
  };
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
  // The start-up request covers a window opened from a click that may still hold that
  // click's activation; the spec leaves that case unverified. A rejection shows the prompt,
  // and the first click requests full screen again.
  request();
  return {
    dispose(): void {
      disposed = true;
      document.removeEventListener('click', onClick);
      prompt.remove();
    },
  };
}
