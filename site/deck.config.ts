import { defineConfig } from 'prismdeck';

// The site publishes the deck with its presenter screen, so the build writes the presenter
// page and the speaker notes. The deck sets no seed, so every page load picks new random moves
// and a new background.
export default defineConfig({
  presenter: true,
});
