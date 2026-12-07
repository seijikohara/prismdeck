// Fails when the gzip size of the .js files in a package's dist/ exceeds the package's limit.
// A change of a limit states its reason in the commit message.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { argv, exit, stderr, stdout } from 'node:process';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

/** The largest gzip size of all .js files of each package's dist/, in kB (1000 bytes). */
export const SIZE_LIMITS_KB = { prismdeck: 160, 'create-prismdeck': 20 };

const BYTES_PER_KB = 1000;
const JS_EXTENSION = '.js';
/** Digits after the decimal point in the printed sizes. */
const PRINTED_DECIMALS = 1;

const PACKAGES_DIR = fileURLToPath(new URL('../packages/', import.meta.url));
const DIST_DIR = 'dist';

/**
 * Returns the sum of the gzip sizes of `files`, each compressed on its own, in kB.
 * @param {readonly string[]} files Paths of the files.
 * @returns {number}
 */
export function gzipSizeKb(files) {
  const bytes = files.reduce((sum, file) => sum + gzipSync(readFileSync(file)).length, 0);
  return bytes / BYTES_PER_KB;
}

/**
 * Returns the paths of the .js files under `dir`, in sorted order.
 * @param {string} dir The directory to search.
 * @returns {string[]}
 */
export function jsFiles(dir) {
  return readdirSync(dir, { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith(JS_EXTENSION))
    .toSorted()
    .map((file) => join(dir, file));
}

/**
 * Returns the names of the packages whose measured size exceeds their limit.
 * @param {Readonly<Record<string, number>>} measured The gzip size of each package, in kB.
 * @param {Readonly<Record<string, number>>} limits The limit of each package, in kB.
 * @returns {string[]}
 */
export function oversized(measured, limits) {
  return Object.entries(measured)
    .filter(([name, size]) => size > (limits[name] ?? 0))
    .map(([name]) => name);
}

/**
 * Measures every package of SIZE_LIMITS_KB and prints its size against its limit.
 * @returns {boolean} Whether every package is within its limit.
 */
function main() {
  /** @type {Record<string, number>} */
  const measured = {};
  for (const [name, limit] of Object.entries(SIZE_LIMITS_KB)) {
    const dist = join(PACKAGES_DIR, name, DIST_DIR);
    const files = existsSync(dist) ? jsFiles(dist) : [];
    if (files.length === 0) {
      stderr.write(`${name}: dist/ has no .js file; run pnpm build first\n`);
      return false;
    }
    measured[name] = gzipSizeKb(files);
    stdout.write(
      `${name}: ${measured[name].toFixed(PRINTED_DECIMALS)} kB gzip of ${limit} kB (${files.length} files)\n`,
    );
  }
  const failed = oversized(measured, SIZE_LIMITS_KB);
  for (const name of failed) {
    stderr.write(`${name} exceeds its limit of ${SIZE_LIMITS_KB[name]} kB\n`);
  }
  return failed.length === 0;
}

if (argv[1] === fileURLToPath(import.meta.url) && !main()) {
  exit(1);
}
