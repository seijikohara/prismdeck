/**
 * Temporary directories of a test file: `tempDirectory` makes each one in the temporary
 * directory of the operating system, and `removeTempDirectories`, which the file calls in
 * `afterEach` or `afterAll`, removes every one made so far. Vitest loads this module once per
 * test file, so each file removes only its own directories.
 */
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** The directories made and not removed yet. */
const made: string[] = [];

/**
 * A new empty directory whose name starts with `prefix`, by its real path, with `files`
 * (name to text) written into it.
 */
export async function tempDirectory(
  prefix: string,
  files: Readonly<Record<string, string>> = {},
): Promise<string> {
  const directory = await realpath(await mkdtemp(join(tmpdir(), prefix)));
  made.push(directory);
  await Promise.all(
    Object.entries(files).map(([name, text]) => writeFile(join(directory, name), text)),
  );
  return directory;
}

/** Removes every directory that `tempDirectory` made, with everything in it. */
export async function removeTempDirectories(): Promise<void> {
  const directories = made.splice(0);
  await Promise.all(
    directories.map((directory) => rm(directory, { recursive: true, force: true })),
  );
}
