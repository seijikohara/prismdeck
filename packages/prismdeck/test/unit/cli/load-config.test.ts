import { readdir, rm, utimes, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { normalizePath } from 'vite';

import { filesChangedSince, loadDeckConfig, readFileTimes } from '../../../src/cli/load-config.ts';
import { ConfigError } from '../../../src/config/index.ts';
import { removeTempDirectories, tempDirectory } from '../temp-directories.ts';

/** Loading a configuration bundles it with rolldown, which takes up to a few seconds. */
const LOAD_TIMEOUT_MS = 30_000;

/** A new empty directory, by its real path, with `files` written into it; afterEach removes it. */
function deckDirectory(files: Readonly<Record<string, string>>): Promise<string> {
  return tempDirectory('prismdeck-cli-', files);
}

afterEach(async () => {
  await removeTempDirectories();
});

test(
  'reads deck.config.ts with extension-less imports',
  async () => {
    const root = await deckDirectory({
      'colors.ts': "export const background = 'nebula';\n",
      'deck.config.ts':
        "import { background } from './colors';\nexport default { background, seed: 3 };\n",
    });
    const loaded = await loadDeckConfig(root);
    expect(loaded.config).toEqual({ background: 'nebula', seed: 3 });
    expect(loaded.file).toBe(normalizePath(join(root, 'deck.config.ts')));
    expect([...loaded.dependencies].toSorted()).toEqual([
      normalizePath(join(root, 'colors.ts')),
      normalizePath(join(root, 'deck.config.ts')),
    ]);
  },
  LOAD_TIMEOUT_MS,
);

test('returns an empty config without a file', async () => {
  const root = await deckDirectory({});
  expect(await loadDeckConfig(root)).toEqual({ config: {}, file: null, dependencies: [] });
});

test(
  'rejects a function export with the defineConfig message',
  async () => {
    const root = await deckDirectory({
      'deck.config.ts': 'export default () => ({ seed: 1 });\n',
    });
    const loading = loadDeckConfig(root);
    await expect(loading).rejects.toBeInstanceOf(ConfigError);
    await expect(loading).rejects.toThrow(
      'deck.config.ts must export an object made with defineConfig()',
    );
  },
  LOAD_TIMEOUT_MS,
);

test(
  'rejects a file without a default export with the defineConfig message',
  async () => {
    const root = await deckDirectory({ 'deck.config.ts': 'export const seed = 1;\n' });
    await expect(loadDeckConfig(root)).rejects.toThrow(
      'deck.config.ts must export an object made with defineConfig()',
    );
  },
  LOAD_TIMEOUT_MS,
);

test(
  'rejects invalid values with every issue',
  async () => {
    const root = await deckDirectory({
      'deck.config.ts': "export default { seed: -1, stage: 'wide' };\n",
    });
    const loading = loadDeckConfig(root);
    await expect(loading).rejects.toThrow('deck.config.ts: seed: expected an integer');
    await expect(loading).rejects.toThrow('deck.config.ts: stage: expected one of');
  },
  LOAD_TIMEOUT_MS,
);

test(
  'leaves no file behind in the deck directory',
  async () => {
    const root = await deckDirectory({ 'deck.config.ts': 'export default { seed: 5 };\n' });
    await loadDeckConfig(root);
    expect(await readdir(root)).toEqual(['deck.config.ts']);
  },
  LOAD_TIMEOUT_MS,
);

test(
  'reports a syntax error as a configuration error with the bundler message',
  async () => {
    const root = await deckDirectory({ 'deck.config.ts': 'export default { seed: 1,, };\n' });
    const loading = loadDeckConfig(root);
    await expect(loading).rejects.toBeInstanceOf(ConfigError);
    await expect(loading).rejects.toThrow('deck.config.ts could not be loaded: [PARSE_ERROR]');
  },
  LOAD_TIMEOUT_MS,
);

test(
  'reports an import that does not resolve as a configuration error',
  async () => {
    const root = await deckDirectory({
      'deck.config.ts': "import { seed } from './missing';\nexport default { seed };\n",
    });
    const loading = loadDeckConfig(root);
    await expect(loading).rejects.toBeInstanceOf(ConfigError);
    await expect(loading).rejects.toThrow(
      "deck.config.ts could not be loaded: [UNRESOLVED_IMPORT] Could not resolve './missing'",
    );
  },
  LOAD_TIMEOUT_MS,
);

describe('file times', () => {
  /** A modification time that differs from the time of a file written now. */
  const EARLIER = new Date('2026-01-01T00:00:00Z');

  test('report no change while the files stay as they were read', async () => {
    const root = await deckDirectory({ 'deck.config.ts': 'export default {};\n' });
    const file = join(root, 'deck.config.ts');
    const missing = join(root, 'missing.ts');
    const times = await readFileTimes([file, missing]);
    expect(times.get(file)).toBeTypeOf('number');
    expect(times.get(missing)).toBeNull();
    expect(await filesChangedSince(times)).toBe(false);
  });

  test('report a file saved after they were read', async () => {
    const root = await deckDirectory({ 'deck.config.ts': 'export default {};\n' });
    const file = join(root, 'deck.config.ts');
    await utimes(file, EARLIER, EARLIER);
    const times = await readFileTimes([file]);
    await writeFile(file, 'export default { seed: 2 };\n');
    expect(await filesChangedSince(times)).toBe(true);
  });

  test('report a file created or removed after they were read', async () => {
    const root = await deckDirectory({ 'colors.ts': 'export {};\n' });
    const created = join(root, 'deck.config.ts');
    const removed = join(root, 'colors.ts');
    const before = await readFileTimes([created, removed]);
    await writeFile(created, 'export default {};\n');
    expect(await filesChangedSince(before)).toBe(true);

    const again = await readFileTimes([created, removed]);
    await rm(removed);
    expect(await filesChangedSince(again)).toBe(true);
  });
});
