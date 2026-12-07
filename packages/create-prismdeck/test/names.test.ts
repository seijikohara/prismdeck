import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { DEFAULT_TARGET_DIR, isEmptyDir, toValidPackageName } from '../src/names.ts';

test('makes valid npm names', () => {
  expect(toValidPackageName('My Deck!')).toBe('my-deck-');
  expect(toValidPackageName('_draft')).toBe('draft');
  expect(toValidPackageName('デッキ')).toBe('prismdeck-deck');
});

test('trims the name and keeps a valid name unchanged', () => {
  expect(toValidPackageName('  talk-2026  ')).toBe('talk-2026');
  expect(toValidPackageName('..hidden')).toBe('hidden');
  expect(toValidPackageName('team  notes')).toBe('team-notes');
});

test('falls back to the default directory name', () => {
  expect(DEFAULT_TARGET_DIR).toBe('prismdeck-deck');
  expect(toValidPackageName('')).toBe(DEFAULT_TARGET_DIR);
  expect(toValidPackageName('___')).toBe(DEFAULT_TARGET_DIR);
});

test('treats a missing directory and a directory with only .git as empty', async () => {
  const root = await mkdtemp(join(tmpdir(), 'create-prismdeck-'));
  expect(await isEmptyDir(join(root, 'missing'))).toBe(true);
  expect(await isEmptyDir(root)).toBe(true);
  await mkdir(join(root, '.git'));
  expect(await isEmptyDir(root)).toBe(true);
  await writeFile(join(root, 'notes.txt'), 'text');
  expect(await isEmptyDir(root)).toBe(false);
});

test('treats a file as a non-empty directory', async () => {
  const root = await mkdtemp(join(tmpdir(), 'create-prismdeck-'));
  const file = join(root, 'deck');
  await writeFile(file, 'text');
  expect(await isEmptyDir(file)).toBe(false);
});
