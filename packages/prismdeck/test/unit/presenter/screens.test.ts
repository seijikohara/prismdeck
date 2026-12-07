import {
  AUDIENCE_WINDOW_NAME,
  createAudienceLauncher,
  openAudienceWindow,
  pickAudienceScreen,
  WINDOW_MANAGEMENT_PERMISSION,
  type AudienceOpener,
  type AudienceWindow,
  type ScreenArea,
} from '../../../src/runtime/presenter/screens.ts';
import { settle } from './fake-channel.ts';

const URL = 'https://example.com/talk/index.html#/1';
/** The available area of the presenter's screen. */
const PRESENTER_SCREEN = { availWidth: 1440, availHeight: 900 };
// The features that open the default-place window as its own window, not as a tab, at the
// size of the presenter's screen, so that the audience page gets the canvas mode.
const POPUP = 'popup,width=1440,height=900';

function area(availLeft: number, availTop = 0): ScreenArea {
  return { availLeft, availTop, availWidth: 1920, availHeight: 1080 };
}

const laptop = area(0);
const projector = area(1920);
const monitor = area(-1920, 120);

type Open = AudienceOpener['open'];
type GetScreenDetails = NonNullable<AudienceOpener['getScreenDetails']>;
type Query = NonNullable<NonNullable<AudienceOpener['navigator']>['permissions']>['query'];

interface OpenerSetup extends Pick<AudienceOpener, 'getScreenDetails'> {
  readonly isExtended?: boolean;
  /** The state that the permission query resolves; `'throws'` rejects it; absent, no query. */
  readonly permission?: PermissionState | 'throws';
  /** What `open` returns; null by default, as when the browser blocks the window. */
  readonly opened?: AudienceWindow | null;
}

/** A window with the given screen setup whose `open` and permission query record their calls. */
function opener(setup: OpenerSetup): AudienceOpener & {
  readonly open: ReturnType<typeof vi.fn<Open>>;
  readonly query: ReturnType<typeof vi.fn<Query>>;
} {
  const open = vi.fn<Open>(() => setup.opened ?? null);
  const { permission } = setup;
  const query = vi.fn<Query>(() =>
    permission === 'throws'
      ? Promise.reject(new TypeError('Unknown permission'))
      : Promise.resolve({ state: permission ?? 'prompt' }),
  );
  return {
    screen:
      setup.isExtended === undefined
        ? PRESENTER_SCREEN
        : { ...PRESENTER_SCREEN, isExtended: setup.isExtended },
    ...(permission === undefined ? {} : { navigator: { permissions: { query } } }),
    ...(setup.getScreenDetails === undefined ? {} : { getScreenDetails: setup.getScreenDetails }),
    open,
    query,
  };
}

type Focus = AudienceWindow['focus'];
type MoveTo = AudienceWindow['moveTo'];
type ResizeTo = AudienceWindow['resizeTo'];

/** An open window whose members record their calls. */
function audienceWindow(): {
  closed: boolean;
  readonly focus: ReturnType<typeof vi.fn<Focus>>;
  readonly moveTo: ReturnType<typeof vi.fn<MoveTo>>;
  readonly resizeTo: ReturnType<typeof vi.fn<ResizeTo>>;
} {
  return {
    closed: false,
    focus: vi.fn<Focus>(),
    moveTo: vi.fn<MoveTo>(),
    resizeTo: vi.fn<ResizeTo>(),
  };
}

test('picks the first screen other than the current one', () => {
  expect(pickAudienceScreen({ screens: [laptop, projector, monitor], currentScreen: laptop })).toBe(
    projector,
  );
  expect(
    pickAudienceScreen({ screens: [laptop, projector, monitor], currentScreen: projector }),
  ).toBe(laptop);
});

test('returns null with one screen', () => {
  expect(pickAudienceScreen({ screens: [laptop], currentScreen: laptop })).toBeNull();
});

test('opens a pop-up at the default place without asking for screens when the permission is denied', async () => {
  const getScreenDetails = vi.fn<GetScreenDetails>(() =>
    Promise.reject(new DOMException('Permission denied', 'NotAllowedError')),
  );
  const view = opener({ isExtended: true, getScreenDetails, permission: 'denied' });
  await openAudienceWindow(view, URL);
  await settle();
  expect(view.query).toHaveBeenCalledWith({ name: WINDOW_MANAGEMENT_PERMISSION });
  expect(getScreenDetails).not.toHaveBeenCalled();
  expect(view.open).toHaveBeenCalledWith(URL, AUDIENCE_WINDOW_NAME, POPUP);
});

test('opens at the default place when the permission query throws or is missing', async () => {
  const getScreenDetails = vi.fn<GetScreenDetails>(() =>
    Promise.resolve({ screens: [laptop, projector], currentScreen: laptop }),
  );
  const throwing = opener({ isExtended: true, getScreenDetails, permission: 'throws' });
  await openAudienceWindow(throwing, URL);
  expect(throwing.open).toHaveBeenCalledWith(URL, AUDIENCE_WINDOW_NAME, POPUP);

  const missing = opener({ isExtended: true, getScreenDetails });
  await openAudienceWindow(missing, URL);
  expect(missing.open).toHaveBeenCalledWith(URL, AUDIENCE_WINDOW_NAME, POPUP);
  await settle();
  expect(getScreenDetails).not.toHaveBeenCalled();
});

test('opens at the default place with one screen or without the API', async () => {
  const getScreenDetails = vi.fn<GetScreenDetails>(() =>
    Promise.resolve({ screens: [laptop], currentScreen: laptop }),
  );
  const single = opener({ isExtended: false, getScreenDetails, permission: 'granted' });
  await openAudienceWindow(single, URL);
  expect(getScreenDetails).not.toHaveBeenCalled();
  expect(single.open).toHaveBeenCalledWith(URL, AUDIENCE_WINDOW_NAME, POPUP);

  const withoutApi = opener({ isExtended: true, permission: 'granted' });
  await openAudienceWindow(withoutApi, URL);
  expect(withoutApi.open).toHaveBeenCalledWith(URL, AUDIENCE_WINDOW_NAME, POPUP);

  const lone = opener({ isExtended: true, getScreenDetails, permission: 'granted' });
  await openAudienceWindow(lone, URL);
  expect(lone.open).toHaveBeenCalledWith(URL, AUDIENCE_WINDOW_NAME, POPUP);
});

test('places the window on the other screen with its avail rectangle when granted', async () => {
  const view = opener({
    isExtended: true,
    permission: 'granted',
    getScreenDetails: () =>
      Promise.resolve({ screens: [laptop, projector], currentScreen: laptop }),
  });
  await openAudienceWindow(view, URL);
  expect(view.open).toHaveBeenCalledWith(
    URL,
    AUDIENCE_WINDOW_NAME,
    'left=1920,top=0,width=1920,height=1080',
  );
});

test('opens at once without waiting for getScreenDetails when the permission is prompt', async () => {
  const { promise, resolve } = Promise.withResolvers<Awaited<ReturnType<GetScreenDetails>>>();
  const opened = audienceWindow();
  const view = opener({
    isExtended: true,
    permission: 'prompt',
    getScreenDetails: () => promise,
    opened,
  });
  expect(await openAudienceWindow(view, URL)).toBe(opened);
  expect(view.open).toHaveBeenCalledWith(URL, AUDIENCE_WINDOW_NAME, POPUP);
  expect(opened.moveTo).not.toHaveBeenCalled();

  // Once the prompt is answered, the opened window moves over the other screen.
  resolve({ screens: [laptop, monitor], currentScreen: laptop });
  await settle();
  expect(opened.moveTo).toHaveBeenCalledWith(-1920, 120);
  expect(opened.resizeTo).toHaveBeenCalledWith(1920, 1080);
});

test('leaves the window where it opened when the prompt is refused', async () => {
  const opened = audienceWindow();
  const view = opener({
    isExtended: true,
    permission: 'prompt',
    getScreenDetails: () => Promise.reject(new DOMException('Denied', 'NotAllowedError')),
    opened,
  });
  await openAudienceWindow(view, URL);
  await settle();
  expect(opened.moveTo).not.toHaveBeenCalled();
  expect(opened.resizeTo).not.toHaveBeenCalled();
});

test('resolves null when the browser blocks the window', async () => {
  expect(await openAudienceWindow(opener({}), URL)).toBeNull();
});

test('focuses the open audience window instead of opening the same URL again', async () => {
  const opened = audienceWindow();
  const view = opener({ opened });
  const launcher = createAudienceLauncher(view);
  expect(await launcher.open(URL)).toBe(opened);
  // A later position changes only the fragment; the open window follows it through the channel.
  expect(await launcher.open('https://example.com/talk/index.html#/3')).toBe(opened);
  expect(view.open).toHaveBeenCalledOnce();
  expect(opened.focus).toHaveBeenCalledOnce();
});

test('navigates the audience window when the URL changed or the window closed', async () => {
  const opened = audienceWindow();
  const view = opener({ opened });
  const launcher = createAudienceLauncher(view);
  await launcher.open(URL);
  const fixed = 'https://example.com/talk/index.html?stage=fixed#/1';
  await launcher.open(fixed);
  expect(view.open).toHaveBeenLastCalledWith(fixed, AUDIENCE_WINDOW_NAME, POPUP);

  opened.closed = true;
  await launcher.open(fixed);
  expect(view.open).toHaveBeenCalledTimes(3);
  expect(opened.focus).not.toHaveBeenCalled();
});

test('opens once when a second call comes before the first resolves', async () => {
  const opened = audienceWindow();
  const view = opener({
    isExtended: true,
    permission: 'prompt',
    getScreenDetails: () => Promise.resolve({ screens: [laptop], currentScreen: laptop }),
    opened,
  });
  const { promise, resolve } = Promise.withResolvers<Awaited<ReturnType<Query>>>();
  view.query.mockReturnValueOnce(promise);
  const launcher = createAudienceLauncher(view);

  // A double click asks twice while the permission query of the first click is pending.
  const first = launcher.open(URL);
  const second = launcher.open('https://example.com/talk/index.html?stage=fixed#/1');
  resolve({ state: 'prompt' });
  expect(await first).toBe(opened);
  expect(await second).toBe(opened);
  expect(view.open).toHaveBeenCalledOnce();
  expect(opened.focus).not.toHaveBeenCalled();
});

test('opens again after an opening that rejected', async () => {
  const opened = audienceWindow();
  const view = opener({ opened });
  view.open.mockImplementationOnce(() => {
    throw new DOMException('Blocked', 'SecurityError');
  });
  const launcher = createAudienceLauncher(view);
  await expect(launcher.open(URL)).rejects.toThrow('Blocked');
  expect(await launcher.open(URL)).toBe(opened);
  expect(view.open).toHaveBeenCalledTimes(2);
});
