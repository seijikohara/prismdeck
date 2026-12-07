/** Project names and target directories of the scaffolder (spec §10). */
import { readdir } from 'node:fs/promises';

/** The project directory when the author names none. */
export const DEFAULT_TARGET_DIR = 'prismdeck-deck';

/** The entries that a directory may hold and still count as empty. */
const IGNORED_ENTRIES: ReadonlySet<string> = new Set(['.git']);

/** The error code of a missing file or directory. */
const NOT_FOUND = 'ENOENT';

/**
 * Turns a directory name into a valid npm package name: trims it, lower-cases it, turns runs
 * of whitespace into `-`, removes leading `.` and `_`, and turns any other run of characters
 * that npm does not allow into `-`. A name without an ASCII letter or digit becomes
 * {@link DEFAULT_TARGET_DIR}.
 */
export function toValidPackageName(name: string): string {
  const valid = name
    .trim()
    .toLowerCase()
    .replaceAll(/\s+/g, '-')
    .replace(/^[._]+/, '')
    .replaceAll(/[^a-z\d\-~]+/g, '-');
  return /[a-z\d]/.test(valid) ? valid : DEFAULT_TARGET_DIR;
}

/**
 * Whether the scaffolder may write into `dir` without overwriting anything: the directory is
 * missing, empty, or holds only a `.git` directory. A path that is not a directory is not empty.
 */
export async function isEmptyDir(dir: string): Promise<boolean> {
  try {
    const entries = await readdir(dir);
    return entries.every((entry) => IGNORED_ENTRIES.has(entry));
  } catch (error) {
    if (!(error instanceof Error && 'code' in error)) {
      throw error;
    }
    // Any other file system error, such as ENOTDIR or EACCES, leaves the path off limits.
    return error.code === NOT_FOUND;
  }
}
