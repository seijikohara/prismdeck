import { defineConfig } from 'prismdeck';

// Each key holds its default value. Change a value, or delete the key to keep the default.
// The slides.md headmatter and each slide's frontmatter take precedence over this file.
export default defineConfig({
  // The preset sets the colors, the fonts and the defaults of the keys below.
  preset: 'neon',
  // The deck title. The default is the title of the first slide.
  // title: 'My deck',
  // The language of the slides, as a BCP 47 tag.
  lang: 'en',
  // The animated background: 'random', 'aurora', 'nebula' or 'bokeh'.
  // 'random' picks one of the other three on each page load.
  background: 'random',
  // The page move into each slide: 'random', or one of the moves in `effects`.
  effect: 'random',
  // The page moves that 'random' picks from.
  effects: [
    'particles',
    'neon-burn',
    'pixel-disintegrate',
    'glitch-slit',
    'page-curl',
    'liquid-ripple',
    'scanline-wipe',
  ],
  // An integer from 0 to 4294967295 repeats the same random moves and background on every load.
  // Without it, each page load picks them anew.
  // seed: 7,
  // How the slides are placed in space: 'constellation', 'helix' or 'ring'.
  space: 'constellation',
  // The slide design: 'keynote' draws the `slab` hero, 'monolith' draws the `glyph` hero.
  variant: 'keynote',
  // 'fit' fills the window; 'fixed' lays the stage out at 1920×1080 and scales it to fit.
  stage: 'fit',
  // Whether `prismdeck build` writes the presenter page and the speaker notes.
  presenter: false,
  // The Shiki theme of the code blocks.
  codeTheme: 'github-dark',
});
