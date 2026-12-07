/**
 * The presenter page moves the audience page over BroadcastChannel. Tier 1 cannot hold it: it
 * needs two pages of one real browser and the presenter page as `prismdeck preview` serves it.
 */
import { expect, test } from '@playwright/test';
import { expectHash, waitForDeck } from './support.ts';

test('the presenter page moves the audience page', async ({ context }) => {
  // The static display keeps the audience independent of WebGPU.
  const audience = await context.newPage();
  await audience.goto('/?mode=fallback');
  await waitForDeck(audience);
  await expectHash(audience, '#/1');

  const presenter = await context.newPage();
  await presenter.goto('/presenter/');
  await expect(presenter.locator('.presenter-current')).toBeVisible();

  await presenter.keyboard.press('ArrowRight');
  await expectHash(audience, '#/2');
  await presenter.keyboard.press('ArrowRight');
  await expectHash(audience, '#/3');
});
