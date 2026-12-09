import { defineConfig } from 'prismdeck';

// The site publishes the deck with its presenter screen, so the build writes the presenter
// page and the speaker notes. The seed repeats the same random moves and background on every
// page load.
export default defineConfig({
  seed: 2026,
  presenter: true,
});
