/**
 * Checks of the built package in `dist/`. Run `pnpm --filter prismdeck build` before them; they
 * fail with that instruction when `dist/` is missing.
 */
import { access, glob, readFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';

const DIST_DIRECTORY = join(import.meta.dirname, '../../dist');
const CLI_ENTRY = join(DIST_DIRECTORY, 'cli/index.js');
const PLUGIN_ENTRY = join(DIST_DIRECTORY, 'vite/index.js');

/** The resolved ids of the generated entry modules, as the plugin's `load` hook receives them. */
const ENTRY_MODULE_IDS: readonly string[] = [
  '\0virtual:prismdeck/audience',
  '\0virtual:prismdeck/presenter',
];

const SIDE_EFFECT_IMPORT = /^import "([^"]+)";$/gm;

beforeAll(async () => {
  await access(CLI_ENTRY).catch(() => {
    throw new Error('dist/ is incomplete; run pnpm --filter prismdeck build first');
  });
});

/** Whether `path` exists. */
async function exists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

test('the CLI entry starts with a node shebang and no .d.ts declares globals', async () => {
  expect((await readFile(CLI_ENTRY, 'utf8')).startsWith('#!/usr/bin/env node\n')).toBe(true);
  const declarations: string[] = [];
  for await (const file of glob('**/*.d.ts', { cwd: DIST_DIRECTORY })) {
    declarations.push(file);
  }
  expect(declarations.length).toBeGreaterThan(0);
  const texts = await Promise.all(
    declarations.map((file) => readFile(join(DIST_DIRECTORY, file), 'utf8')),
  );
  expect(declarations.filter((_, index) => texts[index]?.includes('declare global'))).toEqual([]);
});

/** The `load` hook of the plugin that the built `prismdeck()` creates. */
async function builtLoadHook(): Promise<(id: string) => unknown> {
  const built: unknown = await import(PLUGIN_ENTRY);
  const create: unknown = Reflect.get(Object(built), 'prismdeck');
  if (typeof create !== 'function') {
    throw new Error('dist/vite/index.js does not export prismdeck');
  }
  const plugins: unknown = Reflect.apply(create, undefined, []);
  const load: unknown = Array.isArray(plugins) ? Reflect.get(Object(plugins[0]), 'load') : null;
  if (typeof load !== 'function') {
    throw new Error('the built plugin has no load function');
  }
  return (id) => Reflect.apply(load, {}, [id]);
}

test('every style sheet that the built plugin imports exists', async () => {
  const load = await builtLoadHook();
  const codes = await Promise.all(ENTRY_MODULE_IDS.map(async (id) => String(await load(id))));
  const importsByEntry = codes.map((code) =>
    [...code.matchAll(SIDE_EFFECT_IMPORT)]
      .map((match) => match[1] ?? '')
      .filter((specifier) => isAbsolute(specifier)),
  );
  for (const paths of importsByEntry) {
    expect(paths.some((path) => path.endsWith('/runtime/styles/tokens.css'))).toBe(true);
    expect(paths.some((path) => path.includes('@fontsource'))).toBe(true);
  }
  const paths = [...new Set(importsByEntry.flat())];
  const found = await Promise.all(paths.map(exists));
  expect(paths.filter((_, index) => !found[index])).toEqual([]);
});
