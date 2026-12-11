# prismdeck design

| Item | Value |
| --- | --- |
| Date | 2026-12-04 |
| Status | Draft for the MVP |
| Implementation plan | `docs/plans/2026-12-04-prismdeck-mvp.md` |

## Purpose

prismdeck builds spatial decks from Markdown. A spatial deck places the slide cards in one 3D space and moves between slides with camera flights and GPU effects. An author writes `slides.md` and an optional `deck.config.ts`. The `prismdeck` CLI serves the deck while the author writes it and builds a static site that any static host serves.

The rendering rests on two browser features. HTML in Canvas draws the slide DOM into WebGPU textures, so slides stay real HTML: selectable in the static display, styled with CSS, and laid out by the browser. WebGPU and WGSL shaders composite the animated background, the cards, the hero effects and the page moves.

## Goals

1. `pnpm create prismdeck` creates a project that runs `prismdeck dev` without edits.
2. `prismdeck build` writes a static site that runs from any path of any static host.
3. The default theme has a black ground with neon light, a nine-color spectrum, a two-color accent per slide, two visual variants (keynote and monolith), hero effects, the spatial deck with an overview, and seven page moves.
4. One `slides.md` file holds the whole deck: slides, per-slide settings, steps, speaker notes and highlighted code.
5. The presenter screen at `/presenter/` shows the current and next views, the notes, the elapsed time and the slide list, and drives the audience window over `BroadcastChannel`.
6. The scaffold ships `AGENTS.md`, `CLAUDE.md` and `.claude/skills/prismdeck/SKILL.md`, so a coding agent writes valid decks without reading the framework's source.
7. The packages `prismdeck` and `create-prismdeck` publish to npm with provenance from a GitHub Actions workflow.
8. The repository is self-contained: a newcomer can understand, use, build, test, release and contribute with nothing outside it. The one exception: Renovate extends the public shared preset `github>seijikohara/renovate-config:default.json5` (D21).

## Non-goals

- WebGL2 rendering, GLSL shaders, and any fallback that keeps transitions.
- Browsers without HTML in Canvas and WebGPU. Those browsers get a notice and a link to the README only.
- Four effects planned after the MVP: animated code diffs, decoding text, a laser pointer, and headings assembled from particles.
- API documentation (typedoc), and any documentation site other than the documentation deck in `site/`. The deck in `site/`, built with prismdeck, is the project's GitHub Pages site (D28).
- Themes other than the default theme, and a theme API.
- PDF export, printing layouts, recording, and remote control over a network.
- The canvas mode on small screens. Viewports below 1024×640 CSS px get the static display.
- More than one deck per project.

## Anti-goals

Each state below counts as a failure even when the software runs.

- The slide text at rest (the slide DOM drawn on the card) is blurred or displaced compared with the same slide DOM rendered at the same stage size outside the canvas. The hero slab and glyph are decorative layers outside the slide DOM and outside this rule.
- Mirrored text appears during a flight, a card flip or a page move.
- The view and the URL hash disagree after repeated key presses, history navigation, a hidden tab or a lost GPU device. A black screen stays after any of these.
- `prismdeck build` without `presenter: true` writes the presenter page or any speaker note into the output.
- A supported browser shows a blank page. An unsupported browser shows a broken deck instead of the notice.
- The built site loads fonts, scripts or styles from another origin.
- An edit of `slides.md` during `prismdeck dev` moves the view to another slide although the source text of the current slide is unchanged. When the edit changed or removed the current slide, the view leaves the same index (clamped to the new deck).
- A project fresh from `pnpm create prismdeck` fails `prismdeck build`.
- A published tarball contains `workspace:` or `catalog:` specifiers or local absolute paths.
- The animated background lowers the contrast of body text below 4.5:1.
- Additive light from an effect covers more than 5 % of the screen in white (all channels above 250).

## Constraints

- Supported browsers: the latest browsers that run both HTML in Canvas and WebGPU. Chrome 157 and later meet both on Windows, macOS and ChromeOS.
- Node.js 24 or later (`engines.node: ">=24"`). Development and CI use Node.js 26, the Active LTS line.
- ESM only. No CommonJS output.
- License: MIT.
- Language of the repository: English for the README, documents, code comments, commit messages, issues and pull requests. The project text contains no jokes.
- TypeScript 7.0.2 (`typescript`), which has no programmatic API.
- pnpm 12.26.0 workspaces with `catalog:` versions.
- The repository is public. It contains no local absolute paths, personal user names, personal email addresses, or internal host names.
- Sample content in `examples/basic` and the scaffold template is neutral text written for prismdeck.
- Performance targets on an Apple Silicon laptop with Chrome 158: during page moves, no interval between animation frames above 20 ms at device pixel ratios 1 and 2; at rest, a GPU frame time p95 of 12 ms or less at ratio 1 and 14 ms or less at ratio 2.

## Decisions

Each decision has a status. "Decided" decisions are settled. "Proposed" decisions are the design of this document; the MVP builds them unless a review changes them. Unsettled items are in "Open questions".

| # | Decision | Rationale | Status |
| --- | --- | --- | --- |
| D1 | The MVP contains `pnpm create prismdeck` and the commands `prismdeck dev`, `build` and `preview`. `build` writes a deployable static site | Authors need a project generator, a writing loop and a deployable output, and nothing more, to use the framework | Decided (2026-12-01, revised 2026-12-04) |
| D2 | One `slides.md` file with `---` separators, frontmatter, speaker notes and highlighted code | One file keeps a deck easy to review, diff and generate | Decided (2026-12-01) |
| D3 | `deck.config.ts` with `defineConfig`, presets, `seed` to fix `random` choices, and per-slide overrides | Typed configuration for deck-wide settings; reproducible random choices for rehearsals | Decided (2026-12-01) |
| D4 | Presenter screen `/presenter/` with the current and next views, notes, elapsed time and a slide list, synced over `BroadcastChannel`; a button opens the audience window; the Window Management API puts it full screen on an external display; an option fixes the stage at 1920×1080 | A talk needs notes and a preview of the next view on the speaker's screen | Decided (2026-12-01) |
| D5 | The scaffold ships `AGENTS.md` and a `SKILL.md` for AI agents | Coding agents write decks from documentation in the project | Decided (2026-12-01) |
| D6 | Two packages, `prismdeck` and `create-prismdeck`, published from a `workflow_dispatch` workflow with npm Trusted Publishing and provenance | No long-lived npm token; verifiable builds | Decided (2026-12-01) |
| D7 | The default page moves are seven: `particles` and the screen-space transitions `neon-burn`, `pixel-disintegrate`, `glitch-slit`, `page-curl`, `liquid-ripple` and `scanline-wipe`. A random choice excludes the previous move. The spatial deck, the overview and the neon look are part of the default | Seven distinct moves keep consecutive slides visibly different | Decided (2026-12-04) |
| D8 | The four extra effects (animated code diffs, decoding text, a laser pointer, headings assembled from particles) come after the MVP | Keeps the MVP to the rendering core | Decided (2026-12-04) |
| D9 | The default background is `random`: one of `aurora`, `nebula` and `bokeh`, picked once per page load from the deck seed with a generator of its own. A deck can name one of the three, and `?bg=` overrides the setting (§7.6) | The three backgrounds are equal alternatives, and a random default shows each of them, as `effect: random` does for the page moves. `seed` (D3) fixes the background, and the separate generator keeps the page moves of a fixed seed unchanged | Decided (2026-12-04, revised 2026-12-09) |
| D10 | `<!-- step -->` inside a slide stacks a card per step vertically; → moves the camera down to the next card with the fixed `step-descend` move | Long slides reveal in steps without scrolling inside the canvas | Decided (2026-12-04) |
| D11 | `prismdeck build` leaves out the presenter page and the notes by default; `presenter: true` includes them; `dev` and `preview` always offer them | Speaker notes are private by default when a deck is published | Decided (2026-12-04) |
| D12 | Supported browsers are the latest browsers that run HTML in Canvas and WebGPU. No WebGL2 rendering, no GLSL backgrounds, no fallback with transitions | One rendering path to build and test | Decided (2026-12-02) |
| D13 | An unsupported browser gets a notice that names the supported browsers and a link to the README, and nothing else. A supported browser gets a minimal static display (the slide HTML in a column, no effects) in four cases: a lost GPU device that cannot be restored, a small screen, `prefers-reduced-motion`, and `?mode=fallback` | The deck stays readable where the canvas cannot or should not run | Decided (2026-12-02) |
| D14 | The repository language is English, without jokes | Open-source audience | Decided (2026-12-04) |
| D15 | MIT license; the project is open source | Wide reuse | Decided (2026-12-04) |
| D16 | Every design choice marked "Proposed" in the sections below | Derived from D1 to D15 and the platform research | Proposed (2026-12-04) |
| D17 | The MVP ships one preset, `neon`, and the preset mechanism: a preset sets the colors, the fonts and the background (§4) | D3 names presets; one look is enough for the MVP, and the mechanism keeps further presets additive | Decided (2026-12-04) |
| D18 | `prismdeck preview` builds its own copy with the presenter into `node_modules/.prismdeck/preview` and serves it; `dist/` keeps the notes out (§5.3) | Satisfies D11 for `preview` without writing notes into `dist/` | Decided (2026-12-04) |
| D19 | The fixed 1920×1080 stage is switched by `stage: 'fixed'` in `deck.config.ts`, by `?stage=fixed`, and by a presenter checkbox; the stage is letterboxed to fit (§7.8) | Gives D4's option a place and a behavior | Decided (2026-12-04) |
| D20 | The release job `finalize` pushes the version bump and the `CHANGELOG.md` section to `main` with a GitHub App installation token; the repository variable `DEV_AUTOMATION_CLIENT_ID` holds the App's client ID and the repository secret `DEV_AUTOMATION_PRIVATE_KEY` holds its private key (§13) | Branch protection on `main` stays on; no long-lived personal token | Decided (2026-12-04) |
| D21 | The one dependency of the repository on outside material: `renovate.json5` extends the public shared preset `github>seijikohara/renovate-config:default.json5` (§12) | One update policy across repositories; the preset is public, so contributors can read it | Decided (2026-12-04) |
| D22 | In the overview, ← and → leave the overview and move straight to the previous or next slide, which becomes the current position; `O` or Escape leaves the overview back to the slide it was entered from (§7.5) | The overview serves as a quick way to move one slide while it shows the whole deck | Decided (2026-12-01) |
| D23 | Each arrangement places a slide's whole stack of step cards and spaces slides by their stack heights; the overview fits every card; every card has a thumbnail within the thumbnail budget (§7.5) | Step cards are part of the space, so they must never overlap and must show in flights and the overview | Proposed (2026-12-04) |
| D24 | Each slide carries an `id` (a hash of its source text); after an HMR update, the view stays on the slide with the same `id`, else keeps the same index, clamped (§5.2) | An edit of another slide must not move the view; an edit of the current slide keeps the place | Proposed (2026-12-04) |
| D25 | The "no blur at rest" rule covers the slide DOM drawn on the cards; the check compares the canvas at rest with the slide DOM rendered at the same stage size (§7.4, §11) | The static display has a different layout, and the hero slab and glyph are decorative GPU layers | Proposed (2026-12-04) |
| D26 | Body text uses `--text` or `--text-2`; `--text-3` keeps 4.5:1 against a background pixel at the luminance cap (§7.4, §9) | The background shows behind the slide text, so contrast is measured against its brightest pixel, not against black | Proposed (2026-12-04) |
| D27 | Every move into an `end` slide flies `grand-tour`; an `effect` key on an `end` slide is a build warning and is ignored; the random picker remembers the last page move and never counts a fixed move as the previous move (§3.2, §7.6) | One closing move for every deck; a fixed move between two random picks must not let them repeat | Proposed (2026-12-04) |
| D28 | The GitHub Pages site is the documentation deck in `site/`, built with prismdeck with the presenter page and the notes; `examples/basic` stays the target of the tier 3 tests only | The deck shows each feature by using it, and the project documents itself with the project | Decided (2026-12-08) |

## Design

All choices in this section are Proposed (D16) unless they cite a Decided row.

### 1. Repository layout

```text
packages/prismdeck/         runtime + Vite plugin + CLI (exports ".", "./vite", "./runtime"; bin "prismdeck")
packages/create-prismdeck/  scaffolder; ships template/ and copies it
examples/basic/             sample deck; the target of the E2E smoke tests
site/                       documentation deck, deployed to GitHub Pages with the presenter page
e2e/                        Playwright smoke tests (10 or fewer)
scripts/                    repository scripts (commit message check, publishability check, size check, changelog)
docs/                       design/, plans/, notes/
```

Root files:

| File | Content |
| --- | --- |
| `package.json` | Private; workspace scripts; `packageManager: pnpm@12.26.0`; `engines.node: ">=24"` |
| `pnpm-workspace.yaml` | `packages/*`, `examples/*`, `site`; the `catalog:` versions |
| `tsconfig.base.json` | Shared compiler options (§12) |
| `.oxlintrc.json`, `.oxfmtrc.json` | Lint and format settings |
| `lefthook.yml` | Git hooks |
| `knip.json` | Unused code check |
| `renovate.json5` | Dependency update settings (§12) |
| `.nvmrc` | `26` |
| `.gitignore` | `node_modules`, `dist`, `coverage`, `test-results`, `playwright-report`, `.prismdeck` |
| `README.md` | What prismdeck is, requirements, quick start, configuration, slide syntax, browser support |
| `LICENSE` | MIT |
| `CONTRIBUTING.md` | Setup, commands, test tiers, commit convention, how releases work, the release App and its secrets (§13), the first manual release |
| `SECURITY.md` | Supported versions and private reporting through GitHub security advisories |
| `CODE_OF_CONDUCT.md` | Contributor Covenant 2.1 |
| `CHANGELOG.md` | Keep a Changelog format; the release workflow adds each version's section |
| `AGENTS.md` | Contributor guide for coding agents |
| `CLAUDE.md` | `@AGENTS.md` |
| `.github/ISSUE_TEMPLATE/bug_report.yml`, `feature_request.yml`, `config.yml` | Issue forms; blank issues off; security reports routed to `SECURITY.md` |
| `.github/pull_request_template.md` | Summary, test evidence, checklist |
| `.github/workflows/quality.yml`, `publish.yml` | CI and release |

### 2. Package `prismdeck`

#### 2.1 Source layout

```text
packages/prismdeck/src/
  index.ts            "."        defineConfig, ConfigError and the public types; no DOM, no Node-only imports at module scope
  deck-data.ts                   types shared by the build and the runtime (DeckData, SlideData, NotesData)
  shared.ts                      helpers shared by config/ and markdown/ (isRecord, LINE_FEED)
  config/                        defineConfig, hand-written validation, presets, settings resolution
  markdown/                      split, frontmatter, notes, steps, markdown-it, Shiki, deck compilation (Node)
  vite/               "./vite"   the plugin: virtual modules, HTML entries, HMR, styles and fonts
  cli/                bin        cac commands dev, build, preview; config loading
  runtime/            "./runtime"
    index.ts                     mountDeck, mountPresenter
    deck/                        position, hash, keys, navigator, variant storage, moves, picker, URL parameters
    dom/                         slide DOM, font prefetch
    stage/                       canvas renderer, stage backend, page layer, hero effects, background
      webgpu/                    device, pipelines, uniforms, textures, mips, timer, passes, shaders
      space/                     math, arrangements, flights, flight controller, cards, thumbnails
    effects/
      transitions/               the six screen-space transitions
      matter/                    the particles effect and its layer
    ui/                          header, HUD, key list, full screen
    presenter/                   presenter screen, sync channel, audience window placement
    fallback/                    static display, unsupported notice
    detect.ts                    mode choice
    styles/                      tokens.css, base.css, layouts.css, static.css, presenter.css
    types/                       html-in-canvas.d.ts, webgpu-extras.d.ts (ambient, never imported)
packages/prismdeck/test/
  unit/                          Vitest, node environment (happy-dom per file where the DOM is needed)
  browser/                       Vitest browser mode, Chrome contract tests
  fakes/                         fake GPU device, pipeline cache, encoder and pass
  fixtures/                      small decks for compiler and plugin tests
```

#### 2.2 Exports and build

- `exports`: `"."` → `dist/index.js`, `"./vite"` → `dist/vite/index.js`, `"./runtime"` → `dist/runtime/index.js`, each with a bundled `.d.ts`. `bin.prismdeck` → `dist/cli/index.js`. `files`: `dist`.
- tsdown 0.23.8 bundles the four entries. Declarations come from `rolldown-plugin-dts` 0.30.4 through oxc with `isolatedDeclarations`, because the TypeScript 7.0 `tsc` cannot serve as a declaration generator. tsdown runs `publint` and `attw` (`profile: esm-only`) after the build.
- The runtime imports WGSL files as `?raw` strings. Vite and Vitest handle `?raw`. tsdown gets a repository plugin (`packages/prismdeck/build/raw-plugin.ts`) that loads `*.wgsl?raw` as a default-exported string.
- The runtime CSS files are copied to `dist/runtime/styles/`. The Vite plugin imports them by absolute path; the exports stay the three entries.
- The CLI entry starts with `#!/usr/bin/env node`. Whether tsdown keeps the shebang is unverified; the build test checks the first line of `dist/cli/index.js`.
- The ambient declarations under `src/runtime/types/` are included by `tsconfig.json` and never imported. The public declarations do not mention HTML in Canvas or WebGPU types, so the published `.d.ts` files contain no `declare global`. A build test enforces that.

#### 2.3 Dependencies

Versions as of 2026-12-04, held in the root `catalog:`.

| Kind | Packages |
| --- | --- |
| `dependencies` | `markdown-it` 15.0.3, `yaml` 2.9.1, `shiki` 4.6.0, `@shikijs/markdown-it` 4.6.0, `@shikijs/transformers` 4.6.0, `cac` 7.1.1, `@fontsource/zen-kaku-gothic-new`, `@fontsource/dela-gothic-one`, `@fontsource/m-plus-1-code` |
| `peerDependencies` | `vite` `^8.4.1`. The scaffold installs it, so `vite/client` types and the CLI resolve in the author's project |
| `devDependencies` | `typescript` 7.0.2, `tsdown` 0.23.8 (exact, before 1.0), `vitest` 5.1.2, `happy-dom` 21.0.4, `@vitest/browser-playwright` 5.1.2, `@playwright/test` 1.65.2, `@types/markdown-it`, `@types/node` `^24` |

The `@fontsource` versions are the latest at implementation time, pinned exactly.

### 3. Authoring format

#### 3.1 `slides.md` syntax

The syntax follows Slidev's conventions (<https://sli.dev/guide/syntax>; parser <https://raw.githubusercontent.com/slidevjs/slidev/main/packages/parser/src/core.ts>), so authors who know Slidev read it at once.

- The frontmatter at the top of the file (the headmatter) holds the deck keys and the keys of the first slide. Blank lines and a byte order mark may precede its opening `---`.
- A line `---` separates slides. When the line right after a separator matches `/^[A-Za-z][\w-]*\s*:/`, the lines up to the next `---` are that slide's YAML frontmatter.
- A `---` inside a fenced code block (three or more backticks or tildes) or inside an HTML comment does not separate slides.
- An HTML comment that runs past its line opens only where `<!--` starts a line, after up to three spaces, as a CommonMark HTML block does. A `<!--` inside an inline code span opens no comment. A `<!--` that opens in the middle of a line, outside code, and does not close on that line holds no notes; the compiler warns about it with that line (`MarkdownScanner.strayCommentOpens`, `RawSlide.strayCommentLines`).
- The last HTML comment of a slide, when only whitespace follows it, holds the speaker notes. Notes are Markdown.
- `<!-- step -->` on a line of its own splits a slide into steps (D10). It is reserved: it never becomes a note.
- A horizontal rule uses `***`, because `---` separates slides.
- Not adopted: settings in HTML comments (Marp directives, <https://raw.githubusercontent.com/marp-team/marpit/main/docs/directives.md>), because they collide with notes in comments; and reveal.js `Note:` (<https://revealjs.com/markdown/>), because it collides with body text that starts with "Note:".
- `yaml` 2.9.1 parses frontmatter. A YAML error reports the file, the line, and the parser's message.

Example:

```markdown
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

#### 3.2 Slide keys

| Key | Type | Default | Meaning |
| --- | --- | --- | --- |
| `layout` | `cover` \| `default` \| `end` | `cover` on slide 1, `default` elsewhere | `cover` draws the wordmark title. `end` draws the neon ring. `default` draws a content slide |
| `title` | string | Text of the first heading of the slide, else `Slide <n>` | Name in the header indicator, the presenter list, and the kicker above the content |
| `effect` | `random` \| move id | The deck's `effect` | The page move into this slide (§7.6). On an `end` slide the key is a build warning and is ignored, because every move into an `end` slide flies `grand-tour` (D27) |
| `accent` | `#rrggbb` \| `[#rrggbb, #rrggbb]` \| `spectrum` | Assigned (§3.4) | The slide's two-color gradient, or the full spectrum |
| `glyph` | one grapheme | none | The monolith hero: one large character drawn as a neon tube |
| `slab` | inline Markdown string | none | The keynote hero: text on a tilted slab with a glowing rim |
| `recap` | boolean | `false` | On an `end` slide, adds a step with a tile per `default` slide that links to it |

An unknown key is an error that suggests the nearest known key (edit distance 2 or less).

#### 3.3 Deck keys and precedence

| Key | Type | Default | Where |
| --- | --- | --- | --- |
| `preset` | `neon` | `neon` | config |
| `title` | string | Title of slide 1 | config, headmatter |
| `lang` | BCP 47 tag | `en` | config, headmatter |
| `background` | `random` \| `aurora` \| `nebula` \| `bokeh` | `random` (D9) | config, headmatter |
| `effect` | `random` \| move id | `random` | config, headmatter |
| `effects` | non-empty array of distinct move ids | all seven (D7) | config, headmatter |
| `seed` | integer 0 to 2^32−1 | none (random per page load) | config, headmatter |
| `space` | `constellation` \| `helix` \| `ring` | `constellation` | config, headmatter |
| `variant` | `keynote` \| `monolith` | `keynote` | config, headmatter |
| `stage` | `fit` \| `fixed` | `fit` | config |
| `presenter` | boolean | `false` (affects `build` only, D11) | config |
| `codeTheme` | Shiki theme name | `github-dark` | config |

- Precedence: slide frontmatter > headmatter > `deck.config.ts` > preset > built-in defaults (D3).
- Scope: a deck key in the headmatter sets the deck default. A slide key in the headmatter applies to slide 1 only. `title` in the headmatter sets both the deck title and the title of slide 1. `effect` is both a deck key and a slide key.
- `preset`, `stage`, `presenter` and `codeTheme` are valid in `deck.config.ts` only, because the CLI needs them before it compiles `slides.md`.

#### 3.4 Accent assignment

- The spectrum comes from the preset (§4). `SPECTRUM`, the spectrum of the `neon` preset, = `#ff2bd6` `#a033ff` `#3d5cff` `#00a8ff` `#00f0e0` `#3dff6e` `#c8ff00` `#ffc800` `#ff5a1f`.
- `cover` and `end` slides use the full spectrum (`spectrum: true`; pair `a = SPECTRUM[0]`, `b = SPECTRUM[8]`).
- The `default` slides, numbered k = 0, 1, … in order, get `a = SPECTRUM[k mod 9]`. Each `default` slide's `b` is the `a` of the next `default` slide; the last one's `b` is the `a` of the first, so the gradients close into a loop.
- `accent: '#rrggbb'` replaces `a`; the previous `default` slide's `b` follows it. `accent: [a, b]` sets both and is not followed. `accent: spectrum` sets the full spectrum.

#### 3.5 Slide DOM and the hero mapping

```html
<section class="page" lang="{lang}" data-slide="{n}" data-kind="{cover|feature|closing}" data-layout="{keynote|monolith}"
         style="--acc-a: …; --acc-b: …; [--spectrum: linear-gradient(90deg, …)]">
  <div class="step step-hero" data-step="1">hero card: kicker, content of step 1, hero element</div>
  <div class="step step-body" data-step="2">body card: heading column, content of step 2</div>
</section>
```

- `data-kind` maps `cover` → `cover`, `default` → `feature`, `end` → `closing`. `data-layout` carries the variant; the `L` key toggles it.
- Step 1 of a `default` slide is the hero card: `.hero-text` holds `<p class="page-name">{title}</p>` and the step's HTML. The keynote variant adds `.slab-stage` built from `slab`. The monolith variant adds `.decor > .glyph` built from `glyph`. A slide without the key of the current variant has no hero element.
- Steps 2 and later are body cards: `.body-grid` with `.body-heading` (the title and the first heading of step 1) and `.body-content` (the step's HTML). The monolith variant adds `.glyph-echo`.
- A `cover` slide's step 1 is `.cover-title` with `<p class="wordmark">{title}</p>` and the step's HTML.
- An `end` slide's step 1 has `.decor > .ring`. `recap: true` appends a body card with `ul.recap` and one `a.recap-tile` per `default` slide.
- The canvas draws the slab and the glyph through the hero effects (§7.4), because HTML in Canvas does not draw SVG `<use>` or CSS `url()` references. The glyph element is drawable text that the canvas turns into a neon tube; the static display styles it with CSS.

#### 3.6 Code, HTML and images

- Shiki 4.6.0 highlights code at build time through `@shikijs/markdown-it` and `@shikijs/transformers`. The runtime ships no highlighter. The fence meta `{1,3-4}` highlights lines (`transformerMetaHighlight`). `// [!code ++]`, `// [!code highlight]` and `// [!code focus]` work through `transformerNotationDiff`, `transformerNotationHighlight` and `transformerNotationFocus`. That the transformers run in the build-time path is unverified (<https://shiki.style/packages/transformers>); the compiler tests check it.
- The compiler collects the fence languages of the deck first, then creates one highlighter with those languages and `codeTheme`. An unknown language renders as plain text with a warning.
- Authors are trusted. markdown-it runs with `html: true`. The HTML is not sanitized.
- An `<img>` with a relative `src` becomes a Vite asset import, so the image is served from the same origin. The same holds for each candidate URL of a `srcset` on an `<img>` or a `<source>`, which keeps its width or density descriptor, and for the images of the speaker notes, which the notes module imports. The compiler decodes the percent-encoding that markdown-it applies to link destinations (`decodeURI`; a path with an invalid escape stays as written), so file names with spaces or non-ASCII characters import the file they name. A relative `src` that names no file is a compile error with `slides.md:<line>` and the path.
- An `<img>` with a root-relative `src` or `srcset` candidate, such as `/logo.png`, that names a file in Vite's `publicDir` (`public/` by default) also becomes a Vite asset import. Vite turns the import of a public file into a URL relative to the importing chunk (`new URL('../logo.png', import.meta.url)` for `base: './'`), so the image resolves from `index.html` and `presenter/index.html` under any host path. A root-relative `src` or `srcset` candidate that names no file in `publicDir` stays as written and produces a compile warning with `slides.md:<line>`.
- The compiler warns about content that HTML in Canvas does not draw: an `<img>` or `<iframe>` with an absolute URL, a CSS `url()` in an inline style, and SVG `<use>` or `<pattern>`. Warnings print in the CLI and do not fail the build.

### 4. Configuration

- `deck.config.ts` default-exports `defineConfig({...})`. `defineConfig` returns its argument and gives the author type checking. The MVP supports the object form only; a function or any other non-object export is a configuration error.
- The CLI reads the file with Vite's `loadConfigFromFile(env, 'deck.config.ts', root, logLevel, customLogger, 'bundle')` (<https://github.com/vitejs/vite/blob/main/packages/vite/src/node/config.ts>). The `bundle` loader handles extension-less imports and `paths`, which Node's type stripping does not (<https://nodejs.org/api/typescript.html>). The returned `dependencies` drive the restart on change. The returned value is typed as Vite's `UserConfig`; the loader passes it to `validateConfig` as `unknown`.
- Validation is hand-written and has no dependencies. It collects every issue, then throws one `ConfigError`. Each issue names its source (`deck.config.ts`, `slides.md headmatter`, or `slides.md slide <n> (line <l>)`), the key path, the expected values, and the received value.
- A preset is a named level of defaults below `deck.config.ts` (D3, D17). It sets the colors (the spectrum of §3.4 and the color tokens of §9), the fonts (the three faces of §9 and their `@fontsource` stylesheets), the background, and the other deck defaults of §3.3. The Vite plugin serves the selected preset's colors and font families as `:root` custom properties (§5.2).
- The MVP ships one preset, `neon`, which holds the values of §3.3, §3.4 and §9 (D17).

### 5. Build pipeline

#### 5.1 Compilation

`compileDeck({ source, file, config, imageDirectories })` runs in Node. The plugin passes `imageDirectories`, the directory of `slides.md` and Vite's `publicDir`, for the image checks of §3.6; without it, the compiler checks no image file and leaves root-relative image paths as written. The steps:

1. `splitSlides` splits the source into the headmatter and the raw slides with their line numbers and their source text (frontmatter, body and notes as written, after the line-ending normalization). Each slide's `id` is the first 16 hexadecimal digits of the SHA-256 hash of its source text (D24).
2. `extractNotes` removes each slide's trailing notes comment. `splitSteps` splits the rest at `<!-- step -->`.
3. Validation checks the headmatter and each slide's frontmatter. `resolveDeck` applies the precedence and the accent assignment.
4. markdown-it with Shiki renders each step, the `slab` string (inline) and each note. The image URLs of the steps, the slab and the notes become asset placeholders (§3.6).
5. The result is `DeckData` (no notes), `NotesData` (notes by slide), the asset references of the deck and of the notes, and warnings.

#### 5.2 Vite plugin

The plugin `prismdeck()` from `prismdeck/vite` follows the Vite plugin API (<https://vite.dev/guide/api-plugin>).

| Virtual id | Content |
| --- | --- |
| `virtual:prismdeck/deck` | `export default` the `DeckData`, with asset imports in place of image placeholders |
| `virtual:prismdeck/notes` | `export default` the `NotesData`, with asset imports in place of image placeholders; imported by the presenter entry only |
| `virtual:prismdeck/theme.css` | The selected preset's colors and font families as `:root` custom properties (§4) |
| `virtual:prismdeck/audience` | Imports the styles, the theme, the preset's fonts and the deck; calls `mountDeck` |
| `virtual:prismdeck/presenter` | Imports the styles, the theme, the deck and the notes; calls `mountPresenter` |

- `resolveId` returns the ids with a `\0` prefix; `load` returns the modules.
- Two HTML entries: `index.html` (audience) and `presenter/index.html`. In `dev`, a middleware answers `/` and `/presenter/` below the public base through `server.transformIndexHtml`, and redirects `/presenter` to `/presenter/` with 302 and the same query, because the presenter page finds the audience page and the deck's base path relative to its own directory. In `build`, the plugin sets `build.rollupOptions.input` to the HTML entries, and its `load` hook returns their HTML; the presenter entry is present only when the presenter is enabled. The HTML references `/@prismdeck/audience` and `/@prismdeck/presenter`, which `resolveId` maps to the virtual entries. Each page declares an empty icon (`<link rel="icon" href="data:,">`), so the browser requests no `/favicon.ico`, which a static host answers with 404. When `publicDir` holds `favicon.ico`, the pages link `/favicon.ico` instead, and Vite rewrites the link relative to each page.
- HMR uses `handleHotUpdate`; the move to `hotUpdate` is not yet recommended (<https://vite.dev/changes/hotupdate-hook>). A change of `slides.md` invalidates the deck and notes modules. The audience entry accepts the new deck through `import.meta.hot.accept` and re-renders on the same slide by identity (D24): the runtime looks for the current slide's `id` in the new deck. When found, the view stays on that slide (the occurrence nearest the old index when several slides share the `id`), with the step clamped to the slide's step count. When not found (the edit changed or removed the current slide), the view keeps the same index, clamped to the new deck. A move that runs when the new deck arrives completes without reporting its view, whose index belongs to the old deck; the view of the new deck follows it. A change of `effects` or `background` applies without a reload: the next random page move picks from the new pool, and the backend draws the new background once its pipeline is built, unless `?bg=` names one. A hot update keeps the seed of the page load, so a change of `seed` applies after a reload. The presenter entry mounts the presenter again with the new deck and notes, at the latest position that the presenter it replaces was asked for, clamped to the new deck only (`clampPosition`): the audience can get the new deck first and post a slide past the last slide of the old deck. A compile error shows Vite's error overlay and keeps the newest deck that compiled, also when an earlier change finishes compiling after a later change failed.
- The plugin imports the runtime CSS and the preset's `@fontsource` CSS by absolute paths resolved from the `prismdeck` package (`createRequire(import.meta.url)`), because the author's project does not depend on `@fontsource` directly.
- `base` defaults to `./`, so the site runs from any path.

#### 5.3 Presenter and notes in the output

- `prismdeck build` writes `presenter/index.html` and any note only when `presenter: true` (D11). Without it, no output file contains a note.
- `prismdeck dev` always serves the presenter.
- `prismdeck preview` builds a copy with the presenter into `node_modules/.prismdeck/preview` and serves it, so the presenter is available in preview (D11) while `dist/` keeps the configured content and leaves the notes out (D18).

### 6. CLI

cac 7.1.1.

| Command | Options | Behavior |
| --- | --- | --- |
| `prismdeck dev [entry]` | `--port <n>` (default 3030), `--host [host]`, `--open` | Starts the Vite dev server; restarts on a change of `deck.config.ts` or its dependencies |
| `prismdeck build [entry]` | `--out-dir <dir>` (default `dist`), `--base <path>` (default `./`) | Builds the static site |
| `prismdeck preview [entry]` | `--port <n>` (default 4173), `--host [host]`, `--open` | Builds with the presenter (§5.3) and serves the result |

- `entry` defaults to `slides.md` in the current directory.
- In `dev`, the changes reported in one task share one restart; a change reported in a later task arrives while the restart runs. A change that arrives while a restart runs may land after the restart read `deck.config.ts`, so the server restarts once more when the running restart ends. A restart records the modification times of `deck.config.ts` and its dependencies when it loads them, and compares them with the files once the new server has started, because no watcher reports a change that lands while the old server closes or the new one starts; when one changed, the server restarts once more.
- `build` empties the output directory before it writes, also when it lies outside the deck's folder (Vite's `emptyOutDir: true`), and refuses an output directory that is or contains the deck's folder.
- A missing entry, an invalid configuration, or a compile error prints the message without a stack trace and exits with code 1.
- `--version` and `--help` come from cac.

### 7. Runtime

#### 7.1 Modes

`detect.ts` chooses the mode synchronously (D12, D13).

| Mode | Condition |
| --- | --- |
| `unsupported` | HTML in Canvas is missing (`canvas.content` does not read back `'drawable'` after `setAttribute('content', 'drawable')`), or WebGPU element upload is missing (not a secure context, no `navigator.gpu`, or no `GPUQueue.prototype.drawElementImageToTexture`) |
| `static` | Supported, and one of: `?mode=fallback`, `prefers-reduced-motion: reduce`, a viewport below 1024×640 CSS px |
| `canvas` | Otherwise |

- The canvas mode switches to `static` for the rest of the page's life when the adapter or device cannot be obtained at mount, when a lost device is not restored within `CONTEXT_RESTORE_TIMEOUT_MS` (5000 ms of visible time), when the device reports an uncaptured error, or when the viewport shrinks below 1024×640. The switch leaves the overview, which the `static` mode lacks, so `←` and `→` step as outside the overview.
- The `unsupported` mode shows only a notice and a link below it. The notice reads: "This presentation needs a browser that supports HTML in Canvas and WebGPU, such as Chrome 157 or later." The link reads "Read the prismdeck README for the supported browsers and the documentation" and opens `https://github.com/seijikohara/prismdeck#readme` in the same tab. `detect.ts` exports the notice, the link text and the URL as constants.
- The `static` mode renders every step card of every slide in one scrolling column with the theme's CSS and no canvas. The hash scrolls to its slide and step; at load, the page jumps to that card without the smooth scrolling of the page. The navigation keys and the presenter sync scroll to the target card. When the page scrolls by other means, such as the reader's wheel, the view follows the step card that crosses the middle of the viewport of the deck's own document, also when the deck runs in an iframe: the header indicator, the HUD and the hash follow it, the hash rewritten in place, so a scroll adds no history entry and moves nothing back. The cards that a scroll to a target card passes on its way do not count. The other windows of the deck keep their position.

#### 7.2 Deck state, hash and keys

- A position is `{ slide, step }`, both zero-based. Each slide has one or more steps.
- Hash: `#/<slide>` for step 1 and `#/<slide>/<step>` for later steps, both one-based. An unknown or malformed hash maps to the first slide; a step beyond the slide's count maps to step 1.

| Key | Command |
| --- | --- |
| `→` `Space` `PageDown` `Enter` | Next step or slide |
| `←` `PageUp` `Shift+Space` | Previous step or slide; a previous slide opens at its last step |
| `Home` `End` | First slide, last slide |
| `L` | Toggle the variant; stored in `localStorage` under `prismdeck:variant` |
| `T` | Toggle the HUD (elapsed time) |
| `F` | Full screen |
| `O` | Toggle the overview (canvas mode only); leaving returns to the slide the overview was entered from |
| `Escape` | Leave the overview back to the slide it was entered from (canvas mode only) |
| `?` | Key list |

- Keys held with Meta, Ctrl or Alt go to the browser. `Enter` and `Space` on a focused button, link or form control go to that control. While focus is in an element that takes typed text (an `input` of a type with text, a `textarea`, a `select`, or content whose nearest `contenteditable` is not `false`), every key goes to that element.
- During a move, only the latest request waits, and it runs when the move ends. The URL hash follows each completed change of view.
- `localStorage` access is wrapped: a missing or throwing storage falls back to the deck's `variant`.

#### 7.3 Chrome UI

The header is plain DOM above the canvas, so moves never redraw it: the deck title as the wordmark, the slide indicator with one accent-colored item per slide, and the variant switch. The HUD (`T`) shows the elapsed time only; the clock starts at the first move away from slide 1 or when the HUD first shows. The key list (`?`) is a modal dialog that traps focus, closes on Escape, on its button and on an outside click, and returns focus. `F` toggles full screen and does nothing where the Fullscreen API is missing.

#### 7.4 Canvas mode frame

Each frame composes, in order:

1. The background: one WGSL fragment shader per variant (`aurora`: three flowing curtains of light whose curves follow domain-warped noise; `nebula`: fbm nebula with twinkling points; `bokeh`: drifting blurred lights with pointer parallax), drawn at half resolution (`BACKGROUND_RESOLUTION_SCALE` 0.5), colored by the slide's two accents, capped at a relative luminance of `BACKGROUND_MAX_LUMINANCE` 0.02, blended between slides over `BACKGROUND_ACCENT_MIX_MS` 1200 ms, and paused while the tab is hidden.
2. The hero effect of a hero card: the keynote slab (a quad tilted 26° about X and −3.5° about Z, turning up to 6° and 9° toward the pointer, with a neon rim in the slide gradient and a bloom), or the monolith glyph (a distance field built from the glyph snapshot once per upload, drawn as a neon tube in the slide gradient that flickers on entry).
3. The page layer: the snapshot of the current step, uploaded with `GPUQueue.drawElementImageToTexture`.
4. During flights and the overview: every card in one 3D space (every step card of every slide, §7.5), drawn back to front; the two live cards from live textures, the others from thumbnails. Card edges glow with the slide gradient in proportion to the flight's energy, which is 0 at both ends. A card seen from behind shows a dark glass back, never its page mirrored.
5. During a `particles` move: the effect layer (`rgba16float` color with depth) composited among the cards by depth, with a tone cap whose weight is 0 at both ends of the move.

Texture uploads happen on `paint` events only. Frames animate uniforms alone. At rest, only steps 1 to 3 draw, so text at rest is drawn at full density with no 3D resampling.

The slide text sits on the background, not on an opaque card. The luminance cap keeps body text, which uses `--text` or `--text-2`, at 5.8:1 or more against the brightest background pixel, and `--text-3` at about 4.6:1 (§9, D26).

The slide text at rest is the slide DOM drawn on the card. It matches the same slide DOM rendered at the same stage size outside the canvas, with no blur and no displacement. The hero slab and glyph (item 2 above) are decorative layers outside the slide DOM and are not part of that comparison. A tier 3 test checks it (§11, D25).

#### 7.5 Space

- Arrangements `constellation` (default: a free path that snakes over two rows and folds in depth), `helix` (slides climb a spiral in order) and `ring` (`default` slides stand around a ring; `cover` and `end` slides stand in the middle) place each slide's whole stack of step cards (D23). The card of step 1 stands at the slide's position; a step card k ≥ 2 sits `STEP_GAP` (0.25 stage heights) below card k−1 in the frame of the slide's first card. A stack of s cards is s + (s − 1) × `STEP_GAP` stage heights tall, and each arrangement spaces slides by the heights of their stacks.
- `cover` slides take the start position, `end` slides the end position, `default` slides the path between. Any slide count from 1 up is valid. No card overlaps another at rest for 1 to 60 slides with 1 to 4 steps each, on stages from 1:2 to 2.9:1.
- The overview pose fits every card of every stack into the view. Every card shows at 13 % or more of its rest size in the overview on a 16:9 stage for decks up to 11 slides of one step each; larger decks and taller stacks shrink further.
- The camera uses the CSS `perspective()` projection at `DECK_PERSPECTIVE` 1.5 stage heights. Cards carry a bleed of `CARD_BLEED` 0.12 stage heights whose alpha fades to 0. A card corner with perspective w below `CAMERA_NEAR_W` 0.1 hides the card.
- Card targets during flights use at most `TRANSITION_MAX_PIXEL_RATIO` 1.5 texels per CSS px; canvases use at most `MAX_DEVICE_PIXEL_RATIO` 2.
- Every card, step cards included, has a thumbnail. Thumbnails fit the stage into `THUMBNAIL_SIZE` 960×540 with the bleed and a mip chain, about 4 MB per card. When the cards would need more than `THUMBNAIL_BUDGET_BYTES` (96 MB), the size scales by `sqrt(budget / needed)` with a floor of `THUMBNAIL_MIN_SIZE` 240×135 (about 0.25 MB per card). 240 cards (60 slides of 4 steps) stay within the budget at about 315×177.
- During a move and in the overview, pointer input does not reach the slide: presses, clicks, and the moves, hovers, enters and leaves that would change the cursor and the hover state of a slide that is not on the screen. The background still follows the pointer.
- In the overview, `←` and `→` leave the overview and move straight to the previous or the next slide of the slide the overview was entered from, with `overview-leave` (D22). The previous slide opens at its last step and the next slide at its first step, as outside the overview. The new slide becomes the current position: the hash and the presenter sync update as for any move. At the first or last slide, the key does nothing. `O` or Escape leaves the overview back to the slide it was entered from. A click on a card in the overview does nothing in the MVP.

#### 7.6 Moves

| Move | Kind | Duration |
| --- | --- | --- |
| `particles` | Page move. The camera flies the `swoop` arc; the departing page's pixels become particles that fly through the space and assemble on the destination card. One cell per 2 CSS px; at most 200,000 particles. On a page with more visible cells, a cell that no particle carries fades out on the departing card and in on the destination card | 1,800 ms |
| `neon-burn` | Page move in screen space. The camera holds; each frame draws the departing and the destination views with the live background into two offscreen targets, and a WGSL shader mixes them | 1,500 ms |
| `pixel-disintegrate` | As `neon-burn` | 1,600 ms |
| `glitch-slit` | As `neon-burn` | 1,100 ms |
| `page-curl` | As `neon-burn` | 1,500 ms |
| `liquid-ripple` | As `neon-burn` | 1,400 ms |
| `scanline-wipe` | As `neon-burn` | 1,200 ms |
| `step-descend` | Fixed. Between step cards of one slide | 1,000 ms |
| `card-flip` | Fixed. `L`: the card turns over about its vertical axis and shows the other variant on its back | 1,200 ms |
| `grand-tour` | Fixed. Every move into an `end` slide, from → and from End alike: out to the overview pose, hold, in (D27) | 1,400 + 1,000 + 1,600 ms |
| `overview-enter`, `overview-leave` | Fixed. `O` enters; `O`, Escape, ← and → leave (§7.5) | 1,400 ms, 1,600 ms |

- The page move of `→` or `←` between adjacent slides A and B uses B's `effect` in both directions. A jump (Home, End, a hash change, a pick from the presenter's slide list or step strip) uses the destination's `effect`, between adjacent slides too, and so does any other move between slides that are not adjacent. A jump that waits for a running move stays a jump when a later key replaces it and the new destination is on another slide than the one the running move reaches, so → pressed after Home during a move also uses its destination's `effect`. Slidev uses the same rule for its transitions. A move into an `end` slide is the exception: it always flies `grand-tour`. The compiler ignores an `effect` key on an `end` slide with a warning, so a move back out of an `end` slide uses the deck's `effect`.
- `random` picks from the deck's `effects` and excludes the previous page move (D7). The picker remembers the last page move that ran, whether the picker chose it or a slide's `effect` or `?transition=` set it. Fixed moves (`step-descend`, `card-flip`, `grand-tour`, `overview-enter`, `overview-leave`) are not pooled moves and never count as the previous move (D27). The picker is `mulberry32(seed)`; without `seed`, the seed comes from `crypto.getRandomValues` per page load. A fixed `seed` gives the same picks for the same sequence of moves (D3).
- `background: random` picks one of `aurora`, `nebula` and `bokeh` once per page load from `mulberry32(seed ^ BACKGROUND_SEED_SALT)`, a generator apart from the picker's, from the same seed: `?seed=`, else `seed`, else the value from `crypto.getRandomValues`. A fixed `seed` gives the same background, and the page moves of a seed are the same whatever `background` holds (D9). `?bg=<id>` overrides the setting. The renderer decides the background before it makes the backend, and again on a deck update in development with the seed of the page load, so `random` keeps its pick; the backend keeps the latest background when it restores a lost device.
- Both ends of every move match the still frames: the first and last frames of a move equal the rest frames of its two views within one 8-bit level per channel in text areas.
- Development parameters for screenshots and tests: `?transition=<move id>` forces a page move, `?freeze=<0..1>` holds every move at that progress, `?seed=<n>`, `?space=<id>`, `?bg=<id>`, `?mode=fallback`, `?stage=fixed`.

#### 7.7 HTML in Canvas notes

prismdeck's platform notes, measured on Chrome 158 on an Apple Silicon Mac. The browser contract tests (§11) confirm each note that a test can observe.

- The stage is `<canvas content="drawable">`. Each element passed to the API carries the `drawable` attribute; it need not be a direct child of the canvas. A `drawable` element inside another is left out of the outer snapshot.
- An element's texture is `ceil(getElementImageDefaultSize())` texels per side; sampling stops at size / ceil. `getElementImageDefaultSize` returns canvas grid px and can be fractional.
- An element without a snapshot (before its first `paint`, or painted with `visibility: hidden` or `display: none`) throws `InvalidStateError` "No cached paint record for element." The upload rule treats that error on a `drawable` element as "no snapshot yet" and rethrows any other error. An element without `drawable` throws `TypeError` from `drawElementImageToTexture`.
- A `paint` event fires after the canvas content of its rendering update is final. Work submitted inside `paint` shows in the same composited frame as the DOM changes made by the handler.
- Hit testing needs `canvas.updateElementGeometry()`. Chrome 158 keeps a stale per-point hit-test result until the DOM changes, so the stage bumps the canvas attribute `data-geometry-version` right after each geometry update. The attribute change does not fire `paint`. `canvasTransform` maps element CSS px to canvas CSS px, not grid px.
- `drawElementImageToTexture(..., { premultipliedAlpha: true })` writes `round(c × a / 255)` exactly.
- `device.destroy()` inside a `paint` handler does not crash; `dispose()` still calls it in a separate task (`setTimeout(…, 0)`).
- Fonts: `document.fonts.check()` returns `false` until `document.fonts.load()` runs. Each arriving subset of a split font (`unicode-range`) fires `paint` on every drawable. The stage waits for `document.fonts.ready`, then calls `requestPaint()` until a `paint` arrives with empty `changedElements`. After the first slide shows, the runtime loads the subsets for every character of the deck, and again after a deck update, also one that arrives while the previous load runs; the thumbnails are captured once the latest load ends and the cards' pipelines, which build after the first slide shows, are built.
- Not drawn: cross-origin iframes and images, CSS `url()` references, SVG `<use>` and `<pattern>`. Slide images are served from the same origin.
- Chrome 155 renamed the API: `layoutsubtree` became `content="drawable"`, and `copyElementImageToTexture` became `drawElementImageToTexture` (<https://developer.chrome.com/blog/html-in-canvas-ot-changes>). Chrome 157 ships the API without a flag (<https://developer.chrome.com/blog/html-in-canvas>; explainer <https://github.com/WICG/html-in-canvas>). No official TypeScript declarations exist; `html-in-canvas.d.ts` declares the members from the explainer's WebIDL that the contract tests observe.

#### 7.8 Fixed stage

`stage: 'fixed'` in `deck.config.ts`, `?stage=fixed`, or the presenter checkbox (§8) lays the stage out at 1920×1080 CSS px and scales the canvas element to fit the viewport with letterboxing (D19). The backing store stays 1920×1080 × min(devicePixelRatio, 2).

### 8. Presenter

- `/presenter/` shows the current view, the next view, the notes of the current slide, the elapsed time, and the slide list. The current and next views are the slides' static DOM scaled with CSS `transform`; the presenter uses no WebGPU. The presenter keeps its position in its own URL hash (written with `replaceState`), so a reload keeps it; a `hashchange` to another position, such as an edit in the address bar, moves the presenter and posts the position as a key does, and a hash that names no slide of the deck shows the first slide.
- Steps: the slide list nests the steps of each slide of two or more steps under it, named by the text of the step's first `h1`–`h4`, else of its first element (`Recap` for a recap step), cut to the list's width; the row of the current step scrolls to the middle of the list, and only the list scrolls. A strip under the current view shows every step of the current slide as a small view and is rebuilt when the slide or the variant changes. A pick from the list or the strip moves to its slide or step and posts the position. The current view's label is `Current · Step <n> / <steps>`; the next view's label is `Next · Step <n> / <steps>` for a step of the same slide, `Next slide · <n> <title>` for the next slide, and `Next · End of the deck` after the last step, and a next view of another slide is framed in that slide's accent.
- Sync: a `BroadcastChannel` named `prismdeck:<title>:<base path>`. Messages: `{ type: 'position', from, position, jump }`, `{ type: 'variant', from, variant }`, `{ type: 'hello', from }`. Each window has a random `from` id and ignores its own messages and malformed messages. `jump` is `true` for a position reached by Home, End, a hash change or a pick from the presenter's slide list or step strip, and the other windows follow it with the destination slide's `effect` (§7.6); a `position` message without `jump`, as a window of an earlier version posts, is no jump. The window that receives a key applies it and posts the new position; the others follow with their usual moves. A window that opens posts `hello`; every other window that shows the deck, presenter or audience, answers with its position and variant, and the window that posted `hello` follows the answers as it follows any position or variant message. So a presenter reopened mid-talk shows the slide the audience shows, instead of sending the audience back with its first key.
- The "Open audience window" button opens `index.html` in a window named `prismdeck-audience`. When `screen.isExtended` is true, the presenter calls `getScreenDetails()` (permission `window-management`; <https://w3c.github.io/window-management/>), picks the first screen other than the current one, and passes its `availLeft`, `availTop`, `availWidth` and `availHeight` to `window.open`. Without the permission or with one screen, the window opens at the default place with the features `popup,width=<availWidth>,height=<availHeight>` of the presenter's screen, which need no permission: the audience chooses its mode once, at load, from its viewport (§7.1), and a default pop-up below 1024×640 CSS px would keep the static display for the whole talk.
- Full screen needs transient activation (`requestFullscreen({ screen })`). The audience window requests full screen on its first click. When a request rejects, it shows the one-line overlay "Click to enter full screen". Whether a window opened from a click can enter full screen without a click of its own is unverified.
- A checkbox "Fixed 1920×1080 stage" adds `?stage=fixed` to the audience URL.

### 9. Visual theme

The `neon` preset (§4) sets the color tokens and the faces below. The contrast column states each text token against black and against a background pixel at the luminance cap 0.02 (§7.4), which is the brightest pixel behind the slide text.

| Token | Value | Contrast |
| --- | --- | --- |
| `--ink` | `#000000` | — |
| `--text` | `#f5f5f7` | 19.3:1 on black; 13.8:1 at the cap |
| `--text-2` | `#a1a1a6` | 8.2:1 on black; 5.8:1 at the cap |
| `--text-3` | `#8e8e93` | 6.4:1 on black; about 4.6:1 at the cap |
| Spectrum | §3.4 | — |

- Body text uses `--text` or `--text-2` (D26).

| Face | Weights | Use | Package |
| --- | --- | --- | --- |
| Zen Kaku Gothic New | 400, 700, 900 | Headings, body, UI | `@fontsource/zen-kaku-gothic-new` |
| Dela Gothic One | 400 | Monolith glyph, cover wordmark | `@fontsource/dela-gothic-one` |
| M PLUS 1 Code | 400, 500 | Code | `@fontsource/m-plus-1-code` |

- Fonts are self-hosted through `@fontsource` and included in the build output. No font comes from another origin.
- Sizes follow the frame unit `--u`: 1 % of the width of the largest 16:9 box that fits the step.
- Headings use `word-break: auto-phrase` and `text-wrap: balance`.
- The keynote variant centers the hero text and places the slab below it in perspective. The monolith variant aligns the hero text top-left and places the glyph bottom-right: 44u wide, right of the 44u text column, bleeding 2u past the right edge and 3u past the bottom edge of the card. Body cards place the heading column left and the content right; list items and blockquotes carry a gradient rule line on the left.

### 10. Scaffold

`create-prismdeck` follows create-vite 9.4.0 (<https://github.com/vitejs/vite/blob/main/packages/create-vite/src/index.ts>): a bundled template, `@clack/prompts` 1.9.0, and tsdown.

- Usage: `pnpm create prismdeck [dir]`. Prompts: project directory (default `prismdeck-deck`); confirmation before writing into a non-empty directory; install dependencies now. The install prompt defaults to No, so `--yes` skips the install. `--yes` accepts the defaults and never overwrites a non-empty directory.
- The package ships `template/` and copies it. `_gitignore` becomes `.gitignore`. giget is not used, because it fetches at run time and breaks offline and on version skew.
- The template's `package.json` gets `"prismdeck": "^<version>"` (the scaffolder's own version, since both packages share one version) and `"vite": "^8.4.1"`, written by the scaffolder because templates cannot use `catalog:` (<https://pnpm.io/catalogs>).

| Template file | Content |
| --- | --- |
| `package.json` | Scripts `dev`, `build`, `preview`, `typecheck` (`tsc --noEmit`) |
| `slides.md` | Neutral sample deck that uses every slide key, a step, a note and a highlighted code block |
| `deck.config.ts` | `defineConfig` with the defaults written out and commented |
| `tsconfig.json` | `module: preserve`, `moduleResolution: bundler`, `types: ["vite/client"]`, `isolatedModules`, `verbatimModuleSyntax`, `noEmit`, `allowImportingTsExtensions` |
| `public/.gitkeep` | Static assets folder |
| `_gitignore` | `node_modules`, `dist` |
| `AGENTS.md` | Author guide: syntax, keys, commands, the HTML in Canvas drawing limits |
| `CLAUDE.md` | `@AGENTS.md` |
| `.claude/skills/prismdeck/SKILL.md` | Agent Skill for writing decks |

### 11. Testing

| Tier | Tool | Scope | Size |
| --- | --- | --- | --- |
| 1 | Vitest 5.1.2 with `environment: node`; happy-dom 21.0.4 per file that needs the DOM | Pure logic: Markdown parsing, configuration validation, settings resolution, CLI arguments, scaffolding, space math, arrangements, flights, move parameters, the picker, navigation, and GPU code against fake devices | All logic |
| 2 | Vitest browser mode with `@vitest/browser-playwright` 5.1.2, `channel: 'chrome'` | Chrome contracts of §7.7: the API members exist, the adapter is available, `drawable` and `paint` behave as noted, the hit-test workaround holds | 10 to 20 tests |
| 3 | `@playwright/test` 1.65.2, `channel: 'chrome'` | `examples/basic` served by `prismdeck preview`: startup, a move, the text-at-rest comparison; a generated project builds | 10 tests or fewer |

- The text-at-rest comparison (§7.4, D25) takes a screenshot of the canvas at rest, then clones the current step's slide DOM into a box of the stage's CSS size at the canvas position, hides the canvas, and takes a second screenshot. Both screenshots are thresholded at a relative luminance of `TEXT_MASK_LUMINANCE` 0.1; the background stays at or below 0.02, so only text passes. Inside the boxes of the slide DOM's text, outside `.slab-stage` and `.decor`, the two masks differ in at most `TEXT_MASK_MAX_MISMATCH` 1 % of the pixels. The test skips without a WebGPU adapter.
- Logic is split into pure functions so tier 1 covers it.
- A new tier 3 test needs a written reason why tier 1 cannot hold it. Browser tests are slow and flaky compared with unit tests.
- Standard CI runners are assumed to lack WebGPU (<https://docs.github.com/en/actions/using-github-hosted-runners/using-github-hosted-runners/about-github-hosted-runners>). GPU-dependent tests call `navigator.gpu?.requestAdapter()` first and skip when it returns `null`. GPU rendering is verified on a local Mac with Chrome 158.

### 12. Tooling and CI

- Compiler options for the packages (<https://www.typescriptlang.org/tsconfig/>): `target` and `lib` `es2024` (plus `dom` for the runtime; `dom.iterable` is part of `dom`), `module: esnext`, `moduleResolution: bundler`, `strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `verbatimModuleSyntax`, `isolatedModules`, `isolatedDeclarations`, `erasableSyntaxOnly`, `declaration`, `skipLibCheck`, and explicit `types` and `rootDir`. The output is bundled, declarations included, because unbundled `bundler`-resolved output fails in Node with `ERR_MODULE_NOT_FOUND` (<https://www.typescriptlang.org/docs/handbook/modules/guides/choosing-compiler-options.html>).
- TypeScript 7.0.2's `lib.dom` lacks WebGPU values such as `GPUTextureUsage`. `webgpu-extras.d.ts` declares the missing members; `@webgpu/types` (<https://github.com/gpuweb/types>) is not added, because it overlaps the WebGPU declarations that `lib.dom` already has.
- oxlint 1.96.0 with oxlint-tsgolint (`typeAware: true`; <https://oxc.rs/docs/guide/usage/linter/type-aware.html>). Type-aware lint needs the built `.d.ts` of workspace dependencies, so CI lints after the build.
- oxfmt 0.81.0 (<https://oxc.rs/docs/guide/usage/formatter.html>).
- Lefthook 2.2.4: `pre-commit` runs oxfmt and oxlint on staged files; `commit-msg` runs `scripts/check-commit-msg.mjs`, which accepts Conventional Commits types `feat`, `fix`, `docs`, `style`, `refactor`, `perf`, `test`, `build`, `ci`, `chore`, `revert`.
- knip 6.51.0 checks unused files, exports and dependencies.
- `renovate.json5` sets `$schema: "https://docs.renovatebot.com/renovate-schema.json"`, carries the comment `// Shared policy: https://github.com/seijikohara/renovate-config`, and sets `extends: ["github>seijikohara/renovate-config:default.json5"]`. The preset is public, so contributors can read the whole policy. It is the one outside material the repository depends on (D21). `packageRules`, each with a `description`:

| Rule | Match | Setting |
| --- | --- | --- |
| Widen peer ranges | `matchDepTypes: ["peerDependencies"]` | `rangeStrategy: "widen"` |
| Vite ecosystem | `vite`, `@vitejs/*`, `vitest`, `@vitest/*` | one group |
| Playwright | `playwright`, `@playwright/test` | one group |
| oxc tools | `oxlint`, `oxfmt`, `oxlint-tsgolint` | one group, `separateMajorMinor: false`, because oxlint declares the oxlint-tsgolint version it needs as a peer dependency |
| Shiki | `shiki`, `@shikijs/*` | one group |
| Type definitions | `@types/*` | one group named "type definitions" |
- `scripts/check-publishable.mjs` packs each package with `pnpm pack` and fails when a packed `package.json` contains `workspace:` or `catalog:`.
- `scripts/check-size.mjs` fails when the gzip size of all `.js` files of a package's `dist/` exceeds its limit: `prismdeck` 160 kB, `create-prismdeck` 20 kB. A change of a limit states its reason in the commit message.
- `quality.yml` runs on pull requests and on `main`: install, build, typecheck, lint, format check, tier 1 tests on Node 24 and 26, `check:publishable`, `check:size`, knip, then tiers 2 and 3 (GPU tests skip without an adapter).

### 13. Release

- `.github/workflows/publish.yml`, triggered by `workflow_dispatch` with inputs `version` (required), `dry-run` (boolean) and `skip-git` (boolean).

| Job | Steps |
| --- | --- |
| `validate` | Check `version` against the semver 2.0.0 regular expression of <https://semver.org/#is-there-a-suggested-regular-expression-regex-to-check-a-semver-string> (no empty identifier, no leading zero in a numeric identifier); reject build metadata (`+…`), because npm publishes the version without it while the tag and the release would keep it; reject a prerelease whose dist-tag npm refuses as a semver range (`x` or `X` after any number of `v`, or a number without a leading zero after one or more `v`); fail when tag `v<version>` exists; unless `dry-run`, fail when the run is not on `main`, also with `skip-git`; unless `dry-run` or `skip-git`, fail when `DEV_AUTOMATION_CLIENT_ID` or `DEV_AUTOMATION_PRIVATE_KEY` is empty |
| `test` | Install, build, tier 1 tests |
| `build` | Set both packages to `<version>`; build; `pnpm pack` each package (`pnpm pack` replaces `workspace:` and `catalog:` with versions); check that both packed manifests report `<version>` and contain no `workspace:` or `catalog:`; upload both tarballs |
| `publish-prismdeck` | `environment: npm`; `permissions: id-token: write, contents: read`; `NODE_AUTH_TOKEN: ""` so a failed OIDC exchange surfaces as `ENEEDAUTH`; `npm publish <tgz> --provenance --access public`, plus `--tag <prerelease id>` for a prerelease (`next` when the id is numeric or `latest`, so a prerelease never takes `latest`); before the publish, `scripts/check-registry.mjs` compares the sha512 integrity of the tarball with `npm view <package>@<version> dist.integrity`: publish on E404, skip the publish on an equal integrity, so a rerun continues after a partial release, and fail on another integrity or any other npm error |
| `publish-create-prismdeck` | As above, after `publish-prismdeck` |
| `finalize` | Unless `dry-run` or `skip-git`: add the version's section to `CHANGELOG.md` with `scripts/changelog.mjs` (Conventional Commits since the previous tag, grouped by Features, Fixes, Performance, Other), commit the versions and the changelog, tag `v<version>`, push to `main`, and create the GitHub release with that section as notes. Every write uses a GitHub App installation token from `actions/create-github-app-token`, made from the variable `DEV_AUTOMATION_CLIENT_ID` and the secret `DEV_AUTOMATION_PRIVATE_KEY`; the job's `GITHUB_TOKEN` keeps `contents: read` (D20) |

- The release write-back keeps branch protection on `main` (D20). It needs a GitHub App installed on the repository with the `contents: write` permission, allowed to bypass every rule of `main` that would block its direct push (the pull request rule, and the status check and signed commit rules when `main` has them), and a repository variable and a repository secret:

| Name | Kind | Content |
| --- | --- | --- |
| `DEV_AUTOMATION_CLIENT_ID` | Repository variable | The GitHub App's client ID |
| `DEV_AUTOMATION_PRIVATE_KEY` | Repository secret | A private key of the GitHub App (PEM) |

- npm Trusted Publishing needs npm 11.5.1 or later and Node 22.14.0 or later, names the workflow file, and adds provenance for public packages published from public repositories (<https://docs.npmjs.com/trusted-publishers>).
- The first release is manual, because Trusted Publishing needs the packages to exist. `CONTRIBUTING.md` lists the steps: build and pack both packages; `npm publish <tgz> --access public` for `prismdeck`, then `create-prismdeck`, from an npm account with 2FA; `npm trust github <package> --repo seijikohara/prismdeck --file publish.yml --env npm --allow-publish` for each package (npm 11.15.0 or later; npm 12 requires `--allow-publish` or `--allow-stage-publish`; <https://docs.npmjs.com/cli/v11/commands/npm-trust>); create the `npm` environment in the repository settings, with its deployment branches restricted to `main` (required reviewers are optional). Trusted Publishing matches the workflow file name and the environment, not the ref, and a branch can edit its own `publish.yml`, so this environment setting, not the `main` check of `validate`, is the control that keeps releases on `main`. The same section documents the GitHub App, the variable `DEV_AUTOMATION_CLIENT_ID` and the secret `DEV_AUTOMATION_PRIVATE_KEY` that `finalize` needs.
- Changesets and release-please are not used: both packages share one version, which one workflow input sets with less machinery.

### 14. Documents for AI agents

- Root `AGENTS.md` (<https://agents.md/>) for contributors: layout, commands, the test tiers and the rule for new tier 3 tests, the comment style, and the commit format.
- Root `CLAUDE.md` contains the single line `@AGENTS.md`, because Claude Code reads `CLAUDE.md` and not `AGENTS.md` (<https://code.claude.com/docs/en/memory>).
- The template's `SKILL.md` follows <https://agentskills.io/specification>: frontmatter keys `name` (`prismdeck`, equal to the directory name; 64 characters or fewer of lowercase letters, digits and hyphens) and `description` (1024 characters or fewer), and optionally `license`, `compatibility`, `metadata` and `allowed-tools`; a body under 500 lines. It sits at `.claude/skills/prismdeck/SKILL.md` (<https://code.claude.com/docs/en/skills>).

### 15. Platform research (2026-12-04)

| Topic | Finding | Source |
| --- | --- | --- |
| TypeScript 7.0 | GA on 2026-07-08 as the native compiler written in Go; `typescript` 7.0.2 provides `tsc`; no programmatic API (7.1 plans one; 7.1 beta on 2026-10-20). typedoc 0.28.20 and typescript-eslint 8.74.0 support 6.0 at most. A tool that needs the API can alias 6.0 with `"typescript": "npm:@typescript/typescript6@^6.0.2"` (not used in the MVP) | <https://devblogs.microsoft.com/typescript/announcing-typescript-7-0/>, <https://devblogs.microsoft.com/typescript/announcing-typescript-7-1-beta/> |
| TypeScript 6.0 defaults kept in 7.0 | `strict: true`, `module: esnext`, latest stable ES `target`, `types: []`, `rootDir` at the tsconfig directory, `noUncheckedSideEffectImports: true`. Errors in 7.0: `target: es5`, `downlevelIteration`, `moduleResolution: node/node10/classic`, `baseUrl`, `esModuleInterop: false` | <https://devblogs.microsoft.com/typescript/announcing-typescript-6-0/> |
| Node.js | v26 Active LTS since 2026-10-28; v24 and v22 Maintenance LTS. Type stripping is stable from v24.12.0 and v25.2.0 but skips `.ts` under `node_modules`, so packages ship `.js` | <https://nodejs.org/api/typescript.html>, <https://raw.githubusercontent.com/nodejs/Release/main/schedule.json> |
| Markdown | markdown-it 15.0.3 (synchronous API, HTML pass-through); yaml 2.9.1; unified not adopted (its AST has no consumer here); gray-matter is stagnant | <https://sli.dev/guide/syntax> |
| Shiki | 4.6.0 produces HTML at build time; `@shikijs/magic-move` 4.6.0 serves the post-MVP code diff | <https://shiki.style/guide/bundles> |
| WebGPU | Chrome 113 and later on Windows, macOS and ChromeOS | <https://developer.chrome.com/docs/web-platform/webgpu/overview> |
| BroadcastChannel | Baseline | <https://developer.mozilla.org/docs/Web/API/BroadcastChannel> |
| Window Management | `getScreenDetails()` prompts (`window-management`); `screen.isExtended` needs no permission; `window.open` places with `left` and `top`; `requestFullscreen({ screen })` needs transient activation | <https://w3c.github.io/window-management/> |
| CI GPUs | `ubuntu-24.04` images carry Chrome 158 at an unpinned version; GPU runners exist as larger runners only; reports on SwiftShader flags disagree | <https://docs.github.com/en/actions/using-github-hosted-runners/using-github-hosted-runners/about-github-hosted-runners> |

## Approaches considered

### Authoring format

| Option | Result |
| --- | --- |
| A. Slidev-style `---` with YAML after the separator; notes in the trailing comment | Chosen. Familiar; notes and settings do not collide |
| B. Marp directives in HTML comments | Rejected. Collides with notes in comments |
| C. reveal.js `Note:` | Rejected. Collides with body text that starts with "Note:" |

### Markdown processing

| Option | Result |
| --- | --- |
| A. markdown-it with a hand-written splitter | Chosen. Synchronous, passes HTML, widely used for slides |
| B. unified and remark | Rejected. The AST has no consumer; more dependencies |
| C. gray-matter for frontmatter | Rejected. Stagnant; the splitter needs custom rules anyway |

### Code highlighting

| Option | Result |
| --- | --- |
| A. Shiki at build time | Chosen. No highlighter in the runtime; HTML in Canvas draws the result |
| B. Shiki in the browser | Rejected. Ships grammars and themes to every viewer |
| C. Prism or highlight.js at build time | Rejected. Weaker grammars; no transformer notation |

### Packaging

| Option | Result |
| --- | --- |
| A. One `prismdeck` package with three entries and a bin, plus `create-prismdeck` | Chosen. One version for authors to install |
| B. `@prismdeck/runtime`, `@prismdeck/vite` and `@prismdeck/cli` | Rejected. Four aligned versions for no consumer benefit |
| C. A CLI that bundles Vite | Rejected. Hides the Vite version; harder upgrades |

### Configuration loading

| Option | Result |
| --- | --- |
| A. Vite `loadConfigFromFile` with the `bundle` loader | Chosen. Extension-less imports and `paths` work; dependencies drive restarts |
| B. Node type stripping (`import()` of `deck.config.ts`) | Rejected. Requires explicit extensions; ignores `paths` |
| C. jiti or tsx | Rejected. An extra dependency for what Vite already does |

### Scaffolding

| Option | Result |
| --- | --- |
| A. Bundled template copied by the scaffolder | Chosen. Works offline; matches the published version |
| B. giget from the repository | Rejected. Version skew; no offline use |
| C. A `prismdeck init` command | Rejected. Needs `prismdeck` installed first |

### Release

| Option | Result |
| --- | --- |
| A. One `workflow_dispatch` workflow with a version input | Chosen. One version for both packages |
| B. Changesets | Rejected. Per-package versions add steps for aligned versions |
| C. release-please | Rejected. Same reason; adds release pull requests |

### Random move choice

| Option | Result |
| --- | --- |
| A. A seeded picker per move that excludes the previous move | Chosen. Satisfies D3 and D7 for every navigation order |
| B. Resolve `random` per slide at load time | Rejected. A jump can repeat the previous move |

### Fallback

| Option | Result |
| --- | --- |
| A. A notice for unsupported browsers; a static column for the four cases | Chosen (D13) |
| B. A fallback mode with CSS View Transitions and a WebGL2 background | Rejected (D12). A second rendering path to build and test |

## Risks

| # | Risk | Mitigation |
| --- | --- | --- |
| R1 | CI runners lack WebGPU, so tiers 2 and 3 cannot verify rendering in CI | GPU tests skip without an adapter; both visual checkpoints of the plan run on a local Mac with Chrome 158 |
| R2 | The Japanese default faces add many `unicode-range` subsets (several MB) to the build output | Subsets load on demand; the runtime prefetches only the deck's characters |
| R3 | Arrangements may overlap with unusual slide or step counts | Tier 1 tests the no-overlap invariant for 1 to 60 slides with 1 to 4 steps each |
| R4 | Thumbnail memory grows with the card count, step cards included | `THUMBNAIL_BUDGET_BYTES` scales thumbnails down (§7.5); tier 1 checks 240 cards against the budget |
| R5 | A Vite build with HTML entries served from `load` may not process the HTML as files | The plugin tests build a fixture deck and assert both HTML files and their assets |
| R6 | Shiki transformers may not run in the build-time path of `@shikijs/markdown-it` | The compiler tests check `{1,3-4}` and `[!code ++]` |
| R7 | A window opened from the presenter may need its own click to enter full screen | The overlay "Click to enter full screen" (§8) |
| R8 | The hit-test cache workaround may stop working in a later Chrome | A tier 2 contract test checks the hit test after `updateElementGeometry` and the attribute bump |
| R9 | tsdown is before 1.0 and may change options | Exact version pin; Renovate proposes upgrades as pull requests |
| R10 | The first `particles` move may spike GPU time when the 56 MB effect layer (2880×1620 at ratio 2) is first used | The layer is allocated when the move is prepared, before its first frame; the first visual checkpoint measures the first move |

## Open questions

None. The four questions of the first draft are settled as D17 to D20.
