import { cp, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { tempDirectory } from '../temp-directories.ts';

const FIXTURES_DIRECTORY = join(import.meta.dirname, '../../fixtures');

/** The runtime stub that the plugin tests mount in place of `prismdeck/runtime`. */
export const STUB_RUNTIME: string = join(FIXTURES_DIRECTORY, 'runtime-stub/index.js');

/** The name of the deck source in every fixture. */
export const ENTRY = 'slides.md';

/** The image that {@link copyFixture} adds next to the copied `slides.md`. */
const IMAGE_PATH = 'images/grid.svg';

/** The root-relative URL of the image that {@link copyFixture} adds to `public/`. */
export const PUBLIC_IMAGE_URL = '/logo.svg';

/** The source of the fixture deck `name`. */
export function fixtureSource(name: string): Promise<string> {
  return readFile(join(FIXTURES_DIRECTORY, name, ENTRY), 'utf8');
}

/** The text of the last HTML comment of `source`, which the compiler reads as notes. */
export function lastCommentText(source: string): string {
  const text = [...source.matchAll(/<!--([\s\S]*?)-->/g)].at(-1)?.[1]?.trim();
  if (text === undefined) {
    throw new Error('the source holds no comment');
  }
  return text;
}

/** An SVG larger than Vite's inline limit of 4096 bytes, so the build emits it as a file. */
export function largeSvg(): string {
  const cells = Array.from(
    { length: 200 },
    (_, index) => `<rect x="${index}" y="${index}" width="8" height="8" fill="#00f0e0"/>`,
  );
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 208 208">${cells.join('')}</svg>\n`;
}

/**
 * Copies the fixture deck `name` into a new temporary directory and returns the directory, by
 * its real path; the test file removes it with `removeTempDirectories`. The copy gets
 * `images/grid.svg` and `public/logo.svg`, and a first slide that shows the first through a
 * relative path and the second through a root-relative path.
 */
export async function copyFixture(name: string): Promise<string> {
  const directory = await tempDirectory('prismdeck-vite-');
  await cp(join(FIXTURES_DIRECTORY, name), directory, { recursive: true });
  await mkdir(join(directory, 'images'));
  await writeFile(join(directory, IMAGE_PATH), largeSvg());
  await mkdir(join(directory, 'public'));
  await writeFile(join(directory, 'public', PUBLIC_IMAGE_URL), largeSvg());
  const source = await readFile(join(directory, ENTRY), 'utf8');
  const withImage = source.replace(
    'Release habits for busy teams',
    `Release habits for busy teams\n\n<img src="./${IMAGE_PATH}" alt="Grid"> <img src="${PUBLIC_IMAGE_URL}" alt="Logo">`,
  );
  if (withImage === source) {
    throw new Error(`the fixture ${name} has no place for the image`);
  }
  await writeFile(join(directory, ENTRY), withImage);
  return directory;
}

/** The paths, relative to `directory`, of every file below it. */
export async function listFiles(directory: string): Promise<string[]> {
  const entries = await readdir(directory, { recursive: true, withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name).slice(directory.length + 1));
}

/** The paths, relative to `directory`, of the files below it whose text contains `needle`. */
export async function grepDir(directory: string, needle: string): Promise<string[]> {
  const files = await listFiles(directory);
  const contents = await Promise.all(
    files.map(async (file) => [file, await readFile(join(directory, file), 'utf8')] as const),
  );
  return contents.filter(([, text]) => text.includes(needle)).map(([file]) => file);
}
