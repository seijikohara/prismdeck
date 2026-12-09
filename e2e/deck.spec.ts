/**
 * Smoke tests of the sample deck as `prismdeck preview` serves it. Tier 1 cannot hold them:
 * they need a real Chrome (mode detection, WebGPU, HTML in Canvas, keyboard input, screenshots)
 * and a real server (the built deck, its assets and the presenter page).
 */
import { expect, test, type BrowserContext } from '@playwright/test';
import {
  BUILT_DECK_URL,
  MOVE_TIMEOUT_MS,
  READY_CANVAS,
  STATIC_COLUMN,
  TEXT_MASK_LUMINANCE,
  TEXT_MASK_MAX_MISMATCH,
  compareTextMasks,
  expectHash,
  mountSlideClone,
  requireAdapter,
  waitForDeck,
  waitForRest,
} from './support.ts';

/** Step cards of the sample deck: slides of 1, 1, 1, 3 and 1 steps, then the end slide and its recap. */
const SAMPLE_STEP_CARDS = 9;
/** Recap tiles of the sample deck: one per `default` slide. */
const SAMPLE_RECAP_TILES = 4;
/** Columns of the recap grid at desktop sizes. */
const RECAP_COLUMNS = 3;
/** Images of the sample deck: one next to slides.md and one in public/. */
const SAMPLE_IMAGES = 2;
/** The image of the sample deck's public/, relative to the site root. */
const SAMPLE_PUBLIC_IMAGE = 'logo.svg';

test('opens the cover and moves with the keyboard; the hash follows', async ({ page }) => {
  await page.goto('/');
  await waitForDeck(page);
  await expectHash(page, '#/1');
  await expect(page.locator('section.page[data-slide="1"]').first()).toBeAttached();
  await expect(page.locator('.deck-header')).toContainText('Launching Example Notes');

  await page.keyboard.press('ArrowRight');
  await expectHash(page, '#/2');
  await page.keyboard.press('ArrowLeft');
  await expectHash(page, '#/1');
});

test('?mode=fallback shows every card in one column and the recap tiles in a grid', async ({
  page,
}) => {
  await page.goto('/?mode=fallback');
  const cards = page.locator(`${STATIC_COLUMN} .step`);
  await expect(cards).toHaveCount(SAMPLE_STEP_CARDS);
  await expect(page.locator('canvas')).toHaveCount(0);
  const boxes = await cards.evaluateAll((elements) =>
    elements.map((element) => {
      const rect = element.getBoundingClientRect();
      return { left: rect.left, top: rect.top, bottom: rect.bottom };
    }),
  );
  for (const [index, box] of boxes.entries()) {
    expect(box.left).toBe(boxes[0]?.left);
    if (index > 0) {
      expect(box.top).toBeGreaterThanOrEqual(boxes[index - 1]?.bottom ?? Number.POSITIVE_INFINITY);
    }
  }

  // The recap card lays its tiles out as a grid of RECAP_COLUMNS columns inside the card.
  const recapCard = `${STATIC_COLUMN} .step:has(.recap)`;
  await expect(page.locator(`${recapCard} .recap`)).toHaveCSS('display', 'grid');
  await expect(page.locator(`${recapCard} .recap-tile`)).toHaveCount(SAMPLE_RECAP_TILES);
  // Document order puts the card before its tiles.
  const [card, ...tiles] = await page
    .locator(`${recapCard}, ${recapCard} .recap-tile`)
    .evaluateAll((elements) =>
      elements.map((element) => {
        const rect = element.getBoundingClientRect();
        return { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom };
      }),
    );
  expect(new Set(tiles.map((tile) => tile.left)).size).toBe(
    Math.min(RECAP_COLUMNS, SAMPLE_RECAP_TILES),
  );
  for (const tile of tiles) {
    expect(tile.left).toBeGreaterThanOrEqual(card?.left ?? Number.POSITIVE_INFINITY);
    expect(tile.top).toBeGreaterThanOrEqual(card?.top ?? Number.POSITIVE_INFINITY);
    expect(tile.right).toBeLessThanOrEqual(card?.right ?? Number.NEGATIVE_INFINITY);
    expect(tile.bottom).toBeLessThanOrEqual(card?.bottom ?? Number.NEGATIVE_INFINITY);
  }
});

test('an unsupported browser shows only the notice and the README link', async ({ page }) => {
  await page.addInitScript(() => {
    if (typeof GPUQueue === 'function') {
      Reflect.deleteProperty(GPUQueue.prototype, 'drawElementImageToTexture');
    }
  });
  await page.goto('/');
  await expect(page.locator('main.notice > p').first()).toHaveText(
    'This presentation needs a browser that supports HTML in Canvas and WebGPU, such as Chrome 157 or later.',
  );
  const link = page.locator('main.notice a');
  await expect(link).toHaveAttribute('href', 'https://github.com/seijikohara/prismdeck#readme');
  await expect(link).toHaveText(
    'Read the prismdeck README for the supported browsers and the documentation',
  );
  await expect(page.locator('canvas, .deck-header, .static-display')).toHaveCount(0);
});

test('the canvas mode mounts and moves with particles', async ({ page }) => {
  await page.goto('/?transition=particles&seed=2026');
  await requireAdapter(page);
  const canvas = page.locator(READY_CANVAS);
  await expect(canvas).toBeAttached({ timeout: MOVE_TIMEOUT_MS });

  await page.keyboard.press('ArrowRight');
  await expect(canvas).toHaveAttribute('data-last-transition', 'particles', {
    timeout: MOVE_TIMEOUT_MS,
  });
  await expectHash(page, '#/2');
  await waitForRest(page);
});

test('repeated key presses end on the last requested view', async ({ page }) => {
  await page.goto('/');
  await waitForDeck(page);
  for (let press = 0; press < 5; press += 1) {
    // oxlint-disable-next-line no-await-in-loop -- each press follows the one before
    await page.keyboard.press('ArrowRight');
  }
  // Slides 1 to 3 have one step each and slide 4 has three: five steps forward end on 4/3.
  await expectHash(page, '#/4/3');
  await waitForRest(page);
  await expectHash(page, '#/4/3');
});

test('loads no resource from another origin', async ({ page, baseURL }) => {
  const urls: string[] = [];
  page.on('request', (request) => {
    urls.push(request.url());
  });
  await page.goto('/');
  await waitForDeck(page);
  await page.keyboard.press('ArrowRight');
  await expectHash(page, '#/2');
  await page.waitForLoadState('networkidle');

  const origin = new URL(baseURL ?? '').origin;
  const foreign = urls.filter((url) => !url.startsWith('data:') && new URL(url).origin !== origin);
  expect(urls.length).toBeGreaterThan(0);
  expect(foreign).toEqual([]);
});

/**
 * Compares the text masks of the canvas at rest and of the slide DOM at `hash`, where the
 * slide numbered `slide` (one-based) shows. Opens a page of its own: a second `goto` that
 * changes only the hash would move the deck that an earlier one left.
 */
async function expectTextAtRest(
  context: BrowserContext,
  hash: string,
  slide: number,
): Promise<void> {
  const page = await context.newPage();
  try {
    await page.goto(`/${hash}`);
    await requireAdapter(page);
    await expect(page.locator(READY_CANVAS)).toBeAttached({ timeout: MOVE_TIMEOUT_MS });
    await waitForRest(page);
    // Thumbnails capture last; once they are done, no upload changes the stage.
    await expect
      .poll(() => page.locator('canvas.stage-canvas').getAttribute('data-thumbnails'), {
        timeout: MOVE_TIMEOUT_MS,
      })
      .toMatch(/^(\d+)\/\1$/);

    const canvasShot = (await page.screenshot({ scale: 'css' })).toString('base64');
    const boxes = await page.evaluate(mountSlideClone, slide);
    const domShot = (await page.screenshot({ scale: 'css' })).toString('base64');
    const { compared, differing } = await page.evaluate(compareTextMasks, {
      canvasShot,
      domShot,
      boxes,
      luminance: TEXT_MASK_LUMINANCE,
    });

    expect(compared, `text pixels of ${hash}`).toBeGreaterThan(0);
    expect(differing / compared, `mask mismatch of ${hash}`).toBeLessThanOrEqual(
      TEXT_MASK_MAX_MISMATCH,
    );
  } finally {
    await page.close();
  }
}

test('slide text at rest matches the slide DOM at the same stage size', async ({ context }) => {
  // The cover's hero card and a body card of a later slide.
  await expectTextAtRest(context, '#/1', 1);
  await expectTextAtRest(context, '#/4/2', 4);
});

test('the build without presenter: true has no presenter page and shows its images under a sub-path', async ({
  page,
  request,
}) => {
  const deck = await request.get(BUILT_DECK_URL);
  expect(deck.status()).toBe(200);
  const presenter = await request.get(`${BUILT_DECK_URL}presenter/`);
  expect(presenter.status()).toBe(404);

  // The image next to slides.md and the image of public/ both load under the sub-path.
  await page.goto(`${BUILT_DECK_URL}?mode=fallback`);
  const images = page.locator(`${STATIC_COLUMN} img`);
  await expect(images).toHaveCount(SAMPLE_IMAGES);
  await expect
    .poll(() =>
      images.evaluateAll((elements) =>
        elements.flatMap((element) =>
          element instanceof HTMLImageElement && element.complete && element.naturalWidth > 0
            ? []
            : [element.getAttribute('src')],
        ),
      ),
    )
    .toEqual([]);
  const sources = await images.evaluateAll((elements) =>
    elements.map((element) => (element instanceof HTMLImageElement ? element.src : '')),
  );
  expect(sources).toContain(`${BUILT_DECK_URL}${SAMPLE_PUBLIC_IMAGE}`);
});
