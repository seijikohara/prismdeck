import { join } from 'node:path';

import { PRESETS } from '../../../src/config/presets.ts';
import { compileDeck, type CompiledDeck } from '../../../src/markdown/compile.ts';
import {
  audienceModule,
  deckModule,
  notesModule,
  presenterModule,
  presenterStyleImports,
  resolveAssets,
  styleImports,
  themeModule,
} from '../../../src/vite/modules.ts';
import { VIRTUAL_IDS } from '../../../src/vite/virtual.ts';

const SECRET_NOTE = 'secret note';
const DECK_DIRECTORY = join('/', 'decks', 'talk');

const SOURCE = `---
title: Modules
---

# Modules

<img src="./a.png" alt="A">

<!-- ${SECRET_NOTE} -->
`;

let compiled: CompiledDeck;

beforeAll(async () => {
  compiled = await compileDeck({ source: SOURCE, file: 'slides.md', config: {} });
});

/** The compiled deck with `assets` in place of its own asset references. */
function compiledWith(overrides: Partial<CompiledDeck>): CompiledDeck {
  return { ...compiled, ...overrides };
}

/** Evaluates the object literal that a generated module default-exports, with `bindings`. */
function defaultExport(code: string, bindings: Readonly<Record<string, string>> = {}): unknown {
  const body = code
    .split('\n')
    .filter((line) => !line.startsWith('import '))
    .join('\n')
    .replace('export default', 'return');
  const names = Object.keys(bindings);
  // oxlint-disable-next-line typescript/no-implied-eval -- evaluates generated test code only.
  return new Function(...names, body)(...names.map((name) => bindings[name]));
}

test('turns asset placeholders into imports', () => {
  const code = deckModule(
    compiledWith({ assets: [{ placeholder: '__PRISMDECK_ASSET_0__', specifier: './a.png' }] }),
  );
  expect(code).toContain('import __prismdeck_asset_0 from "./a.png";');
  expect(code).not.toContain('__PRISMDECK_ASSET_0__');
});

test('puts the imported URL into the image source, escaped for the attribute', () => {
  const code = deckModule(compiled);
  expect(defaultExport(code, { __prismdeck_asset_0: '/assets/a"b&c.png' })).toMatchObject({
    slides: [
      { steps: [expect.stringContaining('<img src="/assets/a&quot;b&amp;c.png" alt="A">')] },
    ],
  });
});

test('resolves relative asset specifiers against the directory of slides.md', () => {
  const resolved = resolveAssets(
    compiledWith({
      assets: [
        { placeholder: '__PRISMDECK_ASSET_0__', specifier: './images/grid.svg' },
        { placeholder: '__PRISMDECK_ASSET_1__', specifier: '../shared/logo.png' },
      ],
    }),
    DECK_DIRECTORY,
  );
  expect(resolved.assets.map((asset) => asset.specifier)).toEqual([
    '/decks/talk/images/grid.svg',
    '/decks/shared/logo.png',
  ]);
  expect(deckModule(resolved)).toContain(
    'import __prismdeck_asset_0 from "/decks/talk/images/grid.svg";',
  );
});

test('keeps notes out of the deck module', () => {
  expect(compiled.notes.notes[0]).toContain(SECRET_NOTE);
  expect(deckModule(compiled)).not.toContain(SECRET_NOTE);
});

test('exports the notes from the notes module', () => {
  expect(defaultExport(notesModule(compiled))).toEqual(compiled.notes);
});

test('imports the images of the notes in the notes module only', async () => {
  const withImages = resolveAssets(
    await compileDeck({
      source: '# A\n\n![Slide](./slide.png)\n\n<!-- ![Note](./images/note.png) -->\n',
      file: 'slides.md',
      config: {},
    }),
    DECK_DIRECTORY,
  );
  expect(withImages.notesAssets.map((asset) => asset.specifier)).toEqual([
    '/decks/talk/images/note.png',
  ]);
  const deckCode = deckModule(withImages);
  expect(deckCode).toContain('import __prismdeck_asset_0 from "/decks/talk/slide.png";');
  expect(deckCode).not.toContain('note.png');
  const notesCode = notesModule(withImages);
  expect(notesCode).toContain('import __prismdeck_asset_0 from "/decks/talk/images/note.png";');
  expect(notesCode).not.toContain('__PRISMDECK_ASSET_');
  expect(defaultExport(notesCode, { __prismdeck_asset_0: '/assets/note-x.png' })).toEqual({
    notes: [expect.stringContaining('<img src="/assets/note-x.png" alt="Note">')],
  });
});

test('serves the preset tokens as the theme stylesheet and imports its fonts', () => {
  expect(themeModule(PRESETS.neon)).toContain('--ink: #000000;');
  expect(
    styleImports(PRESETS.neon).some((path) => path.includes('@fontsource/dela-gothic-one')),
  ).toBe(true);
});

test('resolves every style import to an absolute CSS path', () => {
  const paths = styleImports(PRESETS.neon);
  expect(paths.filter((path) => /runtime[\\/]styles[\\/]tokens\.css$/.test(path))).toHaveLength(1);
  expect(paths).toHaveLength(PRESETS.neon.fonts.stylesheets.length + 4);
  for (const path of paths) {
    expect(path).toMatch(/^(?:\/|[A-Za-z]:)/);
    expect(path).toMatch(/\.css$/);
  }
});

test('mounts the deck from the audience entry and accepts deck updates', () => {
  const code = audienceModule({ preset: PRESETS.neon, runtime: 'prismdeck/runtime' });
  expect(code).toContain('import { mountDeck } from "prismdeck/runtime";');
  expect(code).toContain(`import deck from "${VIRTUAL_IDS.deck}";`);
  expect(code).toContain(`import "${VIRTUAL_IDS.theme}";`);
  expect(code).toContain(`import.meta.hot.accept("${VIRTUAL_IDS.deck}"`);
  expect(code).toContain('handle.updateDeck(');
  expect(code).not.toContain(VIRTUAL_IDS.notes);
  for (const path of styleImports(PRESETS.neon)) {
    expect(code).toContain(`import ${JSON.stringify(path)};`);
  }
});

test('mounts the presenter with the deck and the notes from the presenter entry', () => {
  const code = presenterModule({ preset: PRESETS.neon, runtime: '/stub/runtime.js' });
  expect(code).toContain('import { mountPresenter } from "/stub/runtime.js";');
  expect(code).toContain(`import deck from "${VIRTUAL_IDS.deck}";`);
  expect(code).toContain(`import notes from "${VIRTUAL_IDS.notes}";`);
  expect(code).toContain(`import "${VIRTUAL_IDS.theme}";`);
  expect(code).toContain(`import.meta.hot.accept(["${VIRTUAL_IDS.deck}", "${VIRTUAL_IDS.notes}"]`);
  // A remount starts at the latest position that the presenter it replaces was asked for,
  // which the runtime clamps to the new deck.
  expect(code).toContain(
    'handle = mountPresenter({ ...current, root, position: handle.requestedPosition });',
  );
});

test('loads the presenter style sheet on the presenter page only, after the theme', () => {
  const [presenterSheet] = presenterStyleImports();
  expect(presenterSheet).toMatch(/runtime[\\/]styles[\\/]presenter\.css$/);
  const statement = `import ${JSON.stringify(presenterSheet)};`;
  const presenter = presenterModule({ preset: PRESETS.neon, runtime: 'prismdeck/runtime' });
  expect(presenter.indexOf(statement)).toBeGreaterThan(
    presenter.indexOf(`import "${VIRTUAL_IDS.theme}";`),
  );
  expect(audienceModule({ preset: PRESETS.neon, runtime: 'prismdeck/runtime' })).not.toContain(
    statement,
  );
});
