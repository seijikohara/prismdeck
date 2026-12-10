---
title: prismdeck
lang: en
---

# Spatial presentation decks from Markdown

Drawn with WebGPU and HTML in Canvas. Press → to begin.

<!--
This deck explains prismdeck and is built with prismdeck from `site/slides.md` in the repository. The slides use the features they explain wherever a slide can show them. The presenter screen shows a note like this one for every slide.
-->

---
title: What it is
slab: Markdown in, a **spatial deck** out.
---

# Slides in one 3D space

<!-- step -->

- An author writes `slides.md` and an optional `deck.config.ts`.
- A spatial deck places the slide cards in one 3D space and moves between slides with camera flights and GPU effects.
- HTML in Canvas draws the slide DOM into WebGPU textures, so slides stay real HTML: styled with CSS and laid out by the browser.
- WebGPU and WGSL shaders composite the animated background, the cards, the hero effects and the page moves.

<!--
The tilted panel under the heading is the slab hero of the keynote variant. The second card of this slide is a step: the camera moved down to it with the fixed move `step-descend`.
-->

---
title: Moving around
---

# Press the keys as you read

→ moves on and ← moves back. Try `O`, `L`, `T`, `F` and `?` on any slide; a second press of the same key toggles each of them back.

<!-- step -->

| Key                            | Command                                 |
| ------------------------------ | --------------------------------------- |
| `→` `Space` `PageDown` `Enter` | Next step or slide                      |
| `←` `PageUp` `Shift+Space`     | Previous step or slide                  |
| `Home` `End`                   | First slide, last slide                 |
| `O`                            | Overview of every card                  |
| `L`                            | Switch the variant: keynote or monolith |
| `T`                            | Elapsed time                            |
| `F`                            | Full screen                             |
| `?`                            | Key list                                |

<!--
The overview, which `O` opens, exists in the canvas mode only. Keys held with Meta, Ctrl or Alt go to the browser.
-->

---
title: Create a project
---

## One command creates a deck

```sh
pnpm create prismdeck
cd prismdeck-deck
pnpm install
pnpm dev
```

The generator asks for a project directory (default `prismdeck-deck`) and whether to install the dependencies. Run `pnpm install` when it did not install them.

<!--
The install prompt defaults to no. `pnpm create prismdeck [dir] --yes` accepts the defaults without prompts: it skips the install and never writes into a non-empty directory. A generated project runs without edits.
-->

---
title: Commands
---

# Three commands

`dev` serves the deck while the author writes it, `build` writes the site, and `preview` serves a built copy. Press → for the details.

<!-- step -->

| Command                     | Behavior                                                   |
| --------------------------- | ---------------------------------------------------------- |
| `prismdeck dev [entry]`     | Serves the deck on port 3030 and reloads on a change       |
| `prismdeck build [entry]`   | Writes the static site to `dist`                           |
| `prismdeck preview [entry]` | Builds a copy with the presenter screen; serves it on 4173 |

`entry` defaults to `slides.md`. `dev` and `preview` take `--port`, `--host` and `--open`; `build` takes `--out-dir` and `--base`.

<!--
A missing entry, an invalid configuration or a compile error prints a message and exits with code 1. Warnings print and do not fail the build.
-->

---
title: Project files
---

# What a new project holds

The generator copies a template that runs as it is.

<!-- step -->

| File                                | Content                                            |
| ----------------------------------- | -------------------------------------------------- |
| `slides.md`                         | The slides: Markdown with YAML frontmatter         |
| `deck.config.ts`                    | Deck settings, with the defaults written out       |
| `public/`                           | Static files, copied into the output as written    |
| `package.json`                      | Scripts `dev`, `build`, `preview` and `typecheck`  |
| `tsconfig.json`                     | Type checking of `deck.config.ts`                  |
| `AGENTS.md`                         | The author guide for coding agents                 |
| `CLAUDE.md`                         | `@AGENTS.md`                                       |
| `.claude/skills/prismdeck/SKILL.md` | An Agent Skill for writing decks                   |

<!--
The template's `slides.md` is a short sample deck that uses the slide keys, a step, a note and a highlighted code block.
-->

---
title: Existing projects
---

## Add prismdeck to a project

```sh
pnpm add prismdeck
pnpm add -D vite
```

Run the deck with the CLI, for example from a script such as `"slides": "prismdeck dev slides/slides.md"`. The CLI loads and validates `deck.config.ts` and builds with a Vite configuration of its own.

<!--
Vite is a peer dependency. Use the CLI rather than adding the Vite plugin of `prismdeck/vite` to the project's Vite configuration.
-->

---
title: Headmatter
---

## The headmatter sets up the deck

```md
---
title: prismdeck
lang: en
---

# Spatial presentation decks from Markdown
```

The frontmatter at the top of `slides.md` holds the deck keys and the keys of slide 1, as at the start of this deck.

<!--
The `---` lines inside the code block above do not separate slides, because a `---` inside a fenced code block never does.
-->

---
title: Separators
---

# Three dashes start a slide

A line `---` separates slides. Press → for the rules of the slide frontmatter.

***

`***` draws a horizontal rule, like the line above.

<!-- step -->

- Key lines right after a `---`, up to the next `---`, are the slide's YAML frontmatter.
- Write the first key on the line right after `---`. After a blank line, key lines become body text.
- A `---` inside a fenced code block or an HTML comment separates nothing.
- Quote YAML values that start with `#`: `accent: '#00f0e0'`.

<!--
The syntax follows the conventions of Slidev. A slide's frontmatter starts when the line after a separator matches `/^[A-Za-z][\w-]*\s*:/`.
-->

---
title: Speaker notes
---

## Notes go in the last comment

The last HTML comment of a slide, when only whitespace follows it, holds the speaker notes, in Markdown. The deck never shows them; the presenter screen does.

[Open the presenter screen](./presenter/#/10) to read the note of this slide.

<!--
This is the note of slide 10. The presenter screen shows it next to the current and the next view. A build without `presenter: true` writes no note into any file.
-->

---
title: Steps
---

# Reveal a slide in steps

`<!-- step -->` on a line of its own splits a slide into steps. Press → for the next step.

<!-- step -->

- Each step is a card of its own, stacked below the card before it.
- → moves the camera down to the next card with the fixed move `step-descend`.
- A step marker never becomes a note.

<!-- step -->

- ← returns to the previous step. A previous slide opens at its last step.
- The URL hash names the step: this card is `#/11/3`.

<!--
This slide has three steps. The first card is the hero card; the later cards put the slide heading in a column on the left.
-->

---
title: Code
---

## Highlighted at build time

```ts {4}
import { defineConfig } from 'prismdeck';

export default defineConfig({
  codeTheme: 'github-dark',
  background: 'nebula', // [!code ++]
});
```

Shiki highlights the block when the deck builds. Press → for its source.

<!-- step -->

<pre><code>&#96;&#96;&#96;ts {4}
import { defineConfig } from 'prismdeck';

export default defineConfig({
  codeTheme: 'github-dark',
  background: 'nebula', // [!code ++]
});
&#96;&#96;&#96;</code></pre>

- Name the language after the fence. `{1,3-4}` highlights lines.
- `// [!code ++]`, `// [!code highlight]` and `// [!code focus]` mark a line as added, highlighted or focused.
- The browser loads no highlighter.

<!--
`codeTheme` in `deck.config.ts` names the Shiki theme; the default is `github-dark`. An unknown language renders as plain text with a warning.
-->

---
title: Images and HTML
---

# Images stay local; HTML passes through

<svg width="240" height="80" viewBox="0 0 240 80" role="img" aria-label="Three overlapping circles"><circle cx="80" cy="40" r="36" style="fill: none; stroke: var(--acc-a); stroke-width: 4"/><circle cx="120" cy="40" r="36" style="fill: none; stroke: var(--text); stroke-width: 4"/><circle cx="160" cy="40" r="36" style="fill: none; stroke: var(--acc-b); stroke-width: 4"/></svg>

The circles above are inline SVG written in `slides.md`. Press → for the rules.

<!-- step -->

- Put an image next to `slides.md` and use a relative path: `![Chart](./images/chart.png)`. The build imports the image and copies it into the output.
- Put a file in `public/` and use a root path such as `/logo.png`. The build turns it into a URL that works under a sub-path.
- HTML in `slides.md` renders as written and is not sanitized.
- The canvas does not draw images or iframes from another origin, CSS `url()` references, or SVG `<use>` and `<pattern>`. The build warns about each.

<!--
A relative image path that names no file stops the build with the line of its slide. A root path that names no file in `public/` stays as written, and the build warns about it.
-->

---
title: Slide keys
---

# Seven keys per slide

Write them in the frontmatter of a slide. An unknown key is an error that suggests the nearest known key.

<!-- step -->

| Key      | Values                    | Effect                                                                         |
| -------- | ------------------------- | ------------------------------------------------------------------------------ |
| `layout` | `cover`, `default`, `end` | `cover` draws the title as a wordmark; `end` draws a neon ring; `default` is a content slide. Default: `cover` on slide 1 |
| `title`  | string                    | The name in the header, the presenter list and the label above the content. Default: the first heading |
| `effect` | `random` or a move id     | The page move into this slide; ignored with a warning on an `end` slide        |
| `recap`  | `true`, `false`           | On an `end` slide, adds a step with a link tile per `default` slide            |

<!-- step -->

| Key      | Values                                            | Effect                                                   |
| -------- | ------------------------------------------------- | -------------------------------------------------------- |
| `accent` | `'#rrggbb'`, `['#rrggbb', '#rrggbb']`, `spectrum` | The slide's two-color gradient, or the full spectrum     |
| `glyph`  | one grapheme                                      | The `monolith` hero: one large character as a neon tube  |
| `slab`   | inline Markdown                                   | The `keynote` hero: text on a tilted slab, glowing rim   |

The next five slides use `accent`, `glyph` and `slab`.

<!--
A slide without a `title` takes the text of its first heading, else `Slide <n>`. This deck does not set `recap` on its end slide, because a tile for each of its `default` slides would not fit one card.
-->

---
title: One accent color
accent: '#00f0e0'
---

## `accent: '#00f0e0'`

- One color replaces the first color of the slide's gradient. The second color of the slide before follows it.
- Without `accent`, the `default` slides take the colors of the preset's nine-color spectrum in order. Each slide's second color is the first color of the next slide, so the gradients close into a loop.

<!--
The accent colors the label above the heading, the rules of lists and quotes, the card edges during flights, and the background.
-->

---
title: Two accent colors
accent: ['#ff2bd6', '#ffc800']
---

## `accent: ['#ff2bd6', '#ffc800']`

- Two colors set both ends of the slide's gradient.
- The slide before keeps its second color: a pair is not followed.
- The background takes the two colors of the slide shown and blends to the next slide's colors over 1.2 seconds.

<!--
Quote each color in the list, as every YAML value that starts with `#`.
-->

---
title: The spectrum
accent: spectrum
---

## `accent: spectrum`

<p><span style="color: #ff2bd6">■</span> <span style="color: #a033ff">■</span> <span style="color: #3d5cff">■</span> <span style="color: #00a8ff">■</span> <span style="color: #00f0e0">■</span> <span style="color: #3dff6e">■</span> <span style="color: #c8ff00">■</span> <span style="color: #ffc800">■</span> <span style="color: #ff5a1f">■</span></p>

- `spectrum` gives a slide the full nine-color spectrum of the preset, shown above.
- The `cover` and `end` slides use the full spectrum without the key.

<!--
The spectrum of the `neon` preset runs from `#ff2bd6` to `#ff5a1f`. The squares above are inline HTML.
-->

---
title: glyph
glyph: '#'
---

## Press L to see the glyph

- `glyph` holds one grapheme. The `monolith` variant draws it as a neon tube at the lower right of the hero card.
- This slide sets `glyph: '#'`. The `keynote` variant shows no glyph: press `L` to switch to `monolith`, and `L` again to switch back.

<!--
The glyph flickers on entry. The later cards of a slide keep the glyph as a quiet backdrop in the monolith variant.
-->

---
title: slab
slab: A slab holds **inline Markdown** on a tilted panel.
---

## The keynote hero is a slab

The slab turns toward the pointer and glows in the slide's gradient. Give a slide both `slab` and `glyph` to have a hero in both variants.

<!--
The slab is drawn by the stage as a quad tilted 26 degrees about X and −3.5 degrees about Z, with a neon rim and a bloom. Move the pointer over the stage to turn it.
-->

---
title: Page moves
---

# Seven page moves

A page move carries the deck from one slide to the next. Press → for how a move is chosen.

<!-- step -->

- `particles` flies the camera. The other six are screen-space transitions: the camera holds, and a WGSL shader mixes the departing and the arriving views.
- A move between neighbors uses the `effect` of the later slide in both directions. A jump uses the `effect` of its destination.
- The next seven slides each set `effect` to the move they explain. Press ← and → to watch a move again.

<!--
A jump is a move between slides that are not neighbors: Home, End, a change of the hash, or a pick from the presenter's slide list.
-->

---
title: particles
effect: particles
---

# particles

The camera flies an arc, and the pixels of the page left fly through the space as particles and come together on this card. One particle cell per 2 CSS px, at most 200,000 particles.

`effect: particles` · 1,800 ms

<!--
The particles are drawn into an effect layer with depth, which the stage composites among the cards by depth.
-->

---
title: neon-burn
effect: neon-burn
---

# neon-burn

The page left burns away from one point. A ragged fire front spreads to the farthest corner; behind it, embers in the colors of this slide glow and cool down.

`effect: neon-burn` · 1,500 ms

<!--
Each frame draws the departing and the arriving views with the live background into two offscreen targets, and a WGSL shader mixes them.
-->

---
title: pixel-disintegrate
effect: pixel-disintegrate
---

# pixel-disintegrate

A wave spreads from one point. The page left coarsens into square pixels that break loose as glowing particles; this page appears as a mosaic of the same pixels and sharpens.

`effect: pixel-disintegrate` · 1,600 ms

<!--
The particles of this move are drawn by its shader in screen space; only `particles` flies the camera.
-->

---
title: glitch-slit
effect: glitch-slit
---

# glitch-slit

The stage tears into horizontal slits that jump sideways, with the red, green and blue channels pulled apart. Each band flips to this page at its own moment.

`effect: glitch-slit` · 1,100 ms

<!--
The glitch steps like a broken signal and peaks in the middle of the move. Neon bars in the colors of both slides flash across the torn bands.
-->

---
title: page-curl
effect: page-curl
---

# page-curl

The page left peels off from a corner and rolls toward the opposite corner, like a sheet being turned. The curl casts a shadow on this page underneath.

`effect: page-curl` · 1,500 ms

<!--
The underside of the sheet is glossy black, with a neon light along the roll in the colors of the slide left.
-->

---
title: liquid-ripple
effect: liquid-ripple
---

# liquid-ripple

A drop falls on the stage. A swell of water runs out in a ring and bends the page left like a lens; behind it, this page shows through ripples that settle.

`effect: liquid-ripple` · 1,400 ms

<!--
The crest of the swell is lit in the colors of both slides, with the color channels split like light through water.
-->

---
title: scanline-wipe
effect: scanline-wipe
---

# scanline-wipe

A glowing scan line crosses the stage, slightly tilted. Behind the beam, this page is printed, split into color channels and laced with CRT lines that fade.

`effect: scanline-wipe` · 1,200 ms

<!--
The line runs from the top, or from the bottom when the move's origin lies in the lower half of the stage.
-->

---
title: Choosing moves
---

# `random`, `seed` and `effects`

Three deck keys decide which move carries a slide in when the slide sets no `effect`.

<!-- step -->

- `effect: random`, the default, picks a move from the deck's `effects` and never repeats the previous page move.
- `seed`, an integer from 0 to 4294967295, makes the picks the same for the same sequence of moves and fixes the background of `background: random`. This deck sets no seed, so each page load picks new moves and a new background.
- `effects` narrows the pool of `random`, for example `effects: [neon-burn, page-curl]`. The default is all seven.

<!--
The picker remembers the last page move, whether `random` chose it or a slide's `effect` set it.
-->

---
title: Fixed moves
---

# Five moves are fixed

They run at fixed places in the deck, whatever the `effect` keys say. Press → for the list.

<!-- step -->

| Move             | When                                      | Duration |
| ---------------- | ----------------------------------------- | -------- |
| `step-descend`   | Between the steps of a slide              | 1,000 ms |
| `card-flip`      | `L`: the card turns to the other variant  | 1,200 ms |
| `grand-tour`     | Every move into an `end` slide            | 4,000 ms |
| `overview-enter` | `O`                                       | 1,400 ms |
| `overview-leave` | `O`, `Escape`, `←` or `→` in the overview | 1,600 ms |

Fixed moves are not in `effects` and never count as the previous move.

<!--
`grand-tour` flies out to the overview pose for 1,400 ms, holds for 1,000 ms and flies back in for 1,600 ms. The last slide of this deck shows it.
-->

---
title: Space
---

# Three ways to place the cards

Try [helix](./?space=helix#/30) or [ring](./?space=ring#/30), press `O` to see the whole deck, then go [back to the defaults](./#/30). Press → for the three arrangements.

<!-- step -->

- `constellation`, the default: a free path that snakes over two rows and folds in depth.
- `helix`: the slides climb a spiral in order.
- `ring`: the `default` slides stand around a ring; the `cover` and `end` slides stand in its middle.
- Each arrangement places the whole stack of a slide's step cards.

<!--
Set `space` in the headmatter or in `deck.config.ts`. The URL parameter `?space=` overrides it for one page load.
-->

---
title: Background
---

# Three animated backgrounds

Try [aurora](./?bg=aurora#/31), [nebula](./?bg=nebula#/31) or [bokeh](./?bg=bokeh#/31), then go [back to the defaults](./#/31). Press → for the three backgrounds.

<!-- step -->

- `aurora`: curtains of light in the slide's two accent colors.
- `nebula`: clouds of gas in the accent colors, with twinkling stars.
- `bokeh`: out-of-focus discs of light that drift upward at three depths.
- `random`, the default, picks one of the three on each page load.
- Each background follows the pointer with parallax.

<!--
This deck sets neither `background` nor `seed`, so a reload can show another background. The background is drawn at half resolution, capped at a relative luminance of 0.02 so that body text keeps its contrast, and paused while the tab is hidden. `?bg=` overrides the `background` key for one page load.
-->

---
title: Variants
slab: The keynote variant draws the **slab**.
glyph: L
---

# Two variants

Press `L` now: the card turns over.

<!-- step -->

- `keynote`, the default, centers the hero text and places the slab below it.
- `monolith` aligns the hero text top-left and places the glyph at the lower right.
- `L` switches the variant with the move `card-flip` and stores the choice in `localStorage` under `prismdeck:variant`. The deck key `variant` sets the default.

<!--
This slide sets both `slab` and `glyph`, so it has a hero in both variants.
-->

---
title: Overview
---

## Press O for the overview

- The overview fits every card of the deck into one view.
- `←` and `→` leave it to the slide before or after the slide you entered from.
- `O` or `Escape` leaves it back to the slide you entered from.
- The overview exists in the canvas mode only.

<!--
In the overview, the move out to the previous or next slide makes that slide the current position: the hash and the presenter follow it.
-->

---
title: deck.config.ts
---

## `deck.config.ts` sets the deck

```ts
import { defineConfig } from 'prismdeck';

export default defineConfig({
  presenter: true,
});
```

`defineConfig` returns its argument and type-checks it. Above is the whole configuration of this deck.

<!--
`prismdeck dev` restarts when `deck.config.ts` or a file it imports changes. An invalid value is an error that names the key, the expected values and the value received.
-->

---
title: Deck keys
---

# Twelve deck keys

Every key has a default, so `deck.config.ts` is optional. Press → for the two halves of the table.

<!-- step -->

| Key          | Values                                | Default          |
| ------------ | ------------------------------------- | ---------------- |
| `preset`     | `neon`                                | `neon`           |
| `title`      | string                                | Title of slide 1 |
| `lang`       | BCP 47 tag                            | `en`             |
| `background` | `random`, `aurora`, `nebula`, `bokeh` | `random`         |
| `effect`     | `random` or a move id                 | `random`         |
| `effects`    | non-empty list of distinct move ids   | all seven        |

<!-- step -->

| Key         | Values                           | Default                   |
| ----------- | -------------------------------- | ------------------------- |
| `seed`      | integer from 0 to 4294967295     | none: random per load     |
| `space`     | `constellation`, `helix`, `ring` | `constellation`           |
| `variant`   | `keynote`, `monolith`            | `keynote`                 |
| `stage`     | `fit`, `fixed`                   | `fit`                     |
| `presenter` | `true`, `false`                  | `false`                   |
| `codeTheme` | Shiki theme name                 | `github-dark`             |

<!--
The preset sets the colors, the fonts and the defaults of the other keys. prismdeck ships one preset, `neon`.
-->

---
title: Precedence
---

# Which value wins

From the strongest: slide frontmatter, the headmatter, `deck.config.ts`, the preset, the built-in defaults.

<!-- step -->

- A deck key in the headmatter sets the deck default. A slide key in the headmatter applies to slide 1 only.
- `title` in the headmatter sets both the deck title and the title of slide 1.
- `effect` is both a deck key and a slide key.
- `preset`, `stage`, `presenter` and `codeTheme` are valid in `deck.config.ts` only, because the CLI needs them before it compiles `slides.md`.

<!--
This deck sets `title` and `lang` in the headmatter, and `presenter` in `deck.config.ts`.
-->

---
title: Presenter screen
---

## The presenter screen

- It shows the current view, the next view, the notes of the current slide, the elapsed time and the slide list.
- The slide list nests each slide's steps, a strip under the current view shows the steps of the current slide, and the label of the next view says whether the next key shows a step of the same slide or the next slide.
- `prismdeck dev` and `prismdeck preview` serve it at `/presenter/`. `prismdeck build` writes it only with `presenter: true`.

[Open the presenter screen of this deck](./presenter/#/37).

<!--
The views in the presenter screen are the slides' static DOM scaled to fit; the presenter uses no WebGPU.
-->

---
title: Audience window
---

# The presenter drives the audience

**Open audience window** in the presenter screen opens the deck in a window of its own. Press → for how the windows work together.

<!-- step -->

- The presenter and every window of the deck follow each other's moves over a `BroadcastChannel`, so a key in either window moves both.
- With a second display, the presenter places the audience window on the other screen through the Window Management API when the browser grants the `window-management` permission; otherwise the window opens at the browser's default place. The audience window asks for full screen on its first click.

<!--
A presenter reopened mid-talk asks the other windows for their position, so it shows the slide that the audience sees.
-->

---
title: Fixed stage
---

# A fixed 1920×1080 stage

Try [the fixed stage](./?stage=fixed#/39), then go [back to the defaults](./#/39). Press → for the stage modes.

<!-- step -->

- `fit`, the default, fills the window.
- `fixed` lays the stage out at 1920×1080 CSS px and scales it to the window with letterboxing.
- Three switches choose `fixed`: `stage: 'fixed'` in `deck.config.ts`, `?stage=fixed` in the URL, and the presenter's **Fixed 1920×1080 stage** checkbox.

<!--
The checkbox adds `?stage=fixed` to the URL of the audience window that the presenter opens.
-->

---
title: URL hash
---

## The URL names the position

- `#/<slide>` is the first step of a slide; `#/<slide>/<step>` is a later step. Both count from 1.
- This slide is `#/40`. A change of the hash moves the deck there.
- An unknown or malformed hash opens the first slide.

<!--
The hash follows each completed change of view. The presenter screen keeps its own position in its own hash, so a reload keeps it, and an edit of that hash in the address bar moves the presenter and the audience.
-->

---
title: Build and host
---

# A static site for any host

`prismdeck build` writes the site to `dist` with relative URLs, so it runs from any path of any static host.

<!-- step -->

- The fonts, the scripts and the styles come from the site itself.
- Without `presenter: true`, the build writes no presenter page, and no file of the site contains a note.
- This site is the build of `site/` in the repository, with `presenter: true`, deployed to GitHub Pages.

<!--
`--base <path>` changes the base path; the default `./` needs no setting for a sub-path such as a project site of GitHub Pages.
-->

---
title: Browser support
---

# Three modes

The runtime chooses a mode when the page loads. See [the static display](./?mode=fallback#/42), then go [back to the defaults](./#/42).

<!-- step -->

| Mode          | When                                                                             |
| ------------- | -------------------------------------------------------------------------------- |
| `canvas`      | HTML in Canvas and WebGPU are present, and no `static` condition applies         |
| `static`      | `?mode=fallback`, `prefers-reduced-motion: reduce`, or a viewport below 1024×640 |
| `unsupported` | HTML in Canvas or WebGPU element upload is missing: a notice and a README link   |

<!-- step -->

The canvas mode switches to `static` for the rest of the page's life when:

- the GPU adapter or device cannot be obtained;
- a lost device is not restored within 5 seconds of visible time;
- the device reports an uncaptured error;
- the viewport shrinks below 1024×640 CSS px.

Chrome 157 and later run HTML in Canvas and WebGPU on Windows, macOS and ChromeOS.

<!--
The static display renders every step card of every slide in one scrolling column with the theme's CSS and no canvas.
-->

---
title: AI agents
---

# A new project briefs coding agents

From three generated files, an agent writes valid decks without reading the source of prismdeck.

<!-- step -->

- `AGENTS.md`: the author guide: the files, the commands, the `slides.md` syntax, the keys, code and images, what the canvas does not draw, and a checklist.
- `CLAUDE.md`: the single line `@AGENTS.md`.
- `.claude/skills/prismdeck/SKILL.md`: an Agent Skill for writing and editing decks.

<!--
The checklist asks for a build without warnings, notes in the last comment of their slide, `***` for rules, and local images only.
-->

---
title: Get prismdeck
---

# Requirements and links

Node.js 24 or later, and a browser with HTML in Canvas and WebGPU, such as Chrome 157 or later.

[github.com/seijikohara/prismdeck](https://github.com/seijikohara/prismdeck) · [npm](https://www.npmjs.com/package/prismdeck)

<!-- step -->

| Package            | Content                                              |
| ------------------ | ---------------------------------------------------- |
| `prismdeck`        | The CLI, the Vite plugin and the browser runtime     |
| `create-prismdeck` | The project generator behind `pnpm create prismdeck` |

Both packages share one version and the MIT license.

<!--
Prereleases are published under an npm dist-tag such as `beta` or `next`, for example `pnpm add prismdeck@beta`.
-->

---
layout: end
---

# Thank you for reading

Press `Home` to return to the first slide, or `O` for the overview.

<!--
The move into this slide is `grand-tour`, as for every `end` slide. An `effect` key on an `end` slide is ignored with a build warning.
-->
