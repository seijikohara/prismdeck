import { defineConfig, devices, type PlaywrightTestConfig } from '@playwright/test';
import { BUILT_DECK_PORT, BUILT_DECK_URL, DECK_ORIGIN, DECK_PORT } from './e2e/support.ts';

const CI = process.env['CI'] !== undefined;
/** The longest wait for a server to answer: `prismdeck preview` builds the deck first. */
const SERVER_START_TIMEOUT_MS = 120_000;

const config: PlaywrightTestConfig = defineConfig({
  testDir: 'e2e',
  forbidOnly: CI,
  retries: 0,
  reporter: CI ? [['github'], ['html', { open: 'never' }]] : [['list']],
  use: {
    ...devices['Desktop Chrome'],
    channel: 'chrome',
    baseURL: DECK_ORIGIN,
  },
  webServer: [
    {
      // The sample deck as `prismdeck preview` builds and serves it, presenter included.
      command: `pnpm --filter basic preview --port ${DECK_PORT}`,
      url: DECK_ORIGIN,
      reuseExistingServer: !CI,
      timeout: SERVER_START_TIMEOUT_MS,
    },
    {
      // dist/ of the sample deck as `prismdeck build` wrote it (`pnpm build`), served as is
      // under a sub-path.
      command: `pnpm --filter basic exec vite preview --config ../../e2e/built-deck.config.ts --outDir dist --port ${BUILT_DECK_PORT} --strictPort`,
      url: BUILT_DECK_URL,
      reuseExistingServer: !CI,
      timeout: SERVER_START_TIMEOUT_MS,
    },
  ],
});

export default config;
