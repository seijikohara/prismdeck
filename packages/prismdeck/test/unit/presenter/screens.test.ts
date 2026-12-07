import {
  AUDIENCE_WINDOW_NAME,
  openAudienceWindow,
  pickAudienceScreen,
  type AudienceOpener,
  type ScreenArea,
} from '../../../src/runtime/presenter/screens.ts';

const URL = 'https://example.com/talk/index.html#/1';

function area(availLeft: number, availTop = 0): ScreenArea {
  return { availLeft, availTop, availWidth: 1920, availHeight: 1080 };
}

const laptop = area(0);
const projector = area(1920);
const monitor = area(-1920, 120);

type Open = AudienceOpener['open'];
type GetScreenDetails = NonNullable<AudienceOpener['getScreenDetails']>;

/** A window with the given screen setup whose `open` records its calls and returns null. */
function opener(
  setup: Pick<AudienceOpener, 'getScreenDetails'> & { readonly isExtended?: boolean },
): AudienceOpener & { readonly open: ReturnType<typeof vi.fn<Open>> } {
  const open = vi.fn<Open>(() => null);
  return {
    screen: setup.isExtended === undefined ? {} : { isExtended: setup.isExtended },
    ...(setup.getScreenDetails === undefined ? {} : { getScreenDetails: setup.getScreenDetails }),
    open,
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

test('opens at the default place without permission', async () => {
  const getScreenDetails = vi.fn<GetScreenDetails>(() =>
    Promise.reject(new DOMException('Permission denied', 'NotAllowedError')),
  );
  const view = opener({ isExtended: true, getScreenDetails });
  await openAudienceWindow(view, URL);
  expect(getScreenDetails).toHaveBeenCalledOnce();
  expect(view.open).toHaveBeenCalledWith(URL, AUDIENCE_WINDOW_NAME);
});

test('opens at the default place with one screen or without the API', async () => {
  const getScreenDetails = vi.fn<GetScreenDetails>(() =>
    Promise.resolve({ screens: [laptop], currentScreen: laptop }),
  );
  const single = opener({ isExtended: false, getScreenDetails });
  await openAudienceWindow(single, URL);
  expect(getScreenDetails).not.toHaveBeenCalled();
  expect(single.open).toHaveBeenCalledWith(URL, AUDIENCE_WINDOW_NAME);

  const withoutApi = opener({ isExtended: true });
  await openAudienceWindow(withoutApi, URL);
  expect(withoutApi.open).toHaveBeenCalledWith(URL, AUDIENCE_WINDOW_NAME);

  const lone = opener({ isExtended: true, getScreenDetails });
  await openAudienceWindow(lone, URL);
  expect(lone.open).toHaveBeenCalledWith(URL, AUDIENCE_WINDOW_NAME);
});

test('places the window on the other screen with its avail rectangle', async () => {
  const view = opener({
    isExtended: true,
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

test('resolves null when the browser blocks the window', async () => {
  expect(await openAudienceWindow(opener({}), URL)).toBeNull();
});
