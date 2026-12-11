/**
 * The code of the virtual modules (spec §5.2). Each function returns the source text that the
 * plugin's `load` hook serves.
 */
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { isAbsolute, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { normalizePath } from 'vite';

import { presetCss, type Preset } from '../config/presets.ts';
import type { AssetRef } from '../markdown/assets.ts';
import type { CompiledDeck } from '../markdown/compile.ts';
import { MOUNT_ROOT_ID } from './html.ts';
import { VIRTUAL_IDS } from './virtual.ts';

/** The runtime style sheets of both pages, in the order the pages load them. */
const RUNTIME_STYLESHEETS: readonly string[] = [
  'tokens.css',
  'base.css',
  'layouts.css',
  'static.css',
];

/** The runtime style sheets that only the presenter page loads, after the shared ones. */
const PRESENTER_STYLESHEETS: readonly string[] = ['presenter.css'];

/**
 * The places of the runtime style sheets relative to this module. The module lives in
 * `src/vite/`; once built, it lives in `dist/vite/` or in a chunk directly in `dist/`, as the
 * bundler shares it between the plugin and the CLI entries. The style sheets live in
 * `src/runtime/styles/` and `dist/runtime/styles/`.
 */
const RUNTIME_STYLES_CANDIDATES: readonly string[] = ['../runtime/styles/', './runtime/styles/'];

/** The directory of the runtime style sheets: the candidate that holds every sheet. */
function runtimeStylesDirectory(): URL {
  const directories = RUNTIME_STYLES_CANDIDATES.map((path) => new URL(path, import.meta.url));
  const found = directories.find((directory) =>
    [...RUNTIME_STYLESHEETS, ...PRESENTER_STYLESHEETS].every((name) =>
      existsSync(new URL(name, directory)),
    ),
  );
  if (found === undefined) {
    throw new Error(
      `the runtime style sheets are missing next to ${fileURLToPath(import.meta.url)}`,
    );
  }
  return found;
}

const ASSET_BINDING_PREFIX = '__prismdeck_asset_';
const ATTRIBUTE_ESCAPE_FUNCTION = '__prismdeck_attribute';

/**
 * Escapes an imported URL for the double-quoted `src` or `srcset` attribute that the compiler
 * wrote around each asset placeholder.
 */
const ATTRIBUTE_ESCAPE_SOURCE = `const ${ATTRIBUTE_ESCAPE_FUNCTION} = (value) => String(value).replaceAll("&", "&amp;").replaceAll('"', "&quot;");`;

/** The options of the generated entry modules. */
export interface EntryModuleOptions {
  /** The preset whose fonts the page loads. */
  readonly preset: Preset;
  /** The module specifier of the browser runtime. */
  readonly runtime: string;
}

function importStatement(specifier: string): string {
  return `import ${JSON.stringify(specifier)};`;
}

/**
 * Returns `compiled` with each relative asset specifier resolved against `directory`, the
 * directory of `slides.md`. A virtual module has no directory of its own, so it imports the
 * assets by absolute path. A root-relative specifier names a file in the public directory and
 * stays as it is, for Vite to resolve as a public file.
 */
export function resolveAssets(compiled: CompiledDeck, directory: string): CompiledDeck {
  const resolveAll = (assets: readonly AssetRef[]): AssetRef[] =>
    assets.map((asset) => ({
      ...asset,
      specifier: isAbsolute(asset.specifier)
        ? asset.specifier
        : normalizePath(resolve(directory, asset.specifier)),
    }));
  return {
    ...compiled,
    assets: resolveAll(compiled.assets),
    notesAssets: resolveAll(compiled.notesAssets),
  };
}

/**
 * A module that default-exports `data`, with an import of each of `assets` in place of its
 * placeholder.
 */
function moduleWithAssets(data: unknown, assets: readonly AssetRef[]): string {
  // A placeholder occurs only inside JSON string values, so splitting the string literal
  // around it and concatenating the imported URL keeps the code valid.
  const body = assets.reduce(
    (json, asset, index) =>
      json
        .split(asset.placeholder)
        .join(`" + ${ATTRIBUTE_ESCAPE_FUNCTION}(${ASSET_BINDING_PREFIX}${index}) + "`),
    JSON.stringify(data),
  );
  const imports = assets.map(
    (asset, index) =>
      `import ${ASSET_BINDING_PREFIX}${index} from ${JSON.stringify(asset.specifier)};`,
  );
  return [...imports, ATTRIBUTE_ESCAPE_SOURCE, `export default ${body};`, ''].join('\n');
}

/**
 * The module `virtual:prismdeck/deck`: the deck without notes, with an import of each asset of
 * the deck in place of its placeholder.
 */
export function deckModule(compiled: CompiledDeck): string {
  return moduleWithAssets(compiled.deck, compiled.assets);
}

/**
 * The module `virtual:prismdeck/notes`: the speaker notes, with an import of each asset of the
 * notes in place of its placeholder, so the presenter page resolves the images of the notes.
 */
export function notesModule(compiled: CompiledDeck): string {
  return moduleWithAssets(compiled.notes, compiled.notesAssets);
}

/** The style sheet `virtual:prismdeck/theme.css`: the color and font tokens of `preset`. */
export function themeModule(preset: Preset): string {
  return presetCss(preset);
}

/**
 * The absolute paths of the runtime style sheets and of the `@fontsource` style sheets of
 * `preset`. The fonts resolve from this package, because the author's project does not depend
 * on `@fontsource` directly.
 */
export function styleImports(preset: Preset): readonly string[] {
  const require = createRequire(import.meta.url);
  const runtime = RUNTIME_STYLESHEETS.map(runtimeStylePath);
  const fonts = preset.fonts.stylesheets.map((specifier) =>
    normalizePath(require.resolve(specifier)),
  );
  return [...fonts, ...runtime];
}

/** The absolute path of the runtime style sheet `name`. */
function runtimeStylePath(name: string): string {
  return normalizePath(fileURLToPath(new URL(name, runtimeStylesDirectory())));
}

/** The absolute paths of the style sheets that only the presenter page loads. */
export function presenterStyleImports(): readonly string[] {
  return PRESENTER_STYLESHEETS.map(runtimeStylePath);
}

/**
 * The style imports and the lookup of the mount root that both entry modules start with.
 * `pageStyles` load after the theme, so their rules follow the shared ones.
 */
function entryPrelude(preset: Preset, pageStyles: readonly string[] = []): string[] {
  return [
    ...styleImports(preset).map(importStatement),
    importStatement(VIRTUAL_IDS.theme),
    ...pageStyles.map(importStatement),
    `const root = document.getElementById(${JSON.stringify(MOUNT_ROOT_ID)});`,
    'if (root === null) {',
    `  throw new Error(${JSON.stringify(`the page has no element with the id "${MOUNT_ROOT_ID}"`)});`,
    '}',
  ];
}

/**
 * The module `virtual:prismdeck/audience`: mounts the deck and, in development, shows each
 * new deck on the same slide through `updateDeck`.
 */
export function audienceModule(options: EntryModuleOptions): string {
  const deck = JSON.stringify(VIRTUAL_IDS.deck);
  return [
    `import deck from ${deck};`,
    `import { mountDeck } from ${JSON.stringify(options.runtime)};`,
    ...entryPrelude(options.preset),
    'const handle = mountDeck({ deck, root });',
    'if (import.meta.hot) {',
    `  import.meta.hot.accept(${deck}, (module) => {`,
    '    if (module !== undefined) {',
    '      handle.updateDeck(module.default);',
    '    }',
    '  });',
    '}',
    '',
  ].join('\n');
}

/**
 * The module `virtual:prismdeck/presenter`: mounts the presenter with the deck and the notes
 * and, in development, mounts it again with each new deck or notes, at the latest position
 * that the presenter it replaces was asked for, which the runtime clamps to the new deck only.
 * The audience can get the new deck first and post a slide past the end of the old deck.
 */
export function presenterModule(options: EntryModuleOptions): string {
  const deck = JSON.stringify(VIRTUAL_IDS.deck);
  const notes = JSON.stringify(VIRTUAL_IDS.notes);
  return [
    `import deck from ${deck};`,
    `import notes from ${notes};`,
    `import { mountPresenter } from ${JSON.stringify(options.runtime)};`,
    ...entryPrelude(options.preset, presenterStyleImports()),
    'let current = { deck, notes };',
    'let handle = mountPresenter({ ...current, root });',
    'if (import.meta.hot) {',
    `  import.meta.hot.accept([${deck}, ${notes}], ([deckModule, notesModule]) => {`,
    '    current = {',
    '      deck: deckModule === undefined ? current.deck : deckModule.default,',
    '      notes: notesModule === undefined ? current.notes : notesModule.default,',
    '    };',
    '    handle.dispose();',
    '    handle = mountPresenter({ ...current, root, position: handle.requestedPosition });',
    '  });',
    '}',
    '',
  ].join('\n');
}
