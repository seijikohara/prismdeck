# prismdeck MVP Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship `prismdeck` and `create-prismdeck`: a Markdown-to-spatial-deck framework whose CLI serves and builds WebGPU and HTML in Canvas decks, with a presenter screen, a scaffold for authors and agents, and a provenance-signed npm release.

**Architecture:** A pnpm monorepo with two packages. `prismdeck` compiles `slides.md` in Node (split, YAML, markdown-it, Shiki) into `DeckData`, serves it through a Vite plugin as virtual modules with two HTML entries, and mounts a browser runtime that draws the slide DOM through HTML in Canvas into WebGPU, with camera flights, a particles effect and six screen-space transitions; unsupported browsers get a notice and four degraded cases get a static column. `create-prismdeck` copies a bundled template.

**Tech Stack:** TypeScript 7.0.2, Node.js 24+ (26 in CI), pnpm 12.26.0 workspaces with `catalog:`, tsdown 0.23.8, Vite 8.4.1, Vitest 5.1.2 (node, happy-dom 21.0.4, browser mode with `@vitest/browser-playwright` 5.1.2), `@playwright/test` 1.65.2, markdown-it 15.0.3, yaml 2.9.1, Shiki 4.6.0, cac 7.1.1, `@clack/prompts` 1.9.0, oxlint 1.96.0 with oxlint-tsgolint, oxfmt 0.81.0, Lefthook 2.2.4, knip 6.51.0, publint 0.3.25, attw 0.18.5, WGSL.

**Spec:** `docs/design/2026-12-04-prismdeck-design.md`

## Global Constraints

- Node.js `>=24` in `engines`; `.nvmrc` is `26`; ESM only; `"type": "module"` in every `package.json`.
- License MIT. Every text in the repository is English and contains no jokes.
- The repository is public and self-contained; the one exception is the public Renovate preset `github>seijikohara/renovate-config:default.json5` that `renovate.json5` extends (spec D21). No local absolute paths, personal user names, personal email addresses, company information or internal host names in files, comments, tests, fixtures or commit messages.
- Comments state behavior and measurements on their own terms. No comment refers to material outside the repository except public URLs.
- Sample content (`examples/basic`, the scaffold template, test fixtures) is neutral text written for prismdeck.
- Leak check before every push: the maintainer's local check searches the outgoing diff and the commit messages for terms on a deny list (organization and company names, local paths, email addresses, internal host names) and stops the push on a hit. The deny list stays outside the repository. No task pushes; pushes happen after the check.
- Versions come from the root `catalog:`; `tsdown` is pinned exactly (`0.23.8`); `@fontsource/*` are pinned exactly.
- Supported browsers: HTML in Canvas and WebGPU (Chrome 157+). No WebGL2, no GLSL.
- Canvas mode minimum viewport: 1024×640 CSS px. `CONTEXT_RESTORE_TIMEOUT_MS` = 5000.
- Spectrum of the `neon` preset, the only preset of the MVP: `#ff2bd6` `#a033ff` `#3d5cff` `#00a8ff` `#00f0e0` `#3dff6e` `#c8ff00` `#ffc800` `#ff5a1f`.
- Page moves and durations: `particles` 1800, `neon-burn` 1500, `pixel-disintegrate` 1600, `glitch-slit` 1100, `page-curl` 1500, `liquid-ripple` 1400, `scanline-wipe` 1200 ms. Fixed moves: `step-descend` 1000, `card-flip` 1200, `grand-tour` 1400 + 1000 + 1600, `overview-enter` 1400, `overview-leave` 1600 ms.
- Defaults: `preset: 'neon'`, `background: 'aurora'`, `effect: 'random'`, `space: 'constellation'`, `variant: 'keynote'`, `stage: 'fit'`, `presenter: false`, `codeTheme: 'github-dark'`, `lang: 'en'`.
- `prismdeck build` writes no presenter page and no note unless `presenter: true`.
- Tier 3 (Playwright) holds 10 tests or fewer; a new tier 3 test states why tier 1 cannot hold it.
- GPU-dependent tests skip when `navigator.gpu?.requestAdapter()` resolves `null`.
- Commits follow Conventional Commits; each task ends with one commit of its own files.
- After each task: `pnpm typecheck`, `pnpm lint`, `pnpm format:check` and the task's tests pass.

## Review Focus

1. `slides.md` saved with CRLF line endings or a UTF-8 BOM: a reasonable author expects the same slides as with LF. Test: Task 3 "splits CRLF and BOM sources like LF sources".
2. A trailing `---` at the end of `slides.md`, or a file with only headmatter: the author expects no empty extra slide, and a clear error "slides.md contains no slides" for an empty deck. Test: Task 3 "ignores a trailing separator" and "rejects a deck without slides".
3. HMR after the author inserts or deletes a slide before the one on screen, edits or deletes the slide on screen, or a hash that names a slide past the end: the view stays on the same slide when its source text is unchanged, else on the same index clamped to the deck, never on the first slide or a crash. Test: Task 5 "clamps a position to a smaller deck", "follows the current slide by id after a deck update" and "keeps the index, clamped, when the current slide changed", and Task 7 "re-renders on the same slide by id after a deck update".
4. A tab hidden or a key pressed repeatedly during a move: the view and the hash must end on the last requested view with no black frame. Test: Task 14 "a hidden document ends the running move at its destination".
5. Two decks open on one origin, or a stale message format from another tab: the presenter must follow only its own deck and ignore malformed messages. Test: Task 18 "ignores messages from another deck channel and malformed messages".

---

## File Structure

| Path | Responsibility | Task |
| --- | --- | --- |
| root files (§1 of the spec) | Workspace, tooling, OSS files, CI | 1, 20, 21 |
| `packages/prismdeck/src/deck-data.ts` | Shared types and id lists | 2 |
| `packages/prismdeck/src/config/` | `defineConfig`, validation, presets, resolution | 2 |
| `packages/prismdeck/src/markdown/split.ts`, `notes.ts` | Source splitting | 3 |
| `packages/prismdeck/src/markdown/render.ts`, `assets.ts`, `accents.ts`, `compile.ts` | Rendering and compilation | 4 |
| `packages/prismdeck/src/runtime/deck/`, `runtime/detect.ts` | Navigation, moves, picker, parameters, mode choice | 5 |
| `packages/prismdeck/src/runtime/dom/`, `runtime/styles/` | Slide DOM, theme CSS, fonts | 6 |
| `packages/prismdeck/src/runtime/ui/`, `runtime/fallback/`, `runtime/index.ts` | Chrome UI, static display, notice, mount | 7 |
| `packages/prismdeck/src/vite/` | Vite plugin | 8 |
| `packages/prismdeck/src/cli/`, `examples/basic/` | CLI and the sample deck | 9 |
| `packages/prismdeck/src/runtime/stage/` (base), `stage/webgpu/` (base), `runtime/types/`, `test/fakes/`, `test/browser/` | WebGPU foundation and contracts | 10 |
| `runtime/stage/` background and hero files, `stage/webgpu/background.ts`, `hero.ts` | Background and hero effects | 11 |
| `runtime/stage/space/math.ts`, `arrangement.ts`, `flights.ts` | Space math | 12 |
| `runtime/stage/space/flight-controller.ts`, `card-pass.ts`, `studio.ts`, `thumbnails.ts`, `stage/webgpu/cards.ts` | Flights and cards | 13 |
| `runtime/stage/canvas-renderer.ts`, `failover-renderer.ts`, `types.ts` | Canvas renderer | 14 |
| `runtime/effects/transitions/` | Screen-space transitions | 15 |
| `runtime/effects/matter/` | Particles | 16 |
| `runtime/presenter/` | Presenter | 18 |
| `packages/create-prismdeck/` | Scaffolder and template | 19 |
| `e2e/`, `playwright.config.ts` | Tier 3 smoke tests | 20 |
| `.github/workflows/publish.yml`, `scripts/changelog.mjs` | Release | 21 |

---

### Task 1: Repository foundation

**Files:**
- Create: `package.json`, `pnpm-workspace.yaml`, `tsconfig.base.json`, `.nvmrc`, `.gitignore`, `.oxlintrc.json`, `.oxfmtrc.json`, `lefthook.yml`, `knip.json`, `renovate.json5`
- Create: `LICENSE`, `README.md`, `CONTRIBUTING.md`, `SECURITY.md`, `CODE_OF_CONDUCT.md`, `CHANGELOG.md`, `AGENTS.md`, `CLAUDE.md`
- Create: `.github/ISSUE_TEMPLATE/bug_report.yml`, `.github/ISSUE_TEMPLATE/feature_request.yml`, `.github/ISSUE_TEMPLATE/config.yml`, `.github/pull_request_template.md`, `.github/workflows/quality.yml`
- Create: `scripts/check-commit-msg.mjs`, `scripts/check-commit-msg.test.mjs`
- Create: `packages/prismdeck/package.json`, `packages/prismdeck/tsconfig.json`, `packages/prismdeck/tsdown.config.ts`, `packages/prismdeck/vitest.config.ts`, `packages/prismdeck/src/index.ts`, `packages/prismdeck/test/unit/smoke.test.ts`
- Create: `packages/create-prismdeck/package.json`, `packages/create-prismdeck/tsconfig.json`, `packages/create-prismdeck/tsdown.config.ts`, `packages/create-prismdeck/vitest.config.ts`, `packages/create-prismdeck/src/index.ts`, `packages/create-prismdeck/test/smoke.test.ts`

**Interfaces:**
- Consumes: nothing.
- Produces: root scripts `build`, `test`, `test:browser`, `test:e2e`, `typecheck`, `lint`, `format`, `format:check`, `knip`, `check:publishable`, `check:size` (the last two print "not configured" until Task 20); package scripts `build` (`tsdown`), `test` (`vitest run --project unit`), `test:browser` (`vitest run --project browser`), `typecheck` (`tsc --noEmit`). Vitest projects `unit` (`test/unit/**/*.test.ts`, `environment: 'node'`) and `browser` (`test/browser/**/*.browser.test.ts`, provider `playwright` with `channel: 'chrome'`). `packages/prismdeck/build/raw-plugin.ts` is added in Task 10, not here.

- [ ] **Step 1: Write the failing tests**

```ts
// packages/prismdeck/test/unit/smoke.test.ts
import { VERSION } from '../../src/index.ts';
test('exports the package version', () => {
  expect(VERSION).toMatch(/^\d+\.\d+\.\d+/);
});
```

```js
// scripts/check-commit-msg.test.mjs  (node:test)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isConventional } from './check-commit-msg.mjs';
test('accepts the allowed types with an optional scope and breaking mark', () => {
  for (const ok of ['feat: add x', 'fix(cli): exit 1', 'refactor!: drop y', 'chore(deps): bump z']) assert.equal(isConventional(ok), true);
});
test('rejects other headers', () => {
  for (const bad of ['Add x', 'feature: x', 'feat:x', 'feat: ']) assert.equal(isConventional(bad), false);
});
test('accepts merge and revert commits generated by git', () => {
  assert.equal(isConventional('Merge branch main'), true);
  assert.equal(isConventional('Revert "feat: x"'), true);
});
```

Mirror the smoke test in `packages/create-prismdeck/test/smoke.test.ts` for its `VERSION`.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm install && pnpm --filter prismdeck test && node --test scripts/check-commit-msg.test.mjs`
Expected: FAIL (`VERSION` and `isConventional` are not defined).

- [ ] **Step 3: Implement the foundation**

- `pnpm-workspace.yaml`: packages `packages/*`, `examples/*`; `catalog:` with every version in the Tech Stack line plus `@types/node: ^24`.
- `tsconfig.base.json`: the compiler options of spec §12 (`target`/`lib` `es2024`, `module: esnext`, `moduleResolution: bundler`, `strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `verbatimModuleSyntax`, `isolatedModules`, `isolatedDeclarations`, `erasableSyntaxOnly`, `declaration`, `skipLibCheck`, `allowImportingTsExtensions`, `noEmit`). Each package sets `rootDir`, `types` and, for `prismdeck`, `lib: ["es2024", "dom"]`.
- `src/index.ts` of each package: `import pkg from '../package.json' with { type: 'json' };` and `export const VERSION: string = pkg.version;`. Both `package.json` files start at version `0.0.0`; the release workflow sets the version.
- `scripts/check-commit-msg.mjs`: `export function isConventional(header: string): boolean` with types `feat|fix|docs|style|refactor|perf|test|build|ci|chore|revert`, optional `(scope)`, optional `!`, then `: ` and a non-empty subject; also accepts headers starting with `Merge ` or `Revert "`. Run as a script, it reads the message file in `process.argv[2]` and exits 1 with the expected format on failure.
- `lefthook.yml`: `pre-commit` runs `oxfmt` and `oxlint` on `{staged_files}`; `commit-msg` runs `node scripts/check-commit-msg.mjs {1}`.
- `renovate.json5`: exactly spec §12 (schema, comment `// Shared policy: https://github.com/seijikohara/renovate-config`, `extends`, six `packageRules` with a `description` each).
- `quality.yml`: on `pull_request` and `push` to `main`; Node from `.nvmrc`; pnpm from `packageManager`; steps install (`--frozen-lockfile`), build, typecheck, lint, format check, tier 1 tests on a matrix of Node 24 and 26, `node --test scripts/*.test.mjs`. Actions pinned by commit digest.
- OSS files: `LICENSE` (MIT, copyright "prismdeck contributors"); `README.md` with the sections What it is, Requirements, Quick start (`pnpm create prismdeck`), Configuration (spec §3.3 table), Slide syntax (spec §3.1 and §3.2), Browser support (spec §7.1), Development (link to `CONTRIBUTING.md`), License; `CONTRIBUTING.md` with Setup, Commands, Test tiers (spec §11 table and the tier 3 rule), Commit convention, Pull requests, and a "Releases" section with the one sentence "Maintainers publish releases from GitHub Actions." (Task 21 completes the section); `SECURITY.md` (supported versions: latest minor; report through GitHub private vulnerability reporting); `CODE_OF_CONDUCT.md` (Contributor Covenant 2.1 text, enforcement contact through GitHub private reporting of the repository); `CHANGELOG.md` with an `## [Unreleased]` heading; issue forms with required fields (version, browser, steps, expected, actual for bugs); `config.yml` with `blank_issues_enabled: false` and a contact link to the security policy; PR template with Summary, Tests run, Checklist (tests, docs, changelog not edited by hand).
- `AGENTS.md`: layout (spec §1), commands, test tiers, the tier 3 rule, the comment rule from Global Constraints, the commit format. `CLAUDE.md`: the single line `@AGENTS.md`.

- [ ] **Step 4: Run the checks to verify they pass**

Run: `pnpm --filter prismdeck test && pnpm --filter create-prismdeck test && node --test scripts/check-commit-msg.test.mjs && pnpm build && pnpm typecheck && pnpm lint && pnpm format:check`
Expected: PASS; `packages/*/dist/index.js` exist.

- [ ] **Step 5: Commit**

```bash
git add -A
git commit -m "build: set up the prismdeck workspace, tooling and project files"
```

---

### Task 2: Configuration

**Files:**
- Create: `packages/prismdeck/src/deck-data.ts`, `src/config/define.ts`, `src/config/validate.ts`, `src/config/presets.ts`, `src/config/resolve.ts`, `src/config/suggest.ts`, `src/config/index.ts`
- Modify: `packages/prismdeck/src/index.ts`
- Test: `packages/prismdeck/test/unit/config/validate.test.ts`, `resolve.test.ts`, `suggest.test.ts`

**Interfaces:**
- Consumes: Task 1 package setup.
- Produces (in `deck-data.ts`):
  - `PAGE_MOVE_IDS: readonly ['particles', 'neon-burn', 'pixel-disintegrate', 'glitch-slit', 'page-curl', 'liquid-ripple', 'scanline-wipe']`, `type PageMoveId`, `type EffectChoice = PageMoveId | 'random'`
  - `type SlideLayout = 'cover' | 'default' | 'end'`, `type Variant = 'keynote' | 'monolith'`, `type BackgroundId = 'aurora' | 'nebula' | 'bokeh'`, `type SpaceId = 'constellation' | 'helix' | 'ring'`, `type StageMode = 'fit' | 'fixed'`
  - `interface AccentPair { readonly a: string; readonly b: string }`
  - `interface DeckSettings { readonly background: BackgroundId; readonly effect: EffectChoice; readonly effects: readonly PageMoveId[]; readonly seed: number | null; readonly space: SpaceId; readonly variant: Variant; readonly stage: StageMode }`
  - `interface SlideData { readonly id: string; readonly index: number; readonly layout: SlideLayout; readonly title: string; readonly effect: EffectChoice; readonly accent: AccentPair; readonly spectrum: boolean; readonly glyph: string | null; readonly slabHtml: string | null; readonly recap: boolean; readonly steps: readonly string[] }`
  - `interface DeckData { readonly title: string; readonly lang: string; readonly settings: DeckSettings; readonly slides: readonly SlideData[] }`, `interface NotesData { readonly notes: readonly (string | null)[] }`
- Produces (in `config/`):
  - `interface PrismdeckConfig { preset?: 'neon'; title?: string; lang?: string; background?: BackgroundId; effect?: EffectChoice; effects?: readonly PageMoveId[]; seed?: number; space?: SpaceId; variant?: Variant; stage?: StageMode; presenter?: boolean; codeTheme?: string }`
  - `type DeckKeys = Pick<PrismdeckConfig, 'title' | 'lang' | 'background' | 'effect' | 'effects' | 'seed' | 'space' | 'variant'>`
  - `type AccentKey = string | readonly [string, string] | 'spectrum'`
  - `interface SlideKeys { layout?: SlideLayout; title?: string; effect?: EffectChoice; accent?: AccentKey; glyph?: string; slab?: string; recap?: boolean }`
  - `interface ConfigIssue { readonly source: string; readonly path: string; readonly message: string }`; `class ConfigError extends Error { readonly issues: readonly ConfigIssue[] }`; `interface Checked<T> { readonly value: T; readonly issues: readonly ConfigIssue[] }`
  - `defineConfig(config: PrismdeckConfig): PrismdeckConfig`
  - `validateConfig(value: unknown, source: string): PrismdeckConfig` (throws `ConfigError`)
  - `checkHeadmatter(value: Readonly<Record<string, unknown>>, source: string): Checked<{ deck: DeckKeys; slide: SlideKeys }>`
  - `checkSlideKeys(value: Readonly<Record<string, unknown>>, source: string): Checked<SlideKeys>`
  - `interface ResolvedOptions extends DeckSettings { readonly title: string | null; readonly lang: string; readonly presenter: boolean; readonly codeTheme: string }`
  - `type PresetId = 'neon'`; `interface PresetColors { readonly spectrum: readonly string[]; readonly ink: string; readonly text: string; readonly text2: string; readonly text3: string }`; `interface PresetFonts { readonly body: string; readonly display: string; readonly code: string; readonly stylesheets: readonly string[] }` (`body`, `display`, `code`: CSS `font-family` lists; `stylesheets`: `@fontsource` CSS specifiers); `interface Preset { readonly colors: PresetColors; readonly fonts: PresetFonts; readonly options: ResolvedOptions }` (the background is `options.background`); `PRESETS: Readonly<Record<PresetId, Preset>>`
  - `presetCss(preset: Preset): string` (one `:root` rule with `--ink`, `--text`, `--text-2`, `--text-3`, `--font-body`, `--font-display`, `--font-code`)
  - `resolveOptions(config: PrismdeckConfig, headmatter: DeckKeys): ResolvedOptions` (the lowest level is `PRESETS[config.preset ?? 'neon'].options`)
  - `suggestKey(key: string, known: readonly string[]): string | null`
  - `"."` exports `defineConfig`, `VERSION` and every type above.

- [ ] **Step 1: Write the failing tests**

```ts
// validate.test.ts
test('accepts the defaults of every key', () => {
  expect(validateConfig({ background: 'nebula', effects: ['particles', 'page-curl'], seed: 7, stage: 'fixed', presenter: true }, 'deck.config.ts')).toEqual({ background: 'nebula', effects: ['particles', 'page-curl'], seed: 7, stage: 'fixed', presenter: true });
});
test('collects every issue before it throws', () => {
  const error = catchError(() => validateConfig({ background: 'galaxy', seed: -1, effects: [] }, 'deck.config.ts'));
  expect(error).toBeInstanceOf(ConfigError);
  expect(error.issues.map((i) => i.path)).toEqual(['background', 'seed', 'effects']);
  expect(error.issues[0]?.message).toBe('expected one of "aurora", "nebula", "bokeh", received "galaxy"');
});
test('rejects a function or a non-object export', () => {
  expect(() => validateConfig(() => ({}), 'deck.config.ts')).toThrow('deck.config.ts must export an object made with defineConfig()');
});
test('suggests the nearest key for an unknown key', () => {
  const error = catchError(() => validateConfig({ backgruond: 'aurora' }, 'deck.config.ts'));
  expect(error.issues[0]?.message).toBe('unknown key "backgruond"; did you mean "background"?');
});
test('rejects config-only keys in the headmatter', () => {
  expect(checkHeadmatter({ presenter: true }, 'slides.md headmatter').issues[0]?.message).toBe('"presenter" is valid in deck.config.ts only');
});
test('rejects duplicate moves, seeds outside 0..2^32-1 and multi-grapheme glyphs', () => { /* effects ['particles','particles'], seed 2**32, glyph 'ab' → one issue each */ });
test('accepts accent as a color, a pair or spectrum, and rejects other strings', () => { /* '#ff2bd6', ['#000000','#ffffff'], 'spectrum' accepted; 'red' rejected */ });
```

```ts
// resolve.test.ts
test('applies headmatter over config over preset', () => {
  const options = resolveOptions({ background: 'nebula', seed: 1 }, { background: 'bokeh' });
  expect(options).toMatchObject({ background: 'bokeh', seed: 1, effect: 'random', space: 'constellation', variant: 'keynote', stage: 'fit', presenter: false, codeTheme: 'github-dark', lang: 'en' });
  expect(options.effects).toEqual(PAGE_MOVE_IDS);
});
test('splits the headmatter into deck keys and slide keys', () => {
  const { value } = checkHeadmatter({ title: 'T', layout: 'cover', background: 'aurora', effect: 'particles' }, 's');
  expect(value.deck).toEqual({ title: 'T', background: 'aurora', effect: 'particles' });
  expect(value.slide).toEqual({ title: 'T', layout: 'cover', effect: 'particles' });
});
test('the neon preset sets the colors, the fonts and the background', () => {
  expect(PRESETS.neon.colors).toMatchObject({ ink: '#000000', text: '#f5f5f7', text2: '#a1a1a6', text3: '#8e8e93' });
  expect(PRESETS.neon.colors.spectrum).toEqual(['#ff2bd6', '#a033ff', '#3d5cff', '#00a8ff', '#00f0e0', '#3dff6e', '#c8ff00', '#ffc800', '#ff5a1f']);
  expect(PRESETS.neon.fonts.stylesheets).toContain('@fontsource/dela-gothic-one/400.css');
  expect(PRESETS.neon.options.background).toBe('aurora');
});
test('presetCss writes the color and font tokens of a preset', () => {
  expect(presetCss(PRESETS.neon)).toContain('--text-3: #8e8e93;');
  expect(presetCss(PRESETS.neon)).toContain('--font-display:');
});
```

```ts
// suggest.test.ts
test('returns the nearest key within distance 2, else null', () => {
  expect(suggestKey('layuot', ['layout', 'title'])).toBe('layout');
  expect(suggestKey('zzz', ['layout'])).toBeNull();
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm --filter prismdeck exec vitest run --project unit test/unit/config`
Expected: FAIL (modules not found).

- [ ] **Step 3: Implement the configuration modules**

Hand-written checks without dependencies. A grapheme check uses `Intl.Segmenter`. Colors match `/^#[0-9a-f]{6}$/i`. Messages use the formats in the tests. `ConfigError.message` lists each issue as `<source>: <path>: <message>` on its own line.

`presets.ts` holds the `neon` preset (spec §4, D17): the spectrum and the color tokens of spec §3.4 and §9; the faces Zen Kaku Gothic New (body), Dela Gothic One (display) and M PLUS 1 Code (code) with the stylesheets `@fontsource/zen-kaku-gothic-new` 400/700/900, `@fontsource/dela-gothic-one` 400 and `@fontsource/m-plus-1-code` 400/500; and the defaults of spec §3.3.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `pnpm --filter prismdeck exec vitest run --project unit test/unit/config && pnpm typecheck && pnpm lint`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/prismdeck/src packages/prismdeck/test/unit/config
git commit -m "feat(config): add defineConfig, validation and option resolution"
```

---

### Task 3: Slide source splitting

**Files:**
- Create: `packages/prismdeck/src/markdown/split.ts`, `src/markdown/notes.ts`
- Test: `packages/prismdeck/test/unit/markdown/split.test.ts`, `notes.test.ts`

**Interfaces:**
- Consumes: nothing beyond `yaml`.
- Produces:
  - `interface RawSlide { readonly frontmatter: Readonly<Record<string, unknown>>; readonly body: string; readonly line: number; readonly source: string }` (`line`: 1-based line of the slide's first body line; `source`: the slide's text as written, frontmatter, body and notes included, after CRLF and BOM normalization)
  - `class SlidesSyntaxError extends Error { readonly file: string; readonly line: number }`
  - `splitSlides(source: string, file: string): { readonly headmatter: Readonly<Record<string, unknown>>; readonly slides: readonly RawSlide[] }` (`slides[0].frontmatter` equals the headmatter)
  - `STEP_MARKER = '<!-- step -->'`
  - `extractNotes(body: string): { readonly body: string; readonly notes: string | null }`
  - `splitSteps(body: string): readonly string[]` (length ≥ 1)

- [ ] **Step 1: Write the failing tests**

```ts
// split.test.ts
test('reads the headmatter and separates slides at ---', () => {
  const { headmatter, slides } = splitSlides('---\ntitle: A\n---\n# One\n---\n# Two\n', 'slides.md');
  expect(headmatter).toEqual({ title: 'A' });
  expect(slides.map((s) => s.body.trim())).toEqual(['# One', '# Two']);
});
test('reads YAML right after a separator when the next line is a key', () => {
  const { slides } = splitSlides('# One\n---\nlayout: end\n---\n# Two\n', 'slides.md');
  expect(slides[1]?.frontmatter).toEqual({ layout: 'end' });
});
test('does not split inside fences of three or more backticks or tildes, or inside comments', () => {
  const src = '# One\n````md\n---\n````\n~~~\n---\n~~~\n<!--\n---\n-->\n';
  expect(splitSlides(src, 'slides.md').slides).toHaveLength(1);
});
test('records the 1-based line of each slide', () => { /* slide 2 of '# One\n---\n# Two' has line 3 */ });
test('keeps the source text of each slide with its frontmatter and notes', () => {
  const { slides } = splitSlides('# One\n---\nlayout: end\n---\n# Two\n<!-- say -->\n', 'slides.md');
  expect(slides[1]?.source).toBe('layout: end\n---\n# Two\n<!-- say -->\n');
});
test('splits CRLF and BOM sources like LF sources', () => {
  const lf = splitSlides('---\ntitle: A\n---\n# One\n---\n# Two\n', 'f');
  expect(splitSlides('\uFEFF---\r\ntitle: A\r\n---\r\n# One\r\n---\r\n# Two\r\n', 'f')).toEqual(lf);
});
test('ignores a trailing separator', () => { expect(splitSlides('# One\n---\n', 'f').slides).toHaveLength(1); });
test('rejects a deck without slides', () => { expect(() => splitSlides('---\ntitle: A\n---\n', 'slides.md')).toThrow('slides.md contains no slides'); });
test('reports YAML errors with file and line', () => {
  const error = catchError(() => splitSlides('# One\n---\nlayout: [\n---\n', 'slides.md'));
  expect(error).toBeInstanceOf(SlidesSyntaxError);
  expect(error).toMatchObject({ file: 'slides.md', line: 3 });
});
```

```ts
// notes.test.ts
test('takes the last comment as notes when only whitespace follows', () => {
  expect(extractNotes('# A\n<!-- one -->\ntext\n<!--\nsay this\n-->\n')).toEqual({ body: '# A\n<!-- one -->\ntext\n', notes: 'say this' });
});
test('never treats the step marker as notes', () => {
  expect(extractNotes('# A\n<!-- step -->\n').notes).toBeNull();
});
test('splits steps at marker lines only', () => {
  expect(splitSteps('a\n<!-- step -->\nb\n`<!-- step -->`\n')).toEqual(['a\n', 'b\n`<!-- step -->`\n']);
});
test('ignores step markers inside fences', () => { expect(splitSteps('```\n<!-- step -->\n```\n')).toHaveLength(1); });
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm --filter prismdeck exec vitest run --project unit test/unit/markdown`
Expected: FAIL.

- [ ] **Step 3: Implement `split.ts` and `notes.ts`**

A line scanner that tracks the open fence (character and length) and the open comment. The separator regex is `/^---\s*$/`; the key-line regex is `/^[A-Za-z][\w-]*\s*:/`. Normalize CRLF to LF and strip one leading BOM before scanning. Empty slides (whitespace only, no frontmatter) after the last separator are dropped.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `pnpm --filter prismdeck exec vitest run --project unit test/unit/markdown`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/prismdeck/src/markdown packages/prismdeck/test/unit/markdown
git commit -m "feat(markdown): split slides, notes and steps"
```

---

### Task 4: Rendering and deck compilation

**Files:**
- Create: `packages/prismdeck/src/markdown/render.ts`, `src/markdown/assets.ts`, `src/markdown/accents.ts`, `src/markdown/compile.ts`
- Create: `packages/prismdeck/test/fixtures/basic/slides.md` (neutral, three slides: cover, default with a step and a note and a `{1,3-4}` fence, end with `recap: true`)
- Test: `packages/prismdeck/test/unit/markdown/render.test.ts`, `accents.test.ts`, `assets.test.ts`, `compile.test.ts`

**Interfaces:**
- Consumes: Task 2 (`checkHeadmatter`, `checkSlideKeys`, `resolveOptions`, `ConfigError`, `DeckData`, `NotesData`, `SlideData`, `PRESETS`), Task 3 (`splitSlides`, `extractNotes`, `splitSteps`).
- Produces:
  - `SPECTRUM: readonly string[]` (the nine colors of the `neon` preset in order; equal to `PRESETS.neon.colors.spectrum`)
  - `assignAccents(slides: readonly { readonly layout: SlideLayout; readonly accent?: AccentKey }[], spectrum?: readonly string[]): { readonly accent: AccentPair; readonly spectrum: boolean }[]` (`spectrum` defaults to `SPECTRUM`; `compileDeck` passes the selected preset's spectrum)
  - `slideId(source: string): string` (the first 16 hexadecimal digits of the SHA-256 hash of `source`, from `node:crypto`)
  - `interface CompileWarning { readonly file: string; readonly line: number; readonly message: string }`
  - `interface MarkdownRenderer { renderBlock(markdown: string): string; renderInline(markdown: string): string }`
  - `collectFenceLanguages(markdown: readonly string[]): string[]`
  - `createMarkdownRenderer(options: { readonly codeTheme: string; readonly langs: readonly string[] }): Promise<MarkdownRenderer>`
  - `interface AssetRef { readonly placeholder: string; readonly specifier: string }` with placeholders `__PRISMDECK_ASSET_<n>__`
  - `extractAssets(html: string, start: number): { readonly html: string; readonly assets: readonly AssetRef[] }`
  - `findUndrawable(html: string): readonly string[]`
  - `interface CompiledDeck { readonly deck: DeckData; readonly notes: NotesData; readonly assets: readonly AssetRef[]; readonly warnings: readonly CompileWarning[] }`
  - `compileDeck(input: { readonly source: string; readonly file: string; readonly config: PrismdeckConfig }): Promise<CompiledDeck>` (throws `ConfigError` with every issue of every slide, or `SlidesSyntaxError`)

- [ ] **Step 1: Write the failing tests**

```ts
// accents.test.ts
test('gives default slides the spectrum in order and closes the loop', () => {
  const out = assignAccents([{ layout: 'cover' }, { layout: 'default' }, { layout: 'default' }, { layout: 'end' }]);
  expect(out[0]).toEqual({ accent: { a: '#ff2bd6', b: '#ff5a1f' }, spectrum: true });
  expect(out[1]).toEqual({ accent: { a: '#ff2bd6', b: '#a033ff' }, spectrum: false });
  expect(out[2]).toEqual({ accent: { a: '#a033ff', b: '#ff2bd6' }, spectrum: false });
});
test('wraps after nine colors', () => { /* default slide k=9 gets a='#ff2bd6' */ });
test('a single color override moves the previous b; a pair stays fixed; spectrum sets spectrum', () => {
  const out = assignAccents([{ layout: 'default' }, { layout: 'default', accent: '#123456' }, { layout: 'default', accent: ['#000000', '#ffffff'] }]);
  expect(out[0]?.accent.b).toBe('#123456');
  expect(out[2]?.accent).toEqual({ a: '#000000', b: '#ffffff' });
});
```

```ts
// render.test.ts
test('passes raw HTML through', async () => { expect((await renderer()).renderBlock('<div class="x">a</div>')).toContain('<div class="x">a</div>'); });
test('highlights code at build time with line highlights', async () => {
  const html = (await createMarkdownRenderer({ codeTheme: 'github-dark', langs: ['ts'] })).renderBlock('```ts {1,3-4}\na\nb\nc\nd\n```');
  expect(html).toContain('class="shiki');
  expect(html.match(/class="line highlighted/g)).toHaveLength(3);
});
test('applies the diff, highlight and focus notations', async () => { /* '// [!code ++]' → 'diff add'; '// [!code focus]' → 'focused' */ });
test('renders an unknown language as plain text', async () => { /* langs from collectFenceLanguages(['```nolang\nx\n```']) → no throw, contains 'x' */ });
test('renders *** as a horizontal rule', async () => { expect((await renderer()).renderBlock('a\n\n***\n')).toContain('<hr>'); });
```

```ts
// assets.test.ts
test('replaces relative image sources with placeholders and keeps absolute ones', () => {
  const { html, assets } = extractAssets('<img src="./a.png"><img src="/p.png"><img src="https://x.test/b.png">', 0);
  expect(assets).toEqual([{ placeholder: '__PRISMDECK_ASSET_0__', specifier: './a.png' }]);
  expect(html).toContain('src="__PRISMDECK_ASSET_0__"');
});
test('flags content that HTML in Canvas does not draw', () => {
  expect(findUndrawable('<img src="https://x.test/a.png"><iframe src="https://x.test"></iframe><div style="background:url(a.png)"></div><svg><use href="#a"/></svg>')).toHaveLength(4);
});
```

```ts
// compile.test.ts
test('compiles the fixture deck', async () => {
  const { deck, notes, warnings } = await compileDeck({ source: fixture('basic'), file: 'slides.md', config: {} });
  expect(deck.slides.map((s) => s.layout)).toEqual(['cover', 'default', 'end']);
  expect(deck.slides[1]?.steps).toHaveLength(2);
  expect(deck.slides[1]?.slabHtml).toBe('Small batches fail small.');
  expect(notes.notes[1]).toContain('<p>');
  expect(JSON.stringify(deck)).not.toContain(notes.notes[1] ?? 'unreachable');
  expect(warnings).toEqual([]);
});
test('takes title from the first heading, else Slide n', async () => { /* '# Hi' → 'Hi'; 'text' → 'Slide 2' */ });
test('reports issues of every slide in one ConfigError with line numbers', async () => {
  const error = await rejection(compileDeck({ source: '# A\n---\nlayout: wide\n---\nb\n---\nefect: x\n---\nc\n', file: 'slides.md', config: {} }));
  expect(error.issues.map((i) => i.source)).toEqual(['slides.md slide 2 (line 3)', 'slides.md slide 3 (line 7)']);
});
test('uses the headmatter title as the deck title and slide 1 title', async () => { /* … */ });
test('warns about undrawable content with the slide line', async () => { /* one warning with line of that slide */ });
test('gives each slide an id that changes only with its own source text', async () => {
  const before = await compileDeck({ source: '# A\n---\n# B\n---\n# C\n', file: 'slides.md', config: {} });
  const after = await compileDeck({ source: '# A\n---\n# X\n---\n# B\n---\n# C2\n', file: 'slides.md', config: {} });
  expect(after.deck.slides[2]?.id).toBe(before.deck.slides[1]?.id);
  expect(after.deck.slides[3]?.id).not.toBe(before.deck.slides[2]?.id);
  expect(before.deck.slides[0]?.id).toMatch(/^[0-9a-f]{16}$/);
});
test('warns about and ignores effect on an end slide', async () => {
  const { deck, warnings } = await compileDeck({ source: '# A\n---\nlayout: end\neffect: particles\n---\nbye\n', file: 'slides.md', config: {} });
  expect(warnings).toEqual([{ file: 'slides.md', line: 3, message: 'effect is ignored on an end slide; every move into an end slide flies grand-tour' }]);
  expect(deck.slides[1]?.effect).toBe('random');
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm --filter prismdeck exec vitest run --project unit test/unit/markdown`
Expected: FAIL for the new files.

- [ ] **Step 3: Implement the modules**

- `render.ts`: markdown-it with `html: true`, `linkify: false`; `@shikijs/markdown-it` from a `createHighlighter({ themes: [codeTheme], langs })` instance with `transformerMetaHighlight`, `transformerNotationDiff`, `transformerNotationHighlight`, `transformerNotationFocus`. Languages Shiki does not know are dropped from `langs` and rendered as `text`, and `compileDeck` adds a warning per unknown language. If the transformers do not run through `@shikijs/markdown-it`, call `codeToHtml` with the transformers from a custom `highlight` option and note that in a code comment.
- `compile.ts`: split → notes → steps → check keys (collect issues of all slides; throw one `ConfigError`) → `resolveOptions` → `assignAccents` with `PRESETS[config.preset ?? 'neon'].colors.spectrum` → `slideId(raw.source)` per slide → drop `effect` of `end` slides with a warning (the slide takes the deck's `effect`) → render steps (`renderBlock`), `slab` (`renderInline`), notes (`renderBlock`) → `extractAssets` with a running counter → `findUndrawable` per step. Default `layout`: `cover` for slide 1, `default` otherwise. `title`: slide key, else the text of the first heading, else `Slide <n>`; deck title: config, headmatter, then slide 1 title.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `pnpm --filter prismdeck exec vitest run --project unit test/unit/markdown`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/prismdeck/src/markdown packages/prismdeck/test/unit/markdown packages/prismdeck/test/fixtures
git commit -m "feat(markdown): render steps with Shiki and compile the deck"
```

---

### Task 5: Runtime deck logic

**Files:**
- Create: `packages/prismdeck/src/runtime/deck/position.ts`, `keys.ts`, `navigator.ts`, `settings.ts`, `moves.ts`, `picker.ts`, `params.ts`; `src/runtime/detect.ts`; `src/runtime/stage/types.ts`
- Test: `packages/prismdeck/test/unit/deck/position.test.ts`, `keys.test.ts`, `navigator.test.ts`, `settings.test.ts`, `picker.test.ts`, `params.test.ts`, `moves.test.ts`; `test/unit/detect.test.ts`

**Interfaces:**
- Consumes: Task 2 types.
- Produces:
  - `interface Position { readonly slide: number; readonly step: number }`; `next(pos: Position, deck: DeckData): Position | null`; `prev(pos, deck): Position | null` (a previous slide opens at its last step); `parseHash(hash: string, deck: DeckData): Position`; `toHash(pos: Position): string`; `clampPosition(pos: Position, deck: DeckData): Position`; `followSlide(pos: Position, from: DeckData, to: DeckData): Position` (HMR, spec §5.2: the slide with the same `id` in `to`, the occurrence nearest `pos.slide` when several match, step clamped; else `clampPosition(pos, to)`); `overviewTarget(command: 'next' | 'prev', entered: Position, deck: DeckData): Position | null` (spec §7.5: the next slide at its first step or the previous slide at its last step; `null` at either end)
  - `type Command = 'next' | 'prev' | 'first' | 'last' | 'toggleVariant' | 'toggleHud' | 'toggleHelp' | 'fullscreen' | 'toggleOverview' | 'leaveOverview'`; `commandForKey(e: Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey'>): Command | null`
  - In `stage/types.ts`: `type TransitionKind = 'page' | 'step' | 'variant'`; `interface ViewState { readonly slide: number; readonly step: number; readonly variant: Variant }`; `interface Renderer { readonly mode: 'canvas' | 'static'; mount(view: ViewState): Promise<void>; show(view: ViewState, kind: TransitionKind): Promise<void>; setOverview(on: boolean, leaveTo?: ViewState): Promise<void>; updateDeck(deck: DeckData, view: ViewState): Promise<void>; dispose(): void }`
  - `class Navigator { constructor(options: { renderer: Renderer; deck: DeckData; initial: ViewState; onChange: (view: ViewState) => void }); readonly current: ViewState; readonly target: ViewState; request(view: ViewState, kind: TransitionKind): void; toggleOverview(): void; leaveOverview(): void; readonly overview: boolean }` (in the overview, `request(view)` leaves it with `setOverview(false, view)` and makes `view` current; `toggleOverview()` and `leaveOverview()` leave it back to the slide it was entered from)
  - `VARIANT_STORAGE_KEY = 'prismdeck:variant'`; `loadVariant(fallback: Variant, storage?: Pick<Storage, 'getItem'>): Variant`; `saveVariant(variant: Variant, storage?: Pick<Storage, 'setItem'>): void`
  - `FIXED_MOVE_IDS`, `type FixedMoveId = 'step-descend' | 'card-flip' | 'grand-tour' | 'overview-enter' | 'overview-leave'`; `PAGE_MOVE_DURATION_MS: Readonly<Record<PageMoveId, number>>`; `FIXED_MOVE_DURATION_MS: Readonly<Record<FixedMoveId, number>>`; `GRAND_TOUR_OUT_MS = 1400`, `GRAND_TOUR_HOLD_MS = 1000`, `GRAND_TOUR_IN_MS = 1600`; `SWOOP_DURATION_MS = 1500`; `isPageMoveId(value: unknown): value is PageMoveId`; `moveForStep(deck: DeckData, from: Position, to: Position): EffectChoice | 'grand-tour' | 'step-descend'`
  - `mulberry32(seed: number): () => number`; `interface Picker { pick(): PageMoveId; record(move: PageMoveId): void; readonly last: PageMoveId | null }`; `createPicker(pool: readonly PageMoveId[], rng: () => number): Picker` (`pick()` excludes `last` and records its result; `record()` takes a page move that a slide's `effect` or `?transition=` set; fixed moves never reach the picker); `initialSeed(settings: DeckSettings, crypto: Pick<Crypto, 'getRandomValues'>): number`
  - `interface DevParams { readonly transition: PageMoveId | null; readonly freeze: number | null; readonly seed: number | null; readonly space: SpaceId | null; readonly background: BackgroundId | null; readonly forceStatic: boolean; readonly stage: StageMode | null }`; `parseDevParams(params: URLSearchParams): DevParams`
  - `type RenderMode = 'unsupported' | 'static' | 'canvas'`; `interface ModeEnvironment { readonly htmlInCanvas: boolean; readonly webgpu: boolean; readonly reducedMotion: boolean; readonly width: number; readonly height: number }`; `CANVAS_MODE_MIN_WIDTH = 1024`, `CANVAS_MODE_MIN_HEIGHT = 640`; `DRAWABLE = 'drawable'`; `chooseMode(params: URLSearchParams, env: ModeEnvironment): RenderMode`; `supportsHtmlInCanvas(document: Document): boolean`; `supportsWebgpuElements(view: Window): boolean`; `detectEnvironment(view: Window): ModeEnvironment`; `UNSUPPORTED_NOTICE = 'This presentation needs a browser that supports HTML in Canvas and WebGPU, such as Chrome 157 or later.'`

- [ ] **Step 1: Write the failing tests**

```ts
// position.test.ts (deck: slide 0 has 1 step, slide 1 has 3 steps, slide 2 has 1 step)
test('walks steps then slides, and opens a previous slide at its last step', () => {
  expect(next({ slide: 0, step: 0 }, deck)).toEqual({ slide: 1, step: 0 });
  expect(next({ slide: 1, step: 2 }, deck)).toEqual({ slide: 2, step: 0 });
  expect(prev({ slide: 2, step: 0 }, deck)).toEqual({ slide: 1, step: 2 });
  expect(next({ slide: 2, step: 0 }, deck)).toBeNull();
});
test('formats and parses 1-based hashes', () => {
  expect(toHash({ slide: 1, step: 0 })).toBe('#/2');
  expect(toHash({ slide: 1, step: 2 })).toBe('#/2/3');
  expect(parseHash('#/2/3', deck)).toEqual({ slide: 1, step: 2 });
  expect(parseHash('#/2/9', deck)).toEqual({ slide: 1, step: 0 });
  expect(parseHash('#/x', deck)).toEqual({ slide: 0, step: 0 });
});
test('clamps a position to a smaller deck', () => {
  expect(clampPosition({ slide: 5, step: 2 }, deck)).toEqual({ slide: 2, step: 0 });
  expect(clampPosition({ slide: 1, step: 7 }, deck)).toEqual({ slide: 1, step: 2 });
});
test('follows the current slide by id after a deck update', () => {
  const before = deckOf(['a', 'b', 'c', 'd']);
  expect(followSlide({ slide: 1, step: 0 }, before, deckOf(['a', 'x', 'b', 'c', 'd']))).toEqual({ slide: 2, step: 0 });
  expect(followSlide({ slide: 2, step: 0 }, before, deckOf(['b', 'c', 'd']))).toEqual({ slide: 1, step: 0 });
});
test('keeps the index, clamped, when the current slide changed', () => {
  const before = deckOf(['a', 'b', 'c']);
  expect(followSlide({ slide: 1, step: 0 }, before, deckOf(['a', 'b2', 'c']))).toEqual({ slide: 1, step: 0 });
  expect(followSlide({ slide: 2, step: 0 }, before, deckOf(['a', 'b']))).toEqual({ slide: 1, step: 0 });
});
test('the overview moves to the neighbor slide of the slide it was entered from', () => {
  expect(overviewTarget('next', { slide: 0, step: 0 }, deck)).toEqual({ slide: 1, step: 0 });
  expect(overviewTarget('prev', { slide: 2, step: 0 }, deck)).toEqual({ slide: 1, step: 2 });
  expect(overviewTarget('prev', { slide: 0, step: 0 }, deck)).toBeNull();
});
```

`deckOf(ids)` builds a deck whose slides carry the given `id` values.

```ts
// keys.test.ts
test('maps the deck keys', () => {
  expect(commandForKey(key('ArrowRight'))).toBe('next');
  expect(commandForKey(key(' ', { shiftKey: true }))).toBe('prev');
  expect(commandForKey(key('L', { shiftKey: true }))).toBe('toggleVariant');
  expect(commandForKey(key('o'))).toBe('toggleOverview');
  expect(commandForKey(key('Escape'))).toBe('leaveOverview');
  expect(commandForKey(key('l', { metaKey: true }))).toBeNull();
});
```

```ts
// navigator.test.ts (fake renderer whose show() resolves on demand)
test('keeps only the latest request while a move runs', async () => { /* request A, B, C during A → shows A then C; onChange called for A and C */ });
test('a request for a view in the overview leaves it straight to that view', async () => { /* toggleOverview(); request(v) → setOverview(false, v), no show; current is v; onChange(v) updates the hash and the sync */ });
test('O and Escape leave the overview back to the slide it was entered from', async () => { /* toggleOverview(); leaveOverview() → setOverview(false) with no target; current unchanged */ });
```

```ts
// picker.test.ts
test('never repeats the previous move and is reproducible with a seed', () => {
  const a = createPicker(PAGE_MOVE_IDS, mulberry32(7)); const b = createPicker(PAGE_MOVE_IDS, mulberry32(7));
  for (let i = 0; i < 200; i++) { const previous = a.last; const m = a.pick(); expect(m).not.toBe(previous); expect(b.pick()).toBe(m); }
});
test('a page move set by a slide counts as the previous move', () => {
  const picker = createPicker(PAGE_MOVE_IDS, mulberry32(3));
  picker.record('particles');
  expect(picker.pick()).not.toBe('particles');
});
test('a grand-tour between two picks does not reset the exclusion', () => {
  /* pick() → m; a move into an end slide flies grand-tour and calls neither pick() nor record(); next pick() !== m */
});
test('returns the only move of a one-move pool even if it repeats', () => {
  const picker = createPicker(['particles'], mulberry32(1)); picker.record('particles');
  expect(picker.pick()).toBe('particles');
});
```

```ts
// moves.test.ts
test('uses the later slide effect in both directions', () => { /* … */ });
test('flies grand-tour into an end slide from the previous slide and from a jump such as End', () => { /* moveForStep(deck, {slide:1,step:0}, {slide:2,step:0}) and moveForStep(deck, {slide:0,step:0}, {slide:2,step:0}) → 'grand-tour' */ });
test('uses step-descend within a slide', () => { /* … */ });
test('durations match the spec', () => { expect(PAGE_MOVE_DURATION_MS).toEqual({ particles: 1800, 'neon-burn': 1500, 'pixel-disintegrate': 1600, 'glitch-slit': 1100, 'page-curl': 1500, 'liquid-ripple': 1400, 'scanline-wipe': 1200 }); });
```

```ts
// detect.test.ts
test('chooses unsupported, static or canvas', () => {
  expect(chooseMode(params(''), env({ webgpu: false }))).toBe('unsupported');
  expect(chooseMode(params('mode=fallback'), env())).toBe('static');
  expect(chooseMode(params(''), env({ reducedMotion: true }))).toBe('static');
  expect(chooseMode(params(''), env({ width: 1023 }))).toBe('static');
  expect(chooseMode(params(''), env({ height: 639 }))).toBe('static');
  expect(chooseMode(params(''), env())).toBe('canvas');
});
test('requires a secure context, navigator.gpu and drawElementImageToTexture', () => { /* fake windows */ });
```

`settings.test.ts`: falls back on a missing or throwing storage and on an unknown stored value. `params.test.ts`: `?freeze=0.5` → 0.5, `?freeze=2` → null, `?transition=shatter` → null, `?mode=fallback` → `forceStatic: true`.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm --filter prismdeck exec vitest run --project unit test/unit/deck test/unit/detect.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement the modules**

`Navigator` serializes changes: one running change, one pending request that a newer request replaces; `onChange` runs after each completed change of view, including a change that leaves the overview toward a neighbor slide (spec §7.5, D22). `initialSeed` returns `settings.seed` when set, else one `getRandomValues(new Uint32Array(1))` value.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `pnpm --filter prismdeck exec vitest run --project unit test/unit/deck test/unit/detect.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/prismdeck/src/runtime packages/prismdeck/test/unit
git commit -m "feat(runtime): add navigation, moves, picker and mode detection"
```

---

### Task 6: Slide DOM, theme CSS and fonts

**Files:**
- Create: `packages/prismdeck/src/runtime/dom/slide-dom.ts`, `src/runtime/dom/fonts.ts`
- Create: `packages/prismdeck/src/runtime/styles/tokens.css`, `base.css`, `layouts.css`
- Test: `packages/prismdeck/test/unit/dom/slide-dom.test.ts`, `fonts.test.ts`, `test/unit/styles/contrast.test.ts`

**Interfaces:**
- Consumes: Task 2 types and `PRESETS`, Task 4 `SPECTRUM`.
- Produces:
  - `renderSlide(slide: SlideData, deck: DeckData, variant: Variant): HTMLElement` (DOM of spec §3.5)
  - `setStep(root: HTMLElement, step: number): void` (sets `data-step` on the root and `inert` on the other step elements)
  - `stepElements(root: HTMLElement): readonly HTMLElement[]`; `heroElement(root: HTMLElement): HTMLElement | null` (the `.slab-frame` or the `.glyph` element)
  - `deckCharacters(deck: DeckData): string`; `fontShorthands(faces: Iterable<Pick<FontFace, 'family' | 'style' | 'weight'>>): string[]`; `prefetchFonts(fonts: Iterable<…> & Pick<FontFaceSet, 'load'>, text: string): Promise<void>`
  - `tokens.css`: the frame unit `--u` and the per-slide `--acc-a`, `--acc-b`, `--spectrum`. The color tokens (`--ink`, `--text`, `--text-2`, `--text-3`) and the font tokens (`--font-body`, `--font-display`, `--font-code`) come from the preset through `presetCss` (Task 2), which the Vite plugin serves (Task 8); the CSS files only read them. The runtime has no fonts stylesheet; the Vite plugin imports the preset's `fonts.stylesheets` (Task 8).
  - Body text uses `--text` or `--text-2` (spec §9, D26).

- [ ] **Step 1: Write the failing tests**

```ts
// @vitest-environment happy-dom
// slide-dom.test.ts
test('renders a default slide with a hero card and body cards', () => {
  const root = renderSlide(slide({ layout: 'default', title: 'Batch size', steps: ['<h1>Small</h1>', '<ul><li>x</li></ul>'], slabHtml: 'Fail small.' }), deck, 'keynote');
  expect(root.dataset).toMatchObject({ slide: '2', kind: 'feature', layout: 'keynote', step: '1' });
  expect(root.querySelector('.step-hero .page-name')?.textContent).toBe('Batch size');
  expect(root.querySelector('.step-hero .slab')?.innerHTML).toBe('<p class="slab-text">Fail small.</p>');
  expect(root.querySelectorAll('.step-body')).toHaveLength(1);
  expect(root.style.getPropertyValue('--acc-a')).toBe('#ff2bd6');
});
test('the monolith variant draws the glyph and its echo; a slide without glyph has none', () => { /* … */ });
test('the cover shows the wordmark; the end slide shows the ring and recap tiles linking to #/<n>', () => { /* … */ });
test('spectrum slides set --spectrum to a gradient of all nine colors', () => { /* … */ });
test('setStep marks other steps inert', () => { /* … */ });
```

```ts
// fonts.test.ts
test('collects each distinct character of every step, slab and title once', () => { /* … */ });
test('builds one shorthand per face and strips quotes', () => { expect(fontShorthands([{ family: '"Dela Gothic One"', style: 'normal', weight: '400' }])).toEqual(['normal 400 16px "Dela Gothic One"']); });
```

```ts
// contrast.test.ts
test('text tokens keep 4.5:1 against a background pixel at the luminance cap', () => {
  const { text, text2, text3 } = PRESETS.neon.colors;
  for (const token of [text, text2, text3]) expect(contrastOnLuminance(token, 0.02)).toBeGreaterThanOrEqual(4.5);
  expect(contrastOnLuminance(text3, 0.02)).toBeCloseTo(4.6, 1);
});
test('body text rules use --text or --text-2 only', () => { /* every color declaration on body text selectors of layouts.css reads var(--text) or var(--text-2) */ });
```

`contrastOnLuminance(hex, l)` computes the WCAG ratio of the token against a pixel of relative luminance `l`. The test reads the token values from `PRESETS.neon.colors`, so it fails when a token changes. `0.02` is `BACKGROUND_MAX_LUMINANCE` (spec §7.4); Task 11 checks the same ratio after one code value of dithering.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm --filter prismdeck exec vitest run --project unit test/unit/dom test/unit/styles`
Expected: FAIL.

- [ ] **Step 3: Implement the DOM and the styles**

- `renderSlide` inserts step HTML with `innerHTML` (authors are trusted) and builds the glyph SVG with a unique id per call. `lang` comes from `deck.lang`.
- `layouts.css` implements spec §9: keynote (centered hero text; slab tilted below), monolith (hero text top-left; glyph bottom-right beyond the card edge), cover (wordmark with the spectrum), closing (neon ring), body grid (heading column left, content right; list items and blockquotes with a `2px` gradient rule line on the left), `.recap` tiles, `.stage-canvas` rules (steps `inert` stay laid out; `.thumbnail-shelf` hidden from assistive technology), and the one-column layout below 1024×640. Headings use `word-break: auto-phrase` and `text-wrap: balance`. Sizes use `--u`.
- `base.css`: reset, `color-scheme: dark`, `prefers-reduced-motion` shortens UI transitions to `0.01ms`.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `pnpm --filter prismdeck exec vitest run --project unit test/unit/dom test/unit/styles`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/prismdeck/src/runtime/dom packages/prismdeck/src/runtime/styles packages/prismdeck/test/unit/dom packages/prismdeck/test/unit/styles
git commit -m "feat(runtime): render slides with the neon theme and self-hosted fonts"
```

---

### Task 7: Chrome UI, static display and mounting

**Files:**
- Create: `packages/prismdeck/src/runtime/ui/header.ts`, `hud.ts`, `help.ts`, `fullscreen.ts`
- Create: `packages/prismdeck/src/runtime/fallback/static-display.ts`, `notice.ts`, `src/runtime/styles/static.css`
- Create: `packages/prismdeck/src/runtime/index.ts`
- Modify: `packages/prismdeck/tsdown.config.ts` (add the `runtime` entry and the CSS copy)
- Test: `packages/prismdeck/test/unit/ui/header.test.ts`, `hud.test.ts`, `help.test.ts`, `fullscreen.test.ts`; `test/unit/fallback/static-display.test.ts`, `notice.test.ts`; `test/unit/mount.test.ts`

**Interfaces:**
- Consumes: Tasks 2, 5, 6.
- Produces:
  - `mountHeader(root: HTMLElement, options: { deck: DeckData; onVariant: (v: Variant) => void }): { update(view: ViewState): void; element: HTMLElement }`
  - `mountHud(header: HTMLElement, clock: () => number): { toggle(): void; startAt(view: ViewState): void }`; `formatElapsed(ms: number): string` (`m:ss`, `h:mm:ss` from one hour)
  - `mountHelp(root: HTMLElement): { toggle(): void; readonly open: boolean }`
  - `toggleFullscreen(document: Document): Promise<void>`
  - `class StaticDisplay implements Renderer` (mode `'static'`)
  - `showNotice(root: HTMLElement): void`
  - `interface DeckHandle { readonly view: ViewState; go(position: Position): void; setVariant(variant: Variant): void; onViewChange(listener: (view: ViewState) => void): () => void; updateDeck(deck: DeckData): void; dispose(): void }`
  - `mountDeck(options: { deck: DeckData; root: HTMLElement; view?: Window; createCanvasRenderer?: CanvasRendererFactory }): DeckHandle`
  - `type CanvasRendererFactory = (args: { deck: DeckData; root: HTMLElement; view: Window; params: DevParams; fail: (error: unknown) => void }) => Renderer` (Task 14 supplies it; until then `canvas` mode falls back to `StaticDisplay`)

- [ ] **Step 1: Write the failing tests**

```ts
// @vitest-environment happy-dom
// mount.test.ts
test('shows only the notice in an unsupported browser', () => {
  const root = mount({ htmlInCanvas: false });
  expect(root.textContent).toBe(UNSUPPORTED_NOTICE);
  expect(root.querySelector('.page')).toBeNull();
});
test('opens the hash position and writes the hash after each move', async () => { /* location '#/2/2' → view {slide:1, step:1}; ArrowRight → '#/3' */ });
test('Enter on a focused button does not advance', async () => { /* … */ });
test('re-renders on the same slide by id after a deck update', async () => {
  const handle = mountDeck({ deck: deckOf(['a', 'b', 'c']), root, view });
  handle.go({ slide: 1, step: 0 });
  handle.updateDeck(deckOf(['a', 'x', 'b', 'c']));
  expect(handle.view).toMatchObject({ slide: 2, step: 0 });
  expect(view.location.hash).toBe('#/3');
});
test('re-renders at the same index, clamped, when the current slide was removed', async () => {
  const handle = mountDeck({ deck: deckOf(['a', 'b', 'c']), root, view });
  handle.go({ slide: 2, step: 0 });
  handle.updateDeck(deckOf(['a', 'b']));
  expect(handle.view).toMatchObject({ slide: 1, step: 0 });
  expect(view.location.hash).toBe('#/2');
});
test('stores the variant on L and survives a throwing storage', async () => { /* … */ });
```

```ts
// static-display.test.ts
test('renders every step card in one column and scrolls the target into view', async () => { /* scrollIntoView spy called with the card of #/2/2 */ });
```

```ts
// hud.test.ts
test('formats elapsed time', () => { expect(formatElapsed(65_000)).toBe('1:05'); expect(formatElapsed(3_725_000)).toBe('1:02:05'); });
test('starts the clock at the first move away from slide 1 or when first shown', () => { /* … */ });
```

`help.test.ts`: opens on `?`, traps focus, closes on Escape, on its button and on an outside click, and returns focus. `header.test.ts`: one indicator item per slide with its accent gradient; the current item has `aria-current="step"`. `fullscreen.test.ts`: no throw when `requestFullscreen` is undefined. `notice.test.ts`: the notice text equals `UNSUPPORTED_NOTICE`.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm --filter prismdeck exec vitest run --project unit test/unit/ui test/unit/fallback test/unit/mount.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement the UI, the static display and `mountDeck`**

`mountDeck` calls `chooseMode(new URLSearchParams(view.location.search), detectEnvironment(view))`. `unsupported` → `showNotice` only. `static` → `StaticDisplay`. `canvas` → `createCanvasRenderer` wrapped so `fail` replaces it with `StaticDisplay` at the latest requested view; without a factory, `StaticDisplay`. It wires `commandForKey`, `hashchange` and the `Navigator`, and leaves Enter and Space to focused buttons, links and form controls. In the overview, `next` and `prev` request `overviewTarget(command, current, deck)`, and `leaveOverview` (Escape) leaves it. `updateDeck` re-renders at `followSlide(current, oldDeck, newDeck)`.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `pnpm --filter prismdeck exec vitest run --project unit && pnpm --filter prismdeck build`
Expected: PASS; `dist/runtime/index.js` and `dist/runtime/styles/*.css` exist.

- [ ] **Step 5: Commit**

```bash
git add packages/prismdeck
git commit -m "feat(runtime): mount the deck with chrome UI, static display and notice"
```

---

### Task 8: Vite plugin

**Files:**
- Create: `packages/prismdeck/src/vite/index.ts`, `src/vite/virtual.ts`, `src/vite/html.ts`, `src/vite/modules.ts`
- Create: `packages/prismdeck/src/runtime/presenter/index.ts` (exports `mountPresenter` that renders "Presenter screen" until Task 18)
- Create: `packages/prismdeck/test/fixtures/runtime-stub/index.js` (exports `mountDeck` and `mountPresenter` that write `data-mounted` on `document.body`)
- Modify: `packages/prismdeck/tsdown.config.ts` (add the `vite` entry), `src/runtime/index.ts` (re-export `mountPresenter`)
- Test: `packages/prismdeck/test/unit/vite/modules.test.ts`, `html.test.ts`, `build.test.ts`, `hmr.test.ts`

**Interfaces:**
- Consumes: Task 2 `PRESETS`, `presetCss`; Task 4 `compileDeck`, `CompiledDeck`; Task 7 `mountDeck`.
- Produces:
  - `interface PrismdeckPluginOptions { entry?: string; config?: PrismdeckConfig; presenter?: boolean; runtime?: string }` (`runtime` defaults to `'prismdeck/runtime'`; tests pass the stub)
  - `prismdeck(options?: PrismdeckPluginOptions): Plugin[]`
  - `VIRTUAL_IDS: { deck: 'virtual:prismdeck/deck'; notes: 'virtual:prismdeck/notes'; theme: 'virtual:prismdeck/theme.css'; audience: 'virtual:prismdeck/audience'; presenter: 'virtual:prismdeck/presenter' }`; public paths `/@prismdeck/audience`, `/@prismdeck/presenter`
  - `deckModule(compiled: CompiledDeck): string`; `notesModule(compiled: CompiledDeck): string`
  - `audienceHtml(deck: Pick<DeckData, 'title' | 'lang'>): string`; `presenterHtml(deck: Pick<DeckData, 'title' | 'lang'>): string`
  - `themeModule(preset: Preset): string` (the CSS of `presetCss(preset)`, served as `VIRTUAL_IDS.theme`)
  - `styleImports(preset: Preset): readonly string[]` (absolute paths of the runtime CSS and of the preset's `fonts.stylesheets`, resolved with `createRequire(import.meta.url)`)

- [ ] **Step 1: Write the failing tests**

```ts
// modules.test.ts
test('turns asset placeholders into imports', () => {
  const code = deckModule(compiledWith({ assets: [{ placeholder: '__PRISMDECK_ASSET_0__', specifier: './a.png' }] }));
  expect(code).toContain('import __prismdeck_asset_0 from "./a.png";');
  expect(code).not.toContain('"__PRISMDECK_ASSET_0__"');
});
test('keeps notes out of the deck module', () => { expect(deckModule(compiled)).not.toContain('secret note'); });
test('serves the preset tokens as the theme stylesheet and imports its fonts', () => {
  expect(themeModule(PRESETS.neon)).toContain('--ink: #000000;');
  expect(styleImports(PRESETS.neon).some((path) => path.includes('@fontsource/dela-gothic-one'))).toBe(true);
});
```

```ts
// html.test.ts
test('escapes the title and sets lang', () => {
  const html = audienceHtml({ title: '<A&B>', lang: 'ja' });
  expect(html).toContain('<html lang="ja">');
  expect(html).toContain('<title>&lt;A&amp;B&gt;</title>');
  expect(html).toContain('src="/@prismdeck/audience"');
});
```

```ts
// build.test.ts (runs vite build on a temp copy of test/fixtures/basic)
test('builds index.html without presenter or notes by default', async () => {
  const out = await buildFixture({ presenter: false });
  expect(await exists(join(out, 'index.html'))).toBe(true);
  expect(await exists(join(out, 'presenter/index.html'))).toBe(false);
  expect(await grepDir(out, 'Pause after the first step')).toEqual([]);
});
test('builds the presenter and notes with presenter: true', async () => { /* presenter/index.html exists; a chunk contains the note */ });
test('emits relative URLs for base ./ and same-origin font files', async () => { /* index.html has src="./assets/...", no 'http' in any css url() */ });
```

```ts
// hmr.test.ts (createServer in middleware mode)
test('invalidates deck and notes modules when slides.md changes', async () => { /* handleHotUpdate returns both modules */ });
test('keeps the last good deck and reports a compile error', async () => { /* server.ws.send called with type 'error' */ });
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm --filter prismdeck exec vitest run --project unit test/unit/vite`
Expected: FAIL.

- [ ] **Step 3: Implement the plugin**

Spec §5.2 and §5.3: `config` hook sets `base: './'` unless set, `appType: 'mpa'`, and `build.rollupOptions.input`; `configureServer` adds the middleware for `/` and `/presenter/`; `resolveId` maps the virtual ids and the `/@prismdeck/*` paths to `\0`-prefixed ids and resolves the HTML ids; `load` returns modules and HTML; `handleHotUpdate` recompiles on a change of the entry. The audience and presenter entry modules import `VIRTUAL_IDS.theme` and `styleImports(PRESETS[config.preset ?? 'neon'])`. The audience entry module accepts deck updates with `import.meta.hot.accept(VIRTUAL_IDS.deck, …)` and calls `handle.updateDeck`. Compile warnings print through `this.warn` in build and `server.config.logger.warn` in dev.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `pnpm --filter prismdeck exec vitest run --project unit test/unit/vite && pnpm --filter prismdeck build`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/prismdeck
git commit -m "feat(vite): serve and build decks through virtual modules"
```

---

### Task 9: CLI and the sample deck

**Files:**
- Create: `packages/prismdeck/src/cli/index.ts`, `src/cli/commands.ts`, `src/cli/load-config.ts`
- Create: `examples/basic/package.json`, `examples/basic/slides.md`, `examples/basic/deck.config.ts`, `examples/basic/tsconfig.json`, `examples/basic/images/grid.svg`
- Modify: `packages/prismdeck/tsdown.config.ts` (add the `cli` entry), `packages/prismdeck/package.json` (`bin`)
- Test: `packages/prismdeck/test/unit/cli/load-config.test.ts`, `commands.test.ts`, `test/unit/build-output.test.ts`

**Interfaces:**
- Consumes: Task 2 `validateConfig`; Task 8 `prismdeck()`.
- Produces:
  - `loadDeckConfig(root: string): Promise<{ readonly config: PrismdeckConfig; readonly file: string | null; readonly dependencies: readonly string[] }>`
  - `viteConfigFor(command: 'dev' | 'build' | 'preview', options: CliOptions, loaded: LoadedConfig): InlineConfig`
  - `interface CliOptions { entry: string; port?: number; host?: string | boolean; open?: boolean; outDir?: string; base?: string }`
  - `createCli(): CAC` with commands `dev [entry]`, `build [entry]`, `preview [entry]`
  - `PREVIEW_OUT_DIR = 'node_modules/.prismdeck/preview'`; default ports 3030 and 4173

- [ ] **Step 1: Write the failing tests**

```ts
// load-config.test.ts
test('reads deck.config.ts with extension-less imports', async () => { /* temp dir: deck.config.ts imports './colors' → config.background */ });
test('returns an empty config without a file', async () => { expect(await loadDeckConfig(emptyDir)).toEqual({ config: {}, file: null, dependencies: [] }); });
test('rejects a function export with the defineConfig message', async () => { /* … */ });
```

```ts
// commands.test.ts
test('parses the commands and defaults', () => {
  expect(parse(['dev'])).toMatchObject({ command: 'dev', options: { entry: 'slides.md', port: 3030 } });
  expect(parse(['build', 'deck.md', '--out-dir', 'site'])).toMatchObject({ options: { entry: 'deck.md', outDir: 'site', base: './' } });
});
test('preview builds into the preview directory with the presenter on', () => {
  expect(viteConfigFor('preview', opts, loaded).build?.outDir).toMatch(/node_modules\/\.prismdeck\/preview$/);
});
test('prints a missing entry without a stack and exits 1', async () => { /* spawn node dist/cli/index.js build missing.md → exit 1, stderr 'slides file not found: missing.md' */ });
```

```ts
// build-output.test.ts
test('the CLI entry starts with a node shebang and no .d.ts declares globals', async () => {
  expect((await readFile('dist/cli/index.js', 'utf8')).startsWith('#!/usr/bin/env node\n')).toBe(true);
  for (const file of await glob('dist/**/*.d.ts')) expect(await readFile(file, 'utf8')).not.toContain('declare global');
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm --filter prismdeck build; pnpm --filter prismdeck exec vitest run --project unit test/unit/cli test/unit/build-output.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement the CLI and the example**

- `loadDeckConfig` calls `loadConfigFromFile({ command, mode }, 'deck.config.ts', root, 'silent', undefined, 'bundle')` when the file exists, then `validateConfig(result.config, 'deck.config.ts')`.
- `dev` creates the server with `prismdeck({ presenter: true })` and restarts it when a file of `dependencies` changes. Errors (`ConfigError`, `SlidesSyntaxError`, missing entry) print `error.message` and set `process.exitCode = 1`.
- `examples/basic/slides.md`: neutral sample content of 6 slides about a fictional product launch: a cover, four `default` slides (one with `glyph`, one with `slab`, one with two `<!-- step -->` markers and a note, one with a `ts {2-3}` code block and `<img src="./images/grid.svg">`, a relative path so the image works under any base), and an `end` slide with `recap: true`. `deck.config.ts`: `defineConfig({ seed: 2026 })`. `package.json` depends on `"prismdeck": "workspace:*"` and has scripts `dev`, `build`, `preview`.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `pnpm --filter prismdeck build && pnpm --filter prismdeck exec vitest run --project unit && pnpm --filter basic build`
Expected: PASS; `examples/basic/dist/index.html` exists. `pnpm --filter basic dev` serves the deck in the static display (the canvas renderer arrives in Task 14).

- [ ] **Step 5: Commit**

```bash
git add packages/prismdeck examples/basic pnpm-lock.yaml
git commit -m "feat(cli): add dev, build and preview commands and the basic example"
```

---

### Task 10: WebGPU foundation and browser contracts

**Files:**
- Create: `packages/prismdeck/src/runtime/types/html-in-canvas.d.ts`, `webgpu-extras.d.ts`
- Create: `packages/prismdeck/src/runtime/stage/constants.ts`, `backend.ts`, `pass-guard.ts`, `upload-rule.ts`, `texels.ts`, `page-layer.ts`
- Create: `packages/prismdeck/src/runtime/stage/webgpu/device.ts`, `pipelines.ts`, `uniforms.ts`, `textures.ts`, `mips.ts`, `timer.ts`, `common.ts`, `composite.ts`, `backend.ts`
- Create: `packages/prismdeck/src/runtime/stage/webgpu/shaders/fullscreen.wgsl`, `quad.wgsl`, `composite.wgsl`, `mips.wgsl`
- Create: `packages/prismdeck/build/raw-plugin.ts`
- Create: `packages/prismdeck/test/fakes/gpu.ts`, `test/browser/support.ts`, `test/browser/html-in-canvas.browser.test.ts`, `test/browser/webgpu.browser.test.ts`
- Modify: `packages/prismdeck/tsdown.config.ts` (use `rawPlugin()`)
- Test: `packages/prismdeck/test/unit/stage/pass-guard.test.ts`, `upload-rule.test.ts`, `texels.test.ts`, `page-layer.test.ts`, `webgpu-uniforms.test.ts`, `webgpu-pipelines.test.ts`, `webgpu-mips.test.ts`, `webgpu-timer.test.ts`, `webgpu-composite.test.ts`, `webgpu-textures.test.ts`, `webgpu-backend.test.ts`

**Interfaces:**
- Consumes: Task 5 `DRAWABLE`, `ViewState`; Task 6 `renderSlide`, `setStep`, `stepElements`, `heroElement`.
- Produces:
  - Ambient: `HTMLCanvasElement.content`, `onpaint`, `requestPaint()`, `updateElementGeometry(element, options?)`, `getElementTransform(element)`, `getElementImageDefaultSize(element): { width: number; height: number }`; `CanvasPaintEvent.changedElements`; `GPUQueue.drawElementImageToTexture(source: { source: Element }, destination: { texture: GPUTexture; premultipliedAlpha?: boolean }): void`; the missing WebGPU flag values (`GPUTextureUsage`, `GPUBufferUsage`, `GPUShaderStage`, `GPUMapMode`).
  - `constants.ts`: `MAX_DEVICE_PIXEL_RATIO = 2`, `TRANSITION_MAX_PIXEL_RATIO = 1.5`, `CONTEXT_RESTORE_TIMEOUT_MS = 5000`, `BACKGROUND_MAX_LUMINANCE = 0.02`, `BACKGROUND_RESOLUTION_SCALE = 0.5`, `BACKGROUND_ACCENT_MIX_MS = 1200`, `BACKGROUND_STILL_TIME_MS = 6000`, `STEP_GAP = 0.25`, `DECK_PERSPECTIVE = 1.5`, `CARD_BLEED = 0.12`, `THUMBNAIL_SIZE = { width: 960, height: 540 }`, `THUMBNAIL_MIN_SIZE = { width: 240, height: 135 }`, `THUMBNAIL_BUDGET_BYTES = 96 * 2 ** 20`, `CAMERA_NEAR_W = 0.1`, `GEOMETRY_VERSION_ATTRIBUTE = 'data-geometry-version'`
  - `backend.ts`: `interface Target`, `ElementSnapshot`, `ElementTextureStore`, `StageBackend`, `FrameRecorder`, `PassRecorder` (texture type `GPUTexture`); `StageBackend` has `ready: Promise<void>`, `store: ElementTextureStore`, `createTarget(size, options)`, `frame(record: (frame: FrameRecorder) => void): void`, `onLost`, `onError`, `restore(): Promise<boolean>`, `dispose()`; `PassRecorder` has `composite` (works in this task) and `background`, `slab`, `glyph` (Task 11), `cards` (Task 13), `transition` (Task 15) and `effect` (Task 16), which throw `Error('not available')` until their tasks
  - `class PassGuard { readonly inPass: boolean; pass(draw: () => void): void; outside(name: string): void }`
  - `noSnapshotYet(element: Element, error: unknown): boolean`
  - `mipLevels(width: number, height: number): number`
  - `interface TextureExtent { readonly width: number; readonly height: number; readonly u: number; readonly v: number }`; `textureExtent(size: { width: number; height: number }): TextureExtent` (`ceil` storage; `u = width / ceil(width)`)
  - `class PageLayer` (holds one slide's DOM inside the stage canvas, its drawable step elements and hero element; `uploadChanged(changed: readonly Element[]): void`)
  - `requestGpu(canvas: HTMLCanvasElement): Promise<Gpu | null>` (`powerPreference: 'high-performance'`; optional `timestamp-query`); `class Retirement`
  - `GPU_FRAME_MEASURE = 'prismdeck-gpu-frame'`; `frameGpuTime(timestamps: BigUint64Array, passes: number): { readonly ms: number } | null`; `class GpuTimer`
  - `createWebgpuBackend(canvas: HTMLCanvasElement, options: { onLost: () => void; onError: (error: unknown) => void }): Promise<StageBackend | null>`
  - `test/fakes/gpu.ts`: `GPU_GLOBALS`, `fakeGpu(): { gpu: Gpu; calls: FakeCalls }`
  - `test/browser/support.ts`: `requireAdapter(): Promise<GPUAdapter>` that calls `ctx.skip()` when `navigator.gpu?.requestAdapter()` resolves `null`

- [ ] **Step 1: Write the failing tests**

```ts
// upload-rule.test.ts
test('an InvalidStateError on a drawable element means no snapshot yet', () => {
  const el = drawableElement();
  expect(noSnapshotYet(el, new DOMException('No cached paint record for element.', 'InvalidStateError'))).toBe(true);
  expect(noSnapshotYet(plainElement(), new DOMException('x', 'InvalidStateError'))).toBe(false);
  expect(noSnapshotYet(el, new TypeError('x'))).toBe(false);
});
```

```ts
// texels.test.ts / page-layer.test.ts
test('stores ceil texels and samples size / ceil', () => {
  expect(textureExtent({ width: 200.296875, height: 100.296875 })).toEqual({ width: 201, height: 101, u: 200.296875 / 201, v: 100.296875 / 101 });
});
test('mip levels down to 1x1', () => { expect(mipLevels(1920, 1080)).toBe(11); expect(mipLevels(1, 1)).toBe(1); });
```

```ts
// pass-guard.test.ts
test('throws on a nested pass and on outside-only calls inside a pass', () => { /* … */ });
```

```ts
// webgpu-uniforms.test.ts
test('pushes each block at the next 256-byte aligned offset and restarts per frame', () => { /* fake device with minUniformBufferOffsetAlignment 256 */ });
```

```ts
// webgpu-timer.test.ts
test('reports first begin to last end and rejects unwritten or backward timestamps', () => {
  expect(frameGpuTime(new BigUint64Array([1_000_000n, 2_000_000n, 2_500_000n, 4_000_000n]), 2)).toEqual({ ms: 3 });
  expect(frameGpuTime(new BigUint64Array([0n, 2n, 3n, 4n]), 2)).toBeNull();
  expect(frameGpuTime(new BigUint64Array([5n, 4n, 6n, 7n]), 2)).toBeNull();
});
```

```ts
// webgpu-backend.test.ts (fake GPU)
test('builds the still-frame pipelines before ready resolves', async () => { /* … */ });
test('a lost device stops drawing, calls onLost, and restore() configures a new device', async () => { /* … */ });
test('dispose destroys the device in a separate task', async () => { /* setTimeout spy */ });
```

```ts
// test/browser/html-in-canvas.browser.test.ts (tier 2; 8 tests)
test('content reads back drawable', () => { /* canvas.setAttribute('content','drawable'); canvas.content === 'drawable' */ });
test('HTMLCanvasElement has the measured members', () => { /* requestPaint, updateElementGeometry, getElementTransform, getElementImageDefaultSize, onpaint */ });
test('getElementImageDefaultSize throws InvalidStateError before the first paint', async () => { /* … */ });
test('a nested drawable is left out of the outer snapshot', async ({ skip }) => { /* requireAdapter; read back texels */ });
test('requestPaint fires paint with empty changedElements when nothing changed', async () => { /* … */ });
test('the geometry attribute bump does not fire paint', async () => { /* no paint within 1000 ms */ });
test('hit testing reaches a moved child after updateElementGeometry and the attribute bump', async () => { /* elementFromPoint at the drawn position */ });
test('canvasTransform maps element CSS px to canvas CSS px', async () => { /* backing store 2x */ });
```

```ts
// test/browser/webgpu.browser.test.ts (tier 2; 5 tests)
test('an adapter and a device are available', async () => { /* requireAdapter */ });
test('GPUQueue.prototype.drawElementImageToTexture exists', () => { /* … */ });
test('drawElementImageToTexture writes round(c*a/255) with premultipliedAlpha', async () => { /* copyTextureToBuffer */ });
test('drawElementImageToTexture throws TypeError for an element without drawable', async () => { /* … */ });
test('device.destroy() inside paint does not crash', async () => { /* device.lost resolves 'destroyed' */ });
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm --filter prismdeck exec vitest run --project unit test/unit/stage && pnpm --filter prismdeck test:browser`
Expected: FAIL.

- [ ] **Step 3: Implement the foundation**

- Pipelines build with `createRenderPipelineAsync` and are looked up by program × blend × format × depth; a draw whose pipeline is not built draws nothing.
- Uniforms go into one ring buffer per device, at aligned offsets with dynamic offsets; a frame restarts at offset 0.
- Targets hold their top in row 0. Mip chains are drawn level by level with a linear downsample.
- `PageLayer` uploads with `drawElementImageToTexture({ source }, { texture, premultipliedAlpha: true })` into `rgba8unorm` textures of `textureExtent` size and applies `noSnapshotYet`.
- `raw-plugin.ts`: a Rolldown plugin whose `load` hook returns `export default <JSON string>` for ids ending in `.wgsl?raw`.
- Every comment states behavior and its platform note (spec §7.7) on its own terms.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `pnpm --filter prismdeck exec vitest run --project unit test/unit/stage && pnpm --filter prismdeck test:browser && pnpm --filter prismdeck build`
Expected: PASS on a Mac with Chrome 158; GPU tests report "skipped" where no adapter exists.

- [ ] **Step 5: Commit**

```bash
git add packages/prismdeck
git commit -m "feat(stage): add the WebGPU backend foundation and Chrome contract tests"
```

---

### Task 11: Background and hero effects

**Files:**
- Create: `packages/prismdeck/src/runtime/stage/color.ts`, `accent-uniforms.ts`, `background-motion.ts`, `background-variant.ts`, `hero-effects.ts`
- Create: `packages/prismdeck/src/runtime/stage/webgpu/background.ts`, `hero.ts`
- Create: `packages/prismdeck/src/runtime/stage/webgpu/shaders/bg-common.wgsl`, `bg-aurora.wgsl`, `bg-nebula.wgsl`, `bg-bokeh.wgsl`, `hero-slab.wgsl`, `hero-glyph.wgsl`, `glyph-field.wgsl`
- Modify: `packages/prismdeck/src/runtime/stage/webgpu/backend.ts` (`PassRecorder.background`, `slab`, `glyph`)
- Test: `packages/prismdeck/test/unit/stage/color.test.ts`, `accent-uniforms.test.ts`, `background-motion.test.ts`, `hero-effects.test.ts`, `webgpu-background.test.ts`, `webgpu-hero.test.ts`

**Interfaces:**
- Consumes: Task 10 backend, pipelines, uniforms; Task 4 `SPECTRUM`.
- Produces:
  - `type Vec3 = readonly [number, number, number]`; `hexToSrgb(hex: string): Vec3`; `hexToLinear(hex: string): Vec3`; `luminance(linear: Vec3): number`; `contrastRatio(a: Vec3, b: Vec3): number`
  - `interface AccentUniforms { readonly colorA: Vec3; readonly colorB: Vec3; readonly spectrumMix: number }`; `accentUniforms(accent: AccentPair, spectrum: boolean): AccentUniforms`; `mixAccentUniforms(from: AccentUniforms, to: AccentUniforms, t: number): AccentUniforms`
  - `interface PointerPosition { readonly x: number; readonly y: number }`; `CENTER`; `backgroundBufferSize(cssWidth: number, cssHeight: number, dpr: number): { width: number; height: number }`; `class BackgroundMotion`
  - `parseBackgroundVariant(params: URLSearchParams, fallback: BackgroundId): BackgroundId`
  - Slab constants `SLAB_REST_TILT_X_DEG = 26`, `SLAB_REST_TILT_Z_DEG = -3.5`, `SLAB_MAX_TILT_DEG = { x: 6, y: 9 }`, `SLAB_PERSPECTIVE_U = 110`, `SLAB_GLOW_U = 3.4`; `slabPose(pointer: PointerPosition): { x: number; y: number }`; `neonFlicker(msSinceEntry: number): number`; `interface SlabFrame`, `interface GlyphFrame`
  - `class BackgroundPass` (WebGPU), `class HeroPass` (WebGPU)

- [ ] **Step 1: Write the failing tests**

```ts
test('the background cap keeps --text-2 and --text-3 at 4.5:1 after one code value of dithering', () => {
  const brightest = capPixel(BACKGROUND_MAX_LUMINANCE, 1 / 255);
  expect(contrastRatio(hexToLinear('#8e8e93'), brightest)).toBeGreaterThanOrEqual(4.5);
});
test('accent uniforms have unit luminance and mix linearly', () => { /* luminance(colorA) ≈ 1 */ });
test('the buffer is half the device resolution with the ratio capped at 2', () => { expect(backgroundBufferSize(1920, 1080, 3)).toEqual({ width: 1920, height: 1080 }); });
test('an unknown ?bg= value falls back', () => { expect(parseBackgroundVariant(new URLSearchParams('bg=x'), 'aurora')).toBe('aurora'); });
test('the slab turns at most 6 and 9 degrees toward the pointer', () => { expect(slabPose({ x: 1, y: 0 })).toEqual({ x: 6, y: 9 }); });
test('the glyph flicker settles to 1', () => { expect(neonFlicker(10_000)).toBe(1); });
test('the background pass draws only into an ldr target and writes its frame block to the ring', () => { /* fake GPU */ });
test('the glyph distance field runs once per upload, not per frame', () => { /* fake GPU call counts */ });
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm --filter prismdeck exec vitest run --project unit test/unit/stage`
Expected: FAIL for the new files.

- [ ] **Step 3: Implement the background and the hero effects**

Spec §7.4 items 1 and 2. The WGSL variants: `aurora` (domain-warped noise, two bands), `nebula` (fbm with twinkling points), `bokeh` (drifting blurred lights with pointer parallax). Each multiplies by the luminance cap. A still frame uses `BACKGROUND_STILL_TIME_MS`.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `pnpm --filter prismdeck exec vitest run --project unit test/unit/stage`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/prismdeck
git commit -m "feat(stage): draw the animated backgrounds and the hero effects"
```

---

### Task 12: Space math, arrangements and flights

**Files:**
- Create: `packages/prismdeck/src/runtime/stage/space/math.ts`, `arrangement.ts`, `flights.ts`
- Test: `packages/prismdeck/test/unit/space/math.test.ts`, `arrangement.test.ts`, `flights.test.ts`

**Interfaces:**
- Consumes: Task 10 constants; Task 5 move ids and durations.
- Produces:
  - `math.ts`: `type Vec3`, `type Mat4`, `interface Pose { readonly position: Vec3; readonly rotation: Vec3; readonly scale: number }`, `multiply`, `perspective`, `rotationX`, `rotationY`, `rotationZ`, `translation`, `projectPoint`, `lerpPose`, `DEGREE`
  - `arrangement.ts`: `interface CssSize { readonly width: number; readonly height: number }`; `interface DeckSpace { readonly cards: readonly (readonly Pose[])[]; readonly overview: Pose }` (`cards[slide][step]`); `arrange(id: SpaceId, slides: readonly Pick<SlideData, 'layout' | 'steps'>[], stage: CssSize): DeckSpace` (places every step card of every slide; slides spaced by their stack heights; the overview pose fits every card); `deckPerspectivePx(stage: CssSize): number`
  - `flights.ts`: `type FlightId = 'swoop'`; `smootherstep(t: number): number`; `flightEnergy(t: number): number`; `grandTourEnergy(t: number): number`; `cameraAt(move: PageMoveId | FixedMoveId, from: Pose, to: Pose, t: number, seed: number, overview: Pose): Pose`; `moveEnergy(move, t): number`; `liveEnds(move): { readonly from: boolean; readonly to: boolean }`; `drawsOtherCards(move): boolean`; `interface CardFaces`; `cardFlipFaces(card: Pose, t: number, stage: CssSize): CardFaces`

- [ ] **Step 1: Write the failing tests**

```ts
// arrangement.test.ts
test.each([1, 2, 5, 11, 30, 60])('no card overlaps another at rest with %i slides of 1 to 4 steps', (n) => {
  for (const id of ['constellation', 'helix', 'ring'] as const)
    for (const steps of [[1], [4], [1, 2, 3, 4]]) // every slide 1 step, every slide 4 steps, 1 to 4 steps in turn
      for (const aspect of [0.5, 16 / 9, 2.9]) expect(overlaps(arrange(id, deckOf(n, steps), stage(aspect)))).toEqual([]);
});
test('step cards sit STEP_GAP stage heights below the previous card in its frame', () => { /* … */ });
test('slides are spaced by the heights of their stacks', () => { /* a 4-step slide pushes its neighbors further than a 1-step slide; s + (s - 1) * STEP_GAP */ });
test('the overview fits every card of every stack', () => { /* 60 slides of 4 steps: every projected corner of every card lies inside the stage */ });
test('the overview shows every card at 13% or more on 16:9 for 11 slides of one step', () => { /* projected area ratio */ });
test('cover takes the start position and end the last position', () => { /* … */ });
```

```ts
// flights.test.ts
test('every move starts and ends exactly on its poses', () => {
  for (const move of [...PAGE_MOVE_IDS, ...FIXED_MOVE_IDS]) {
    expect(cameraAt(move, a, b, 0, 0.3, ov)).toEqual(a);
    expect(cameraAt(move, a, b, 1, 0.3, ov)).toEqual(b);
  }
});
test('energy is 0 at both ends', () => { /* moveEnergy(m,0) === 0 && moveEnergy(m,1) === 0 */ });
test('screen-space moves hold the camera and draw no other cards', () => { /* cameraAt('neon-burn', a, b, 0.5) equals a; drawsOtherCards false */ });
test('swoop keeps both live cards in front of the near plane', () => { /* projected corners w >= CAMERA_NEAR_W for t in 0..1 */ });
test('the card flip never shows a mirrored face', () => { /* cardFlipFaces: the facing side's determinant > 0 for all t */ });
test('grand-tour holds the overview pose between its out and in phases', () => { /* … */ });
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm --filter prismdeck exec vitest run --project unit test/unit/space`
Expected: FAIL.

- [ ] **Step 3: Implement the space modules**

Spec §7.5 and §7.6. World units are CSS px of the stage; poses come from data in stage heights and degrees. The `swoop` arc pulls out toward the overview while it looks at the card it leaves, crosses, and pushes in. Each arrangement places a slide's whole stack (spec §7.5, D23): a stack of s cards is s + (s − 1) × `STEP_GAP` stage heights tall, and the spacing between slides grows with the stacks' heights. Constellation snakes over two rows and folds in depth; helix rises one turn step per slide; ring grows its radius with the `default` slide count and the stack widths so neighbors do not overlap.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `pnpm --filter prismdeck exec vitest run --project unit test/unit/space`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/prismdeck/src/runtime/stage/space packages/prismdeck/test/unit/space
git commit -m "feat(stage): place slides in space and choreograph the camera moves"
```

---

### Task 13: Flight controller, cards and thumbnails

**Files:**
- Create: `packages/prismdeck/src/runtime/stage/space/flight-controller.ts`, `card-pass.ts`, `studio.ts`, `thumbnails.ts`
- Create: `packages/prismdeck/src/runtime/stage/webgpu/cards.ts`, `shaders/card.wgsl`, `card-bleed.wgsl`, `card-layer.wgsl`, `card-mask.wgsl`
- Modify: `packages/prismdeck/src/runtime/stage/webgpu/backend.ts` (`PassRecorder.cards`, `FrameRecorder.fadeBleed`)
- Test: `packages/prismdeck/test/unit/space/flight-controller.test.ts`, `card-pass.test.ts`, `thumbnails.test.ts`, `studio.test.ts`; `test/unit/stage/webgpu-cards.test.ts`

**Interfaces:**
- Consumes: Task 12; Task 10 backend and constants; Task 5 `Position`, picker and `DevParams`.
- Produces:
  - `interface TexelSize { readonly width: number; readonly height: number }`; `transitionFrameSize(backing: TexelSize, css: CssSize): TexelSize`
  - `interface PageMovePick { readonly move: PageMoveId; readonly seed: number }`; `class FlightController { constructor(options: FlightControllerOptions); pickPage(destination: SlideData): PageMovePick; start(move: PageMoveId | FixedMoveId, from: Pose, to: Pose, pick?: PageMovePick): void; frame(now: number): { readonly camera: Pose; readonly energy: number; readonly t: number } | null; readonly running: boolean; finish(): void; onEnd(listener: () => void): void }` (`?freeze=` holds `t`; `?transition=` forces the move)
  - `card-pass.ts`: `interface CardFrame`, `interface CardDraw`, `cardFrame(stage: CssSize, density: number): CardFrame`, `CARD_BACK_RGB`, `CARD_BACK_ALPHA`, `CARD_BACK_RIM_RGB`, `CARD_BACK_RIM_ALPHA`
  - `thumbnails.ts`: `thumbnailStageSize(css: CssSize, cardCount: number): TexelSize` (`cardCount` counts every step card of every slide); `thumbnailBytes(size: TexelSize): number` (with the bleed and the mip chain); `captureOrder(deck: DeckSpace, from: Pose): readonly Position[]`; `class Thumbnails`; the canvas attribute `data-thumbnails="<done>/<total>"`
  - `studio.ts`: `studioOf(backend: StageBackend): ThumbnailStudio`
  - `class CardsPass` (WebGPU)

- [ ] **Step 1: Write the failing tests**

```ts
// thumbnails.test.ts
test('fits the stage into 960x540 while the budget allows', () => { expect(thumbnailStageSize({ width: 1920, height: 1080 }, 20)).toEqual({ width: 960, height: 540 }); });
test('scales by sqrt(budget / needed) above 96 MB and stops at 240x135', () => {
  const s = thumbnailStageSize({ width: 1920, height: 1080 }, 60);
  expect(s.width).toBeLessThan(960);
  expect(thumbnailStageSize({ width: 1920, height: 1080 }, 1000)).toEqual({ width: 240, height: 135 });
});
test('every card of 60 slides with 4 steps each gets a thumbnail within the budget', () => {
  const size = thumbnailStageSize({ width: 1920, height: 1080 }, 240);
  expect(thumbnailBytes(size) * 240).toBeLessThanOrEqual(THUMBNAIL_BUDGET_BYTES);
});
test('captures the nearest cards first, step cards included', () => { /* captureOrder lists every { slide, step } once */ });
```

```ts
// flight-controller.test.ts
test('freeze holds every move at the given progress', () => { /* … */ });
test('?transition= forces the page move but never the fixed moves', () => { /* … */ });
test('finish() ends at the destination and fires onEnd once', () => { /* … */ });
```

```ts
// webgpu-cards.test.ts
test('draws allocate no arrays', () => {
  const pass = new CardsPass(fakeGpu().gpu, pipelines, ring);
  const spy = vi.spyOn(Array.prototype, 'concat'); const from = vi.spyOn(Array, 'from');
  pass.draw(recorder, backCardDraw); pass.draw(recorder, backCardDraw);
  expect(spy).not.toHaveBeenCalled(); expect(from).not.toHaveBeenCalled();
  expect(ring.pushes[0]).toEqual(ring.pushes[1]);
});
test('a card seen from behind draws the back plate, never its page', () => { /* … */ });
```

`card-pass.test.ts`: the face is drawn over the stage rectangle grown by `CARD_BLEED`; a corner with w below `CAMERA_NEAR_W` hides the card. `studio.test.ts`: frees each thumbnail target when the stage is disposed.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm --filter prismdeck exec vitest run --project unit test/unit/space test/unit/stage/webgpu-cards.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement the modules**

Card uniform blocks write constants (plate and rim colors) once into preallocated `Float32Array`s at construction, and per draw only the changing members, so a draw allocates nothing. Thumbnails capture from a copy of the slide on an inert `.thumbnail-shelf` inside the stage canvas, one card at a time and one thumbnail per step card, after the deck's fonts are prefetched. `pickPage` calls `picker.pick()` for a `random` destination and `picker.record(move)` for a page move set by the destination's `effect` or `?transition=`; fixed moves, `grand-tour` included, never reach the picker (spec §7.6, D27).

- [ ] **Step 4: Run the tests to verify they pass**

Run: `pnpm --filter prismdeck exec vitest run --project unit test/unit/space test/unit/stage`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/prismdeck
git commit -m "feat(stage): fly the camera between cards and draw thumbnails"
```

---

### Task 14: Canvas renderer

**Files:**
- Create: `packages/prismdeck/src/runtime/stage/canvas-renderer.ts`, `failover-renderer.ts`
- Modify: `packages/prismdeck/src/runtime/index.ts` (pass `createCanvasRenderer` by default)
- Test: `packages/prismdeck/test/unit/stage/canvas-renderer.test.ts`, `failover-renderer.test.ts`, `backing-store.test.ts`

**Interfaces:**
- Consumes: Tasks 5, 6, 10, 11, 12, 13.
- Produces:
  - `class CanvasRenderer implements Renderer` (mode `'canvas'`); `createCanvasRenderer: CanvasRendererFactory`
  - `backingStoreSize(css: CssSize, devicePixelContentBox: TexelSize | null, dpr: number): TexelSize` (ratio capped at `MAX_DEVICE_PIXEL_RATIO`)
  - `class FallbackRequested extends Error`; `class FailoverRenderer implements Renderer { constructor(options: { primary: (fail: (error: unknown) => void) => Renderer; fallback: () => Renderer }) }`
  - Canvas attributes for tests: `data-transition` (the running move id), `data-last-transition`, `data-geometry-version`, `data-thumbnails`
  - Stage `fixed` mode: canvas CSS size 1920×1080 scaled to fit with letterboxing

- [ ] **Step 1: Write the failing tests**

```ts
// @vitest-environment happy-dom
// canvas-renderer.test.ts (fake backend and fake paint events)
test('the first slide shows after its elements are painted, uploaded and fonts are ready', async () => { /* … */ });
test('uploads only on paint and bumps data-geometry-version after updateElementGeometry', async () => { /* … */ });
test('repeats requestPaint until a paint has no changed elements', async () => { /* … */ });
test('a step change flies step-descend; a variant change flies card-flip; a move into an end slide flies grand-tour', async () => { /* … */ });
test('leaving the overview toward a neighbor slide flies overview-leave to that card', async () => { /* setOverview(true); setOverview(false, view(3)) → data-last-transition 'overview-leave'; last frame shows view(3) */ });
test('a hidden document ends the running move at its destination', async () => {
  const r = await mounted(); const done = r.show(view(2), 'page');
  setHidden(true);
  await done;
  expect(canvas.getAttribute('data-transition')).toBeNull();
  expect(lastFrameView()).toEqual(view(2));
});
test('afterNextFrame resolves without waiting when the document is hidden', async () => {
  setHidden(true);
  await expect(withTimeout(r.afterNextFrameForTest(), 10)).resolves.toBeUndefined();
  expect(canvas.requestPaint).not.toHaveBeenCalled();
});
test('a lost device that is not restored within 5000 ms of visible time fails over', async () => { /* fake timers */ });
test('a viewport below 1024x640 requests the fallback', async () => { /* FallbackRequested */ });
test('the fixed stage scales a 1920x1080 canvas into the viewport with letterboxing', () => { /* … */ });
```

```ts
// failover-renderer.test.ts
test('switches to the fallback for good and shows the latest requested view', async () => { /* … */ });
test('a FallbackRequested switch is not reported as an error', async () => { /* … */ });
```

`backing-store.test.ts`: `backingStoreSize({1920,1080}, {3840,2160}, 2)` → 3840×2160; ratio 3 → capped at 2.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm --filter prismdeck exec vitest run --project unit test/unit/stage/canvas-renderer.test.ts test/unit/stage/failover-renderer.test.ts test/unit/stage/backing-store.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement the renderer**

Frame order of spec §7.4; rest frames draw only the background, the hero effect and the page layer. `paint` handlers upload, set geometry and bump `data-geometry-version`, then draw synchronously. `afterNextFrame()` returns at once when painting cannot happen (disposed or hidden document); otherwise it calls `requestPaint()`, waits for the next `paint` or a timeout, then a task. A hidden document finishes the running move. After the first slide shows, `prefetchFonts(document.fonts, deckCharacters(deck))` runs, then thumbnails capture. Page moves pick through `FlightController.pickPage`, which uses the destination slide's `effect`. The six screen-space moves and `particles` fly `swoop` with the camera only until Tasks 15 and 16 add their drawing.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `pnpm --filter prismdeck exec vitest run --project unit && pnpm --filter prismdeck build && pnpm --filter basic build`
Expected: PASS. `pnpm --filter basic dev` in Chrome 158 shows the spatial deck with camera flights.

- [ ] **Step 5: Commit**

```bash
git add packages/prismdeck
git commit -m "feat(stage): render the deck through HTML in Canvas and WebGPU"
```

---

### Task 15: Screen-space transitions

**Files:**
- Create: `packages/prismdeck/src/runtime/effects/transitions/transition.ts`
- Create: `packages/prismdeck/src/runtime/effects/transitions/shaders/transition-head.wgsl`, `neon-burn.wgsl`, `pixel-disintegrate.wgsl`, `glitch-slit.wgsl`, `page-curl.wgsl`, `liquid-ripple.wgsl`, `scanline-wipe.wgsl`
- Modify: `packages/prismdeck/src/runtime/stage/webgpu/backend.ts` (`PassRecorder.transition`), `src/runtime/stage/canvas-renderer.ts` (draw both views into two targets each frame)
- Test: `packages/prismdeck/test/unit/effects/transition.test.ts`

**Interfaces:**
- Consumes: Tasks 10, 11, 14.
- Produces:
  - `type ScreenTransitionId = Exclude<PageMoveId, 'particles'>`
  - `transitionSource(body: string): string` (head + body + entry)
  - `transitionUniforms(id: ScreenTransitionId, progress: number, colors: SideColors, seed: number, size: TexelSize): Float32Array`
  - `class TransitionPass { build(): Promise<void>; ready(id: ScreenTransitionId): boolean; prepare(from: GPUTexture, to: GPUTexture): void; draw(pass: GPURenderPassEncoder, id: ScreenTransitionId, uniforms: Float32Array): void }`

- [ ] **Step 1: Write the failing tests**

```ts
test('every transition body defines fn transition(uv: vec2f) -> vec4f', () => { /* regex over the 6 shader strings */ });
test('progress 0 shows the departing view and 1 the destination view', () => { /* uniforms carry progress; WGSL head clamps; CPU reference of the head's mix(…, edge) at 0 and 1 */ });
test('a move whose pipeline is not built flies the swoop camera instead', () => { /* ready() false → renderer uses swoop */ });
test('preparing a move makes the bind group once; frames create no GPU objects', () => { /* fake GPU counts */ });
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm --filter prismdeck exec vitest run --project unit test/unit/effects/transition.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement the transitions**

Spec §7.6: the camera holds; each frame draws the departing and the destination views, each over the live background, into two targets of `transitionFrameSize`, then the transition shader mixes them onto the canvas; at the end the stage shows the destination card. Glow colors come from the two slides' accents. Pipelines build after the still-frame pipelines.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `pnpm --filter prismdeck exec vitest run --project unit && pnpm --filter prismdeck test:browser`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/prismdeck
git commit -m "feat(effects): add the six screen-space transitions"
```

---

### Task 16: Particles effect

**Files:**
- Create: `packages/prismdeck/src/runtime/effects/matter/effect.ts`, `host.ts`, `layer.ts`, `matter-gpu.ts`, `cells.ts`, `particle-cells.ts`, `schedule.ts`, `particles.ts`
- Create: `packages/prismdeck/src/runtime/effects/matter/shaders/matter-block.wgsl`, `matter-common.wgsl`, `glow.wgsl`, `particles-prepare.wgsl`, `particles-simulate.wgsl`, `particles-draw.wgsl`, `layer-composite.wgsl`
- Modify: `packages/prismdeck/src/runtime/stage/webgpu/backend.ts` (`PassRecorder.effect`, `FrameRecorder.effect`), `src/runtime/stage/webgpu/cards.ts` (cell mask), `src/runtime/stage/canvas-renderer.ts`
- Test: `packages/prismdeck/test/unit/effects/cells.test.ts`, `particle-cells.test.ts`, `schedule.test.ts`, `layer.test.ts`, `host.test.ts`, `particles.test.ts`; `test/browser/particles.browser.test.ts`

**Interfaces:**
- Consumes: Tasks 10, 12, 13, 14.
- Produces:
  - `interface MatterEffect { readonly id: 'particles'; readonly uses: { readonly environment: false; readonly edgeAa: false }; prepare(state: EffectState): void; simulate(encoder: GPUCommandEncoder, t: number): void; draw(pass: GPURenderPassEncoder, t: number): void; dispose(): void }`
  - `CELL_MAP_FORMAT`; `LAYER_COLOR_FORMAT = 'rgba16float'`; `LAYER_DEPTH_FORMAT = 'depth24plus'`; `TONE_KNEE = 0.8`; `TONE_CAP = 1`; `effectLayerSize(frame: CardFrame): TexelSize`
  - `MAX_PARTICLES = 200_000`; `PARTICLE_CELL_CSS_PX = 2`; `PARTICLES_TOTAL_STEPS = 120`; `DEPART_SPAN = 0.34`; `ARRIVE_FIRST = 0.66`; `ARRIVE_SPAN = 0.34`; `PARTICLES_MARK = 'prismdeck-effect-particles'`
  - `cellTimes(grid: CellGrid, seed: number): CellTimes` (CPU reference equal to the WGSL)
  - `stepsAt(t: number, total: number): number`; `targetWeight(t: number): number`; `toneWeight(t: number): number` (0 at both ends)
  - `class GpuEffectHost implements EffectHost` (one effect at a time; allocates the layer when a move is prepared)

- [ ] **Step 1: Write the failing tests**

```ts
test('cell times are valid and ordered: every cell departs in [0, 0.34] and arrives in [0.66, 1]', () => { /* … */ });
test('the cell hash uses integer lattice math', () => { /* identical results for coordinates near 20,000 */ });
test('the particle count does not depend on the device pixel ratio and caps at 200,000', () => { /* … */ });
test('the simulation advances in fixed steps tied to progress', () => { expect(stepsAt(0.5, 120)).toBe(60); expect(stepsAt(1, 120)).toBe(120); });
test('the tone weight is 0 at both ends', () => { expect(toneWeight(0)).toBe(0); expect(toneWeight(1)).toBe(0); });
test('the layer at 1920x1080 and ratio 2 takes 2880x1620 and 56 MB in all', () => { /* bytes */ });
test('the host allocates the layer when the move is prepared, not in its first frame', () => { /* fake GPU */ });
```

```ts
// particles.browser.test.ts (tier 2; skips without an adapter)
test('GPU cell times match the CPU reference within 1e-5', async ({ skip }) => { /* read back the cell map */ });
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm --filter prismdeck exec vitest run --project unit test/unit/effects`
Expected: FAIL.

- [ ] **Step 3: Implement the effect**

Spec §7.4 item 5 and §7.6: one cell per 2 CSS px of the card target; the departing card hides departed cells and the destination card shows arrived cells through the cell map; particles glow additively without depth writes; the layer composites once among the cards by depth with the tone cap; the move flies the `swoop` camera; `?freeze=` and `?seed=` reproduce a frame. User Timing mark `PARTICLES_MARK` carries the particle count.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `pnpm --filter prismdeck exec vitest run --project unit && pnpm --filter prismdeck test:browser && pnpm --filter basic build`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/prismdeck
git commit -m "feat(effects): add the particles page move"
```

---

### Task 17: Checkpoint 1 — the spatial deck in the browser

No code unless the review finds defects. The maintainer checks the deck by eye; the task stops here until the maintainer approves.

**Files:**
- Create: `docs/notes/checkpoint-1.md` (measured numbers and the outcome of each check)

- [ ] **Step 1: Build and serve the example**

Run: `pnpm build && pnpm --filter basic preview`
Expected: the CLI prints the local URL on port 4173.

- [ ] **Step 2: Check the deck in Chrome 158 on an Apple Silicon Mac**

Open the URL and check, at device pixel ratio 1 (external display) and 2 (built-in display):

1. The deck opens on the cover with the `aurora` background and the header.
2. `?transition=particles`: → shows pixels flying as particles and assembling on the next card; both ends show no flicker.
3. `?transition=<each of the six screen-space ids>`: each transition plays and ends on the destination card.
4. Without `?transition=`: ten consecutive → presses never repeat a move.
5. A slide with `<!-- step -->`: → descends to the next card; ← returns.
6. `L` flips the card to the other variant without mirrored text; `O` shows the overview with every step card; ← and → leave it to the previous or next slide and the hash follows; `O` and Escape return to the slide it was entered from.
7. The slide text at rest matches the slide DOM rendered at the same stage size outside the canvas in position and sharpness; the slab and the glyph are decorative and not compared. Task 20 automates the comparison.

- [ ] **Step 3: Measure**

In DevTools, record a Performance trace over one `particles` move and read `performance.getEntriesByName('prismdeck-gpu-frame')` at rest. Expected: no frame interval above 20 ms during the move; GPU p95 at rest of 12 ms or less at ratio 1 and 14 ms or less at ratio 2. Write the numbers into `docs/notes/checkpoint-1.md`.

- [ ] **Step 4: Commit the notes**

```bash
git add docs/notes/checkpoint-1.md
git commit -m "docs: record checkpoint 1 measurements"
```

---

### Task 18: Presenter

**Files:**
- Create: `packages/prismdeck/src/runtime/presenter/channel.ts`, `screens.ts`, `presenter.ts`, `src/runtime/styles/presenter.css`
- Modify: `packages/prismdeck/src/runtime/presenter/index.ts`, `src/runtime/index.ts` (audience side of the sync and the full-screen overlay)
- Test: `packages/prismdeck/test/unit/presenter/channel.test.ts`, `screens.test.ts`, `presenter.test.ts`, `audience-sync.test.ts`

**Interfaces:**
- Consumes: Tasks 5, 6, 7 (`DeckHandle`, `formatElapsed`), Task 8 (notes module, presenter entry).
- Produces:
  - `type SyncMessage = { type: 'position'; from: string; position: Position } | { type: 'variant'; from: string; variant: Variant } | { type: 'hello'; from: string }`
  - `channelName(title: string, basePath: string): string` (`prismdeck:<title>:<basePath>`)
  - `class DeckChannel { constructor(name: string, factory?: (name: string) => BroadcastChannel); readonly id: string; post(message: DistributiveOmit<SyncMessage, 'from'>): void; onMessage(listener: (message: SyncMessage) => void): () => void; close(): void }`
  - `parseSyncMessage(data: unknown): SyncMessage | null`
  - `pickAudienceScreen(details: { readonly screens: readonly ScreenDetailed[]; readonly currentScreen: ScreenDetailed }): ScreenDetailed | null`
  - `openAudienceWindow(view: Window, url: string): Promise<Window | null>`
  - `AUDIENCE_WINDOW_NAME = 'prismdeck-audience'`; `FULLSCREEN_PROMPT = 'Click to enter full screen'`
  - `mountPresenter(options: { deck: DeckData; notes: NotesData; root: HTMLElement; view?: Window }): { dispose(): void }`

- [ ] **Step 1: Write the failing tests**

```ts
// channel.test.ts (in-memory BroadcastChannel fake)
test('ignores its own messages', () => { /* … */ });
test('ignores messages from another deck channel and malformed messages', () => {
  const a = new DeckChannel(channelName('Deck A', '/'), fakeFactory); const b = new DeckChannel(channelName('Deck B', '/'), fakeFactory);
  const seen: SyncMessage[] = []; a.onMessage((m) => seen.push(m));
  b.post({ type: 'position', position: { slide: 2, step: 0 } });
  rawPost(channelName('Deck A', '/'), { type: 'position', position: 'x' });
  rawPost(channelName('Deck A', '/'), 'hello');
  expect(seen).toEqual([]);
});
```

```ts
// screens.test.ts
test('picks the first screen other than the current one', () => { /* … */ });
test('returns null with one screen', () => { /* … */ });
test('opens at the default place without permission', async () => { /* getScreenDetails rejects → window.open(url, name) without features */ });
test('places the window on the other screen with its avail rectangle', async () => { /* features 'left=1920,top=0,width=1920,height=1080' */ });
```

```ts
// @vitest-environment happy-dom
// presenter.test.ts
test('shows the current and next views, the notes and the slide list', () => { /* … */ });
test('the next view of the last step of the last slide is empty', () => { /* … */ });
test('a key moves the presenter and posts the position', () => { /* … */ });
test('answers hello with its position and variant', () => { /* … */ });
test('the fixed-stage checkbox adds ?stage=fixed to the audience URL', () => { /* … */ });
```

```ts
// audience-sync.test.ts
test('the audience follows position messages with its usual moves and posts its own key moves', () => { /* … */ });
test('a rejected full-screen request shows the click prompt', async () => { /* requestFullscreen rejects → overlay text FULLSCREEN_PROMPT */ });
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm --filter prismdeck exec vitest run --project unit test/unit/presenter`
Expected: FAIL.

- [ ] **Step 3: Implement the presenter**

Spec §8. The previews reuse `renderSlide` inside fixed-size frames scaled with CSS `transform`. The elapsed time uses `formatElapsed`. The audience joins the channel in both the canvas and the static modes.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `pnpm --filter prismdeck exec vitest run --project unit && pnpm --filter prismdeck build && pnpm --filter basic build`
Expected: PASS; `examples/basic/dist/presenter/index.html` does not exist (no `presenter: true`).

- [ ] **Step 5: Commit**

```bash
git add packages/prismdeck
git commit -m "feat(presenter): add the presenter screen and window sync"
```

---

### Task 19: create-prismdeck

**Files:**
- Create: `packages/create-prismdeck/src/index.ts`, `src/scaffold.ts`, `src/names.ts`, `src/package-manager.ts`
- Create: `packages/create-prismdeck/template/package.json`, `slides.md`, `deck.config.ts`, `tsconfig.json`, `public/.gitkeep`, `_gitignore`, `AGENTS.md`, `CLAUDE.md`, `.claude/skills/prismdeck/SKILL.md`
- Modify: `packages/create-prismdeck/package.json` (`bin`, `files: ["dist", "template"]`, dependency `@clack/prompts`)
- Test: `packages/create-prismdeck/test/scaffold.test.ts`, `names.test.ts`, `package-manager.test.ts`, `skill.test.ts`, `template.test.ts`

**Interfaces:**
- Consumes: `prismdeck` compiler for the template test only (dev dependency `prismdeck: workspace:*`).
- Produces:
  - `scaffold(options: { readonly targetDir: string; readonly projectName: string; readonly version: string; readonly templateDir: string }): Promise<void>`
  - `toValidPackageName(name: string): string` (trim, lower-case, spaces to `-`, leading `.` or `_` removed, other invalid characters to `-`; a name without any ASCII letter or digit becomes `DEFAULT_TARGET_DIR`); `isEmptyDir(dir: string): Promise<boolean>`
  - `detectPackageManager(userAgent: string | undefined): 'pnpm' | 'npm' | 'yarn' | 'bun'`
  - `RENAMED_FILES = { _gitignore: '.gitignore' }`; `DEFAULT_TARGET_DIR = 'prismdeck-deck'`
  - CLI `create-prismdeck [dir] [--yes]`

- [ ] **Step 1: Write the failing tests**

```ts
// scaffold.test.ts
test('copies the template, renames _gitignore and writes the versions', async () => {
  await scaffold({ targetDir: tmp, projectName: 'my-deck', version: '1.2.3', templateDir });
  const pkg = JSON.parse(await readFile(join(tmp, 'package.json'), 'utf8'));
  expect(pkg).toMatchObject({ name: 'my-deck', dependencies: { prismdeck: '^1.2.3' }, devDependencies: { vite: '^8.4.1' } });
  expect(await exists(join(tmp, '.gitignore'))).toBe(true);
  expect(await exists(join(tmp, '_gitignore'))).toBe(false);
});
test('--yes never writes into a non-empty directory', async () => { /* exit code 1 and the message 'Target directory is not empty' */ });
```

```ts
// names.test.ts
test('makes valid npm names', () => {
  expect(toValidPackageName('My Deck!')).toBe('my-deck-');
  expect(toValidPackageName('_draft')).toBe('draft');
  expect(toValidPackageName('デッキ')).toBe('prismdeck-deck');
});
```

`package-manager.test.ts`: `'pnpm/12.26.0 npm/? node/v26'` → `pnpm`; `undefined` → `npm`.

```ts
// skill.test.ts
test('SKILL.md uses only allowed frontmatter keys within the limits', async () => {
  const { data, body } = parseFrontmatter(await readFile('template/.claude/skills/prismdeck/SKILL.md', 'utf8'));
  expect(Object.keys(data).every((k) => ['name', 'description', 'license', 'compatibility', 'metadata', 'allowed-tools'].includes(k))).toBe(true);
  expect(data.name).toBe('prismdeck');
  expect(data.name).toMatch(/^[a-z0-9-]{1,64}$/);
  expect(data.description.length).toBeLessThanOrEqual(1024);
  expect(body.split('\n').length).toBeLessThan(500);
});
test('CLAUDE.md imports AGENTS.md', async () => { expect((await readFile('template/CLAUDE.md', 'utf8')).trim()).toBe('@AGENTS.md'); });
```

```ts
// template.test.ts
test('the template slides compile without warnings and use every slide key', async () => {
  const { deck, warnings } = await compileDeck({ source: await readFile('template/slides.md', 'utf8'), file: 'slides.md', config: {} });
  expect(warnings).toEqual([]);
  expect(new Set(deck.slides.map((s) => s.layout))).toEqual(new Set(['cover', 'default', 'end']));
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm --filter create-prismdeck test`
Expected: FAIL.

- [ ] **Step 3: Implement the scaffolder and the template**

Spec §10. Prompts with `@clack/prompts`: directory, overwrite confirmation, install now. The install runs the detected package manager's `install` in the target directory. The template `AGENTS.md` covers the syntax (spec §3.1), the keys (§3.2, §3.3), the commands, the drawing limits (§7.7 "Not drawn"), and image placement in `public/` or next to `slides.md`. `SKILL.md` has `name: prismdeck`, a `description` that says when to use the skill (writing or editing `slides.md` and `deck.config.ts` of a prismdeck project), `license: MIT`, and a body with the syntax summary, the key tables, and a checklist (build passes, no warnings, notes in the trailing comment, `***` for rules).

- [ ] **Step 4: Run the tests to verify they pass**

Run: `pnpm --filter create-prismdeck test && pnpm --filter create-prismdeck build`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/create-prismdeck pnpm-lock.yaml
git commit -m "feat(create): scaffold decks with agent guides and a skill"
```

---

### Task 20: E2E smoke tests and full CI

**Files:**
- Create: `playwright.config.ts`, `e2e/support.ts`, `e2e/deck.spec.ts`, `e2e/presenter.spec.ts`, `e2e/scaffold.spec.ts`
- Create: `scripts/check-publishable.mjs`, `scripts/check-size.mjs`, `scripts/check-publishable.test.mjs`, `scripts/check-size.test.mjs`
- Modify: `package.json` (scripts `test:e2e`, `check:publishable`, `check:size`), `.github/workflows/quality.yml`, `knip.json`, `CONTRIBUTING.md` (E2E commands)

**Interfaces:**
- Consumes: everything before.
- Produces: `SIZE_LIMITS_KB = { prismdeck: 160, 'create-prismdeck': 20 }`; in `e2e/support.ts`, `TEXT_MASK_LUMINANCE = 0.1` and `TEXT_MASK_MAX_MISMATCH = 0.01` (spec §11); `findLeaks(manifest: string): string[]` (returns `workspace:` and `catalog:` specifiers); `gzipSizeKb(files: readonly string[]): number`.

- [ ] **Step 1: Write the failing tests**

```js
// scripts/check-publishable.test.mjs
test('finds workspace: and catalog: specifiers', () => {
  assert.deepEqual(findLeaks(JSON.stringify({ dependencies: { a: 'workspace:*', b: 'catalog:', c: '^1.0.0' } })), ['a@workspace:*', 'b@catalog:']);
});
```

```ts
// e2e/deck.spec.ts (8 tests; webServer: `pnpm --filter basic preview --port 4173`)
test('opens the cover and moves with the keyboard; the hash follows', async ({ page }) => { /* static or canvas mode */ });
test('?mode=fallback shows every card in one column', async ({ page }) => { /* … */ });
test('an unsupported browser shows only the notice', async ({ page }) => { /* addInitScript deletes GPUQueue.prototype.drawElementImageToTexture */ });
test('the canvas mode mounts and moves with particles', async ({ page }) => { /* requireAdapter in page; ?transition=particles&seed=2026; data-last-transition === 'particles' */ });
test('repeated key presses end on the last requested view', async ({ page }) => { /* 5 × ArrowRight quickly → hash '#/4' after moves end (canvas or static) */ });
test('loads no resource from another origin', async ({ page }) => { /* request listener: every URL starts with the server origin */ });
test('slide text at rest matches the slide DOM at the same stage size', async ({ page }) => { /* spec §11: screenshot of the canvas at rest; clone the step DOM into a box of the stage CSS size at the canvas position, hide the canvas, second screenshot; threshold both at TEXT_MASK_LUMINANCE; inside the text boxes outside .slab-stage and .decor the masks differ in at most TEXT_MASK_MAX_MISMATCH of the pixels; skipped without an adapter */ });
test('the build without presenter: true has no presenter page', async ({ request }) => { /* second webServer: `pnpm --filter basic exec vite preview --outDir dist --port 4174` serves dist/ as built; GET /presenter/ → 404 */ });
```

```ts
// e2e/presenter.spec.ts (1 test): the presenter page moves the audience page over BroadcastChannel.
// e2e/scaffold.spec.ts (1 test): runs dist/index.js of create-prismdeck --yes into a temp dir, links the workspace prismdeck, runs `prismdeck build`, expects dist/index.html.
```

Total tier 3 tests: 10. Each spec file starts with a comment that states why tier 1 cannot hold it (a real browser, a real server, or a real build).

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test scripts/*.test.mjs && pnpm test:e2e`
Expected: FAIL (scripts and specs not implemented).

- [ ] **Step 3: Implement the scripts and finish `quality.yml`**

`quality.yml` order: install, build, typecheck, lint, format check, tier 1 on Node 24 and 26, `node --test scripts/*.test.mjs`, `check:publishable`, `check:size`, `knip`, publint and attw (through tsdown's build), then `pnpm exec playwright install chrome`, tier 2 (`pnpm test:browser`) and tier 3 (`pnpm test:e2e`). Upload the Playwright report on failure.

- [ ] **Step 4: Run the checks to verify they pass**

Run: `pnpm build && node --test scripts/*.test.mjs && pnpm check:publishable && pnpm check:size && pnpm knip && pnpm test:e2e`
Expected: PASS; GPU-dependent tests skip on machines without an adapter.

- [ ] **Step 5: Commit**

```bash
git add -A
git commit -m "test: add the E2E smoke tests and complete the quality workflow"
```

---

### Task 21: Release workflow and changelog

**Files:**
- Create: `.github/workflows/publish.yml`, `scripts/changelog.mjs`, `scripts/changelog.test.mjs`, `scripts/set-version.mjs`, `scripts/set-version.test.mjs`
- Modify: `CONTRIBUTING.md` (section "Releases": the workflow, prereleases, the release GitHub App with its variable `DEV_AUTOMATION_CLIENT_ID` and its secret `DEV_AUTOMATION_PRIVATE_KEY`, and the first manual release), `README.md` (install and npm badges), `CHANGELOG.md` (format note)

**Interfaces:**
- Consumes: Task 20 scripts.
- Produces:
  - `renderSection(version: string, date: string, commits: readonly { readonly header: string; readonly hash: string }[]): string` (groups Features `feat`, Fixes `fix`, Performance `perf`, Other the rest; skips `chore(release)`)
  - `insertSection(changelog: string, section: string): string` (below `## [Unreleased]`)
  - `setVersion(packageJson: string, version: string): string`
  - `isSemver(version: string): boolean`; `prereleaseTag(version: string): string | null`

- [ ] **Step 1: Write the failing tests**

```js
// changelog.test.mjs
test('groups commits and links nothing outside the repository', () => {
  const s = renderSection('0.1.0', '2026-12-20', [{ header: 'feat(cli): add dev', hash: 'abc1234' }, { header: 'fix: clamp hash', hash: 'def5678' }, { header: 'chore(release): v0.0.9', hash: '0000000' }]);
  assert.equal(s, '## [0.1.0] - 2026-12-20\n\n### Features\n\n- cli: add dev (abc1234)\n\n### Fixes\n\n- clamp hash (def5678)\n');
});
test('inserts below Unreleased', () => { /* … */ });
```

```js
// set-version.test.mjs
test('validates semver and derives the prerelease dist-tag', () => {
  assert.equal(isSemver('1.0.0-beta.1'), true); assert.equal(isSemver('1.0'), false);
  assert.equal(prereleaseTag('1.0.0-beta.1'), 'beta'); assert.equal(prereleaseTag('1.0.0-1'), 'next'); assert.equal(prereleaseTag('1.0.0'), null);
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test scripts/changelog.test.mjs scripts/set-version.test.mjs`
Expected: FAIL.

- [ ] **Step 3: Implement the scripts and `publish.yml`**

Spec §13: jobs `validate`, `test`, `build`, `publish-prismdeck`, `publish-create-prismdeck`, `finalize`; `dry-run` skips both publish jobs and `finalize`; `skip-git` skips `finalize`. Publish jobs use `environment: npm`, `permissions: { id-token: write, contents: read }`, `NODE_AUTH_TOKEN: ""`, `npm publish <tgz> --provenance --access public [--tag <tag>]`, and npm 11.5.1 or later. `finalize` keeps `permissions: { contents: read }` for `GITHUB_TOKEN` and makes every write with a GitHub App installation token (spec §13, D20): `actions/create-github-app-token` creates it from the repository variable `DEV_AUTOMATION_CLIENT_ID` (the App's client ID) and the repository secret `DEV_AUTOMATION_PRIVATE_KEY` (the App's private key); the job checks out with that token, runs `scripts/set-version.mjs` and `scripts/changelog.mjs`, commits `chore(release): v<version>`, tags, pushes to `main`, and creates the release with the section as notes. Branch protection on `main` stays on; the App is on the bypass list of its pull request rule. Actions are pinned by commit digest. `CONTRIBUTING.md` "Releases" documents the inputs, the prerelease tags, the release App (installed on the repository with `contents: write`, allowed to bypass the pull request rule of `main`), the variable and the secret and what each holds, and the first manual release (spec §13).

- [ ] **Step 4: Run the checks to verify they pass**

Run: `node --test scripts/*.test.mjs && pnpm lint && pnpm format:check`
Expected: PASS. A `workflow_dispatch` run with `dry-run: true` on GitHub passes `validate`, `test` and `build` (run after the maintainer pushes).

- [ ] **Step 5: Commit**

```bash
git add .github/workflows/publish.yml scripts CONTRIBUTING.md README.md CHANGELOG.md
git commit -m "ci: add the npm release workflow with provenance and changelog"
```

---

### Task 22: Checkpoint 2 — the MVP before `npm publish`

No code unless the review finds defects. The task stops here until the maintainer approves the first release.

**Files:**
- Create: `docs/notes/checkpoint-2.md`

- [ ] **Step 1: Verify a fresh project end to end**

Run: `pnpm build && pnpm -r --filter "./packages/*" pack --pack-destination .prismdeck/packs`. In an empty directory outside the repository, run `npx <path to the create-prismdeck tarball> my-deck --yes`, replace the `prismdeck` dependency of `my-deck/package.json` with the path of the `prismdeck` tarball, then run `pnpm install`, `pnpm dev`, `pnpm build` and `pnpm preview` in `my-deck`.
Expected: each command succeeds; `dist/` has no presenter; `presenter: true` in `deck.config.ts` adds it.

- [ ] **Step 2: Check every MVP feature in Chrome 158**

1. All seven page moves, `step-descend`, `card-flip`, `grand-tour`, the overview.
2. The three backgrounds through `deck.config.ts`; the three arrangements.
3. The presenter: current, next, notes, elapsed time, list; the audience window on an external display; full screen; the fixed 1920×1080 stage.
4. The static display under `prefers-reduced-motion`, a narrow window and `?mode=fallback`; the notice in a browser without WebGPU.
5. HMR: editing another slide, or inserting a slide before the current one, keeps the current slide; editing the current slide keeps its index.
6. A coding agent, given only the generated project, adds a slide with a step and a note, and the build passes.

- [ ] **Step 3: Record the results and commit**

```bash
git add docs/notes/checkpoint-2.md
git commit -m "docs: record checkpoint 2 results"
```

- [ ] **Step 4: First release**

Follow `CONTRIBUTING.md` "First release" by hand, then run `publish.yml` for later versions.
