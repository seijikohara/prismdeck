# prismdeck

[![npm: prismdeck](https://img.shields.io/npm/v/prismdeck?label=prismdeck)](https://www.npmjs.com/package/prismdeck)
[![npm: create-prismdeck](https://img.shields.io/npm/v/create-prismdeck?label=create-prismdeck)](https://www.npmjs.com/package/create-prismdeck)
[![License: MIT](https://img.shields.io/npm/l/prismdeck)](LICENSE)

Spatial presentation decks from Markdown, drawn with WebGPU and HTML in Canvas.

**Demo:** [seijikohara.github.io/prismdeck](https://seijikohara.github.io/prismdeck/) is the documentation deck of `site/`, built with prismdeck: it explains prismdeck and uses the features it explains wherever a slide can show them. Its presenter screen, with the speaker notes, is at [`/presenter/`](https://seijikohara.github.io/prismdeck/presenter/). The deck needs a browser that runs HTML in Canvas and WebGPU, such as Chrome 157 or later (see [Browser support](#browser-support)).

![prismdeck moving between three slides with the particles, neon-burn and pixel-disintegrate page moves](https://github.com/user-attachments/assets/1bacf88e-c549-43d6-a9f5-0e07dd298c72)

## What it is

prismdeck builds spatial decks from Markdown. A spatial deck places the slide cards in one 3D space and moves between slides with camera flights and GPU effects.

- An author writes `slides.md` and an optional `deck.config.ts`.
- `prismdeck dev` serves the deck while the author writes it.
- `prismdeck build` writes a static site that runs from any path of any static host.
- `prismdeck preview` builds the deck with the presenter screen and serves it.

The rendering rests on two browser features. HTML in Canvas draws the slide DOM into WebGPU textures, so slides stay real HTML: styled with CSS and laid out by the browser. WebGPU and WGSL shaders composite the animated background, the cards, the hero effects and the page moves.

The repository holds two packages:

| Package            | Content                                              |
| ------------------ | ---------------------------------------------------- |
| `prismdeck`        | The CLI, the Vite plugin and the browser runtime     |
| `create-prismdeck` | The project generator behind `pnpm create prismdeck` |

## Requirements

- Node.js 24 or later.
- A browser that runs HTML in Canvas and WebGPU, such as Chrome 157 or later (see [Browser support](#browser-support)).

## Quick start

```sh
pnpm create prismdeck
```

The generator asks for a project directory (default `prismdeck-deck`) and whether to install the dependencies; the default answer is no. A generated project runs without edits. `pnpm install` is needed when the generator did not install the dependencies:

```sh
cd prismdeck-deck
pnpm install
pnpm dev
```

| Command                     | Behavior                                                             |
| --------------------------- | -------------------------------------------------------------------- |
| `prismdeck dev [entry]`     | Starts the development server on port 3030                           |
| `prismdeck build [entry]`   | Writes the static site to `dist`                                     |
| `prismdeck preview [entry]` | Builds the deck with the presenter screen and serves it on port 4173 |

`entry` defaults to `slides.md` in the current directory. `prismdeck build` empties the output directory (`dist`, or the directory of `--out-dir <dir>`) before it writes, also when the directory lies outside the deck's folder, and refuses an output directory that is or contains the deck's folder.

## Install

`pnpm create prismdeck` starts a new project. To add prismdeck to an existing project, install it and its peer dependency Vite:

```sh
pnpm add prismdeck
pnpm add -D vite
```

Run the deck with the `prismdeck` CLI, for example from a script such as `"slides": "prismdeck dev slides/slides.md"`, rather than adding the Vite plugin of `prismdeck/vite` to the project's Vite configuration: the CLI loads and validates `deck.config.ts`, and builds the deck with a Vite configuration of its own.

Prereleases are published under an npm dist-tag such as `beta` or `next` instead of `latest`, for example `pnpm add prismdeck@beta`.

## Configuration

`deck.config.ts` default-exports `defineConfig({...})`. The deck keys:

| Key          | Type                                        | Default                        | Where              |
| ------------ | ------------------------------------------- | ------------------------------ | ------------------ |
| `preset`     | `neon`                                      | `neon`                         | config             |
| `title`      | string                                      | Title of slide 1               | config, headmatter |
| `lang`       | BCP 47 tag                                  | `en`                           | config, headmatter |
| `background` | `random` \| `aurora` \| `nebula` \| `bokeh` | `random`                       | config, headmatter |
| `effect`     | `random` \| move id                         | `random`                       | config, headmatter |
| `effects`    | non-empty array of distinct move ids        | all seven                      | config, headmatter |
| `seed`       | integer 0 to 2^32−1                         | none (random per page load)    | config, headmatter |
| `space`      | `constellation` \| `helix` \| `ring`        | `constellation`                | config, headmatter |
| `variant`    | `keynote` \| `monolith`                     | `keynote`                      | config, headmatter |
| `stage`      | `fit` \| `fixed`                            | `fit`                          | config             |
| `presenter`  | boolean                                     | `false` (affects `build` only) | config             |
| `codeTheme`  | Shiki theme name                            | `github-dark`                  | config             |

- The move ids are `particles`, `neon-burn`, `pixel-disintegrate`, `glitch-slit`, `page-curl`, `liquid-ripple` and `scanline-wipe`.
- `background: random` draws one of `aurora`, `nebula` and `bokeh` per page load. `seed` fixes that background as well as the moves that `effect: random` picks.
- Precedence: slide frontmatter > headmatter > `deck.config.ts` > preset > built-in defaults.
- Scope: a deck key in the headmatter sets the deck default. A slide key in the headmatter applies to slide 1 only. `title` in the headmatter sets both the deck title and the title of slide 1. `effect` is both a deck key and a slide key.
- `preset`, `stage`, `presenter` and `codeTheme` are valid in `deck.config.ts` only, because the CLI needs them before it compiles `slides.md`.
- `prismdeck build` writes no presenter page and no speaker note unless `presenter: true`.

## Slide syntax

The syntax follows the conventions of [Slidev](https://sli.dev/guide/syntax).

- The frontmatter at the top of the file (the headmatter) holds the deck keys and the keys of the first slide. Blank lines and a byte order mark may precede its opening `---`.
- A line `---` separates slides. When the line right after a separator matches `/^[A-Za-z][\w-]*\s*:/`, the lines up to the next `---` are that slide's YAML frontmatter.
- A `---` inside a fenced code block (three or more backticks or tildes) or inside an HTML comment does not separate slides.
- An HTML comment that runs past its line opens only where `<!--` starts a line, after up to three spaces, as a CommonMark HTML block does. A `<!--` inside an inline code span opens no comment. A comment that opens in the middle of a line and does not close on that line holds no notes, and the build warns about it with its line.
- The last HTML comment of a slide, when only whitespace follows it, holds the speaker notes. Notes are Markdown.
- `<!-- step -->` on a line of its own splits a slide into steps. It is reserved: it never becomes a note.
- A horizontal rule uses `***`, because `---` separates slides.

Example:

```text
---
title: Shipping small
lang: en
background: aurora
seed: 7
---

# Shipping small

Release habits for busy teams

---
title: Batch size
glyph: 小
slab: Small batches fail small.
---

# Small changes travel fast

Every change waits in a queue. Smaller changes wait less.

<!-- step -->

- One concern per pull request
- Review within a day

<!--
Pause after the first step. Ask how long the last review took.
-->
```

### Slide keys

| Key      | Type                                            | Default                                                  | Meaning                                                                                                                                               |
| -------- | ----------------------------------------------- | -------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `layout` | `cover` \| `default` \| `end`                   | `cover` on slide 1, `default` elsewhere                  | `cover` draws the wordmark title. `end` draws the neon ring. `default` draws a content slide                                                          |
| `title`  | string                                          | Text of the first heading of the slide, else `Slide <n>` | Name in the header indicator, the presenter list, and the kicker above the content                                                                    |
| `effect` | `random` \| move id                             | The deck's `effect`                                      | The page move into this slide. On an `end` slide the key is a build warning and is ignored, because every move into an `end` slide flies `grand-tour` |
| `accent` | `#rrggbb` \| `[#rrggbb, #rrggbb]` \| `spectrum` | Assigned from the preset's spectrum                      | The slide's two-color gradient, or the full spectrum                                                                                                  |
| `glyph`  | one grapheme                                    | none                                                     | The monolith hero: one large character drawn as a neon tube                                                                                           |
| `slab`   | inline Markdown string                          | none                                                     | The keynote hero: text on a tilted slab with a glowing rim                                                                                            |
| `recap`  | boolean                                         | `false`                                                  | On an `end` slide, adds a step with a tile per `default` slide that links to it                                                                       |

An unknown key is an error that suggests the nearest known key.

## Presenting

The deck moves with the keyboard:

| Key                            | Command                                                                                            |
| ------------------------------ | -------------------------------------------------------------------------------------------------- |
| `→` `Space` `PageDown` `Enter` | Next step or slide                                                                                 |
| `←` `PageUp` `Shift+Space`     | Previous step or slide; a previous slide opens at its last step                                    |
| `Home` `End`                   | First slide, last slide                                                                            |
| `L`                            | Toggle the variant; stored in `localStorage` under `prismdeck:variant`                             |
| `T`                            | Toggle the HUD (elapsed time)                                                                      |
| `F`                            | Full screen                                                                                        |
| `O`                            | Toggle the overview (canvas mode only); leaving returns to the slide the overview was entered from |
| `Escape`                       | Leave the overview back to the slide it was entered from (canvas mode only)                        |
| `?`                            | Key list                                                                                           |

The URL hash names the position: `#/<slide>` for the first step of a slide and `#/<slide>/<step>` for a later step, both one-based.

The presenter screen at `/presenter/` shows the current view, the next view, the notes of the current slide, the elapsed time and the slide list:

- The slide list nests the steps of each slide of two or more steps under it, each named by its first heading, or else by the text of its first block. A pick from the list moves to that slide or step.
- A strip under the current view shows every step of the current slide; a pick from the strip moves to that step.
- The label of the current view names its step, such as `Current · Step 2 / 3`. The label of the next view says what the next key shows: `Next · Step 3 / 3` for a step of the same slide, `Next slide · 14 Slide keys` for the next slide. A next view of another slide is framed in that slide's accent.
- `prismdeck dev` and `prismdeck preview` serve the presenter screen. `prismdeck build` writes `presenter/index.html` and the notes only with `presenter: true` in `deck.config.ts`; without it, no file of the built site contains a note.
- The **Open audience window** button opens the deck in a window of its own. The presenter and every window of the deck follow each other's moves over a `BroadcastChannel`, so a key in either window moves both.
- The **Fixed 1920×1080 stage** checkbox opens the audience window with the stage laid out at 1920×1080 CSS px and scaled to the window.
- The presenter screen keeps its position in its own URL hash, so a reload keeps it. An edit of that hash, such as `#/13/2` typed in the address bar, moves the presenter and the audience as a key does; a hash that names no slide of the deck shows the first slide.

## Browser support

prismdeck supports the latest browsers that run both HTML in Canvas and WebGPU. Chrome 157 and later meet both on Windows, macOS and ChromeOS. The runtime chooses one of three modes when the page loads:

| Mode          | Condition                                                                                                                                                                                                                                                      |
| ------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `unsupported` | HTML in Canvas is missing (`canvas.content` does not read back `'drawable'` after `setAttribute('content', 'drawable')`), or WebGPU element upload is missing (not a secure context, no `navigator.gpu`, or no `GPUQueue.prototype.drawElementImageToTexture`) |
| `static`      | Supported, and one of: `?mode=fallback`, `prefers-reduced-motion: reduce`, a viewport below 1024×640 CSS px                                                                                                                                                    |
| `canvas`      | Otherwise                                                                                                                                                                                                                                                      |

- The `unsupported` mode shows only a notice and a link below it. The notice reads: "This presentation needs a browser that supports HTML in Canvas and WebGPU, such as Chrome 157 or later." The link reads "Read the prismdeck README for the supported browsers and the documentation" and opens this README in the same tab.
- The `static` mode renders every step card of every slide in one scrolling column with the theme's CSS and no canvas.
- The canvas mode switches to `static` for the rest of the page's life when the GPU adapter or device cannot be obtained, when a lost device is not restored within 5 seconds of visible time, when the device reports an uncaptured error, or when the viewport shrinks below 1024×640 CSS px.

## Development

[CONTRIBUTING.md](CONTRIBUTING.md) describes the setup, the commands, the test tiers and the commit convention.

## License

[MIT](LICENSE)
