# AGENTS.md

Guide for coding agents that write or edit this prismdeck deck. prismdeck turns `slides.md` into a deck that a browser draws with WebGPU and HTML in Canvas.

## Files

| File             | Content                                               |
| ---------------- | ----------------------------------------------------- |
| `slides.md`      | The slides: Markdown with YAML frontmatter            |
| `deck.config.ts` | Deck settings: `export default defineConfig({ ... })` |
| `public/`        | Static files, served as written at the site root      |
| `package.json`   | Scripts `dev`, `build`, `preview` and `typecheck`     |
| `tsconfig.json`  | Type checking of `deck.config.ts`                     |

## Commands

| Command             | Action                                                             |
| ------------------- | ------------------------------------------------------------------ |
| `npm run dev`       | Serves the deck at `http://localhost:3030` and reloads on a change |
| `npm run build`     | Writes the static site to `dist/`                                  |
| `npm run preview`   | Builds a copy with the presenter screen and serves it at port 4173 |
| `npm run typecheck` | Type-checks `deck.config.ts`                                       |

- Use the package manager of the project, for example `pnpm dev` instead of `npm run dev`.
- `prismdeck dev [entry]`, `prismdeck build [entry]` and `prismdeck preview [entry]` take the deck source as `entry`; the default is `slides.md`.
- `dev` and `preview` take `--port <n>`, `--host [host]` and `--open`. `build` takes `--out-dir <dir>` (default `dist`) and `--base <path>` (default `./`). `build` empties the output directory before it writes, and refuses an output directory that is or contains the deck's folder.
- A missing entry, an invalid configuration or a compile error prints a message and exits with code 1. Warnings print and do not fail the build.
- The presenter screen is at `/presenter/` in `dev` and `preview`. `build` writes it, with the notes, only when `presenter: true`.

## `slides.md` syntax

- The frontmatter at the top of the file (the headmatter) holds the deck keys and the keys of the first slide.
- A line `---` separates slides. When the line right after a separator looks like `key: value`, the lines up to the next `---` are the YAML frontmatter of that slide.
- Write the first key line of a slide's frontmatter on the line right after `---`, with no blank line between them. After a blank line, the key lines become body text.
- A `---` inside a fenced code block or inside an HTML comment does not separate slides.
- Use `***` for a horizontal rule, because `---` separates slides.
- `<!-- step -->` on a line of its own splits a slide into steps. Each step is a card; the next key press moves to the next card.
- The last HTML comment of a slide, when only whitespace follows it, holds the speaker notes. Notes are Markdown. `<!-- step -->` never becomes a note.
- Quote YAML values that start with `#` or contain `: `, for example `glyph: '#'` and `accent: '#00f0e0'`.

```text
---
title: Release notes
lang: en
---

# Release notes

What changed this month

---
title: Faster search
glyph: S
slab: Search returns in **half** the time.
---

# Faster search

The index now updates in the background.

<!-- step -->

- Results appear while you type
- Old results stay until new ones arrive

<!--
Show the search box before the second step.
-->
```

## Slide keys

| Key      | Values                                            | Default                                     | Effect                                                                                       |
| -------- | ------------------------------------------------- | ------------------------------------------- | -------------------------------------------------------------------------------------------- |
| `layout` | `cover`, `default`, `end`                         | `cover` on slide 1, `default` elsewhere     | `cover` draws the title as a wordmark; `end` draws a neon ring; `default` is a content slide |
| `title`  | string                                            | Text of the first heading, else `Slide <n>` | Name in the header, the presenter list and the label above the content                       |
| `effect` | `random` or a move id                             | The deck's `effect`                         | The page move into this slide. Ignored with a warning on an `end` slide                      |
| `accent` | `'#rrggbb'`, `['#rrggbb', '#rrggbb']`, `spectrum` | Assigned from the preset's colors           | The slide's two-color gradient, or the full spectrum                                         |
| `glyph`  | one grapheme                                      | none                                        | The `monolith` hero: one large character drawn as a neon tube                                |
| `slab`   | inline Markdown                                   | none                                        | The `keynote` hero: text on a tilted slab with a glowing rim                                 |
| `recap`  | `true`, `false`                                   | `false`                                     | On an `end` slide, adds a step with a link tile per `default` slide                          |

- Move ids: `particles`, `neon-burn`, `pixel-disintegrate`, `glitch-slit`, `page-curl`, `liquid-ripple`, `scanline-wipe`.
- A `default` slide shows `slab` in the `keynote` variant and `glyph` in the `monolith` variant. The `L` key switches the variant, so give a slide both keys when it needs a hero in both.
- An unknown key is an error that suggests the nearest known key.

## Deck keys

| Key          | Values                                | Default                    | Where                        |
| ------------ | ------------------------------------- | -------------------------- | ---------------------------- |
| `preset`     | `neon`                                | `neon`                     | `deck.config.ts`             |
| `title`      | string                                | Title of slide 1           | `deck.config.ts`, headmatter |
| `lang`       | BCP 47 tag                            | `en`                       | `deck.config.ts`, headmatter |
| `background` | `random`, `aurora`, `nebula`, `bokeh` | `random`                   | `deck.config.ts`, headmatter |
| `effect`     | `random` or a move id                 | `random`                   | `deck.config.ts`, headmatter |
| `effects`    | non-empty list of distinct move ids   | all seven                  | `deck.config.ts`, headmatter |
| `seed`       | integer from 0 to 4294967295          | none: random per page load | `deck.config.ts`, headmatter |
| `space`      | `constellation`, `helix`, `ring`      | `constellation`            | `deck.config.ts`, headmatter |
| `variant`    | `keynote`, `monolith`                 | `keynote`                  | `deck.config.ts`, headmatter |
| `stage`      | `fit`, `fixed`                        | `fit`                      | `deck.config.ts`             |
| `presenter`  | `true`, `false`                       | `false`                    | `deck.config.ts`             |
| `codeTheme`  | Shiki theme name                      | `github-dark`              | `deck.config.ts`             |

- Precedence: slide frontmatter, then headmatter, then `deck.config.ts`, then the preset.
- A deck key in the headmatter sets the deck default. A slide key in the headmatter applies to slide 1 only. `title` in the headmatter sets both the deck title and the title of slide 1.
- `preset`, `stage`, `presenter` and `codeTheme` are valid in `deck.config.ts` only.
- `stage: 'fixed'` lays the stage out at 1920×1080 and scales it to the window.
- `background: random` picks one of `aurora`, `nebula` and `bokeh` on each page load. `seed` fixes that background as well as the moves that `effect: random` picks.

## Code, HTML and images

- Fenced code blocks are highlighted at build time. Name the language after the fence. `{1,3-4}` after the language highlights those lines. The comments `// [!code ++]`, `// [!code highlight]` and `// [!code focus]` mark a line as added, highlighted or focused.
- An unknown language renders as plain text with a warning.
- HTML in `slides.md` is rendered as written and is not sanitized.
- Put an image next to `slides.md`, for example in `images/`, and refer to it with a relative path: `![Chart of the results](./images/results.png)` or `<img src="./images/results.png" alt="Chart of the results">`. The build imports the image and copies it into the output.
- A relative image path that names no file stops the build with the line of its slide. File names with spaces or non-ASCII characters work; write a path with a space in angle brackets: `![Photo](<./images/team photo.png>)`.
- A file in `public/` is copied into the output as written; refer to it with a root path such as `/logo.png`. The build turns the root path of a file in `public/` into a URL that works when the site is served from a sub-path, such as a project site of a static host. A root path that names no file in `public/` stays as written, and the build warns about it.

## What the canvas does not draw

The canvas draws the slide HTML through HTML in Canvas, which leaves out:

- images and iframes from another origin, such as an `<img>` with an `https://` URL;
- CSS `url()` references, such as `style="background: url(...)"`;
- SVG `<use>` and `<pattern>`.

The build prints a warning for each of them. Keep every image local, as described above, and draw SVG shapes inline without `<use>` or `<pattern>`.

## Keys during the talk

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

## Checklist

- `npm run build` passes and prints no warning.
- Speaker notes are in the last HTML comment of their slide.
- Horizontal rules use `***`.
- Every image is a local file: next to `slides.md` or in `public/`.
- The deck runs in a browser with HTML in Canvas and WebGPU, such as Chrome 157 or later.
