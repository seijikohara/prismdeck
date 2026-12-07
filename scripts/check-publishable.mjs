// Packs each package with `pnpm pack` and fails when a packed package.json still contains a
// `workspace:` or `catalog:` specifier, which the registry cannot resolve, or when a packed
// file contains a local absolute path, such as a home directory of the machine that built it.
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { argv, exit, stderr, stdout } from 'node:process';
import { fileURLToPath } from 'node:url';

/** The fields of package.json whose values are dependency specifiers. */
const DEPENDENCY_FIELDS = [
  'dependencies',
  'devDependencies',
  'peerDependencies',
  'optionalDependencies',
];

/** The protocols that only pnpm resolves inside the workspace. */
const LOCAL_PROTOCOLS = ['workspace:', 'catalog:'];

const PACKAGES_DIR = fileURLToPath(new URL('../packages/', import.meta.url));

/** The path of package.json inside a tarball that `pnpm pack` writes. */
export const PACKED_MANIFEST = 'package/package.json';

/** The directory inside a tarball that `pnpm pack` writes, which holds the packed files. */
const PACKED_ROOT = 'package';

/**
 * The local absolute paths that no packed file may contain: a home directory on macOS or
 * Linux, a file URL, and a Windows path that starts with a drive letter. Each match runs up
 * to the next space, quote or closing parenthesis, so that the report shows the whole path.
 */
const LOCAL_PATH_PATTERNS = [
  /\/(?:Users|home)\/[^\s'"`)]*/g,
  /file:\/\/\/[^\s'"`)]*/g,
  /(?<![\w/])[A-Za-z]:[\\/][^\s'"`)]*/g,
];

/**
 * Returns `<name>@<specifier>` for each dependency of a package.json whose specifier uses a
 * workspace-only protocol, in field order.
 * @param {string} manifest The text of a package.json.
 * @returns {string[]}
 */
export function findLeaks(manifest) {
  const pkg = JSON.parse(manifest);
  return DEPENDENCY_FIELDS.flatMap((field) =>
    Object.entries(pkg[field] ?? {})
      .filter(([, specifier]) => LOCAL_PROTOCOLS.some((protocol) => specifier.startsWith(protocol)))
      .map(([name, specifier]) => `${name}@${specifier}`),
  );
}

/**
 * Returns each local absolute path in `text`, in the order of the text.
 * @param {string} text The text of a packed file.
 * @returns {string[]}
 */
export function findLocalPaths(text) {
  return LOCAL_PATH_PATTERNS.flatMap((pattern) => Array.from(text.matchAll(pattern)))
    .toSorted((left, right) => left.index - right.index)
    .map(([match]) => match);
}

/**
 * Returns `<file>: <path>` for each local absolute path in the files below `root`, with the
 * file relative to `root`, in the order of the file paths.
 * @param {string} root The directory of the packed files.
 * @returns {Promise<string[]>}
 */
export async function scanLocalPaths(root) {
  const entries = await readdir(root, { recursive: true, withFileTypes: true });
  const files = entries
    .filter((entry) => entry.isFile())
    .map((entry) => relative(root, join(entry.parentPath, entry.name)))
    .toSorted();
  const reports = await Promise.all(
    files.map(async (file) =>
      findLocalPaths(await readFile(join(root, file), 'utf8')).map((path) => `${file}: ${path}`),
    ),
  );
  return reports.flat();
}

/**
 * Packs the package in `dir` into `destination`, unpacks the tarball into `unpackInto`, and
 * returns the directory of the packed files.
 * @param {string} dir The package directory.
 * @param {string} destination The directory the tarball goes into.
 * @param {string} unpackInto An empty directory to unpack the tarball into.
 * @returns {string}
 */
function packAndUnpack(dir, destination, unpackInto) {
  const output = execFileSync('pnpm', ['pack', '--json', '--pack-destination', destination], {
    cwd: dir,
    encoding: 'utf8',
  });
  const { filename } = JSON.parse(output);
  execFileSync('tar', ['-xzf', filename, '-C', unpackInto]);
  return join(unpackInto, PACKED_ROOT);
}

/**
 * Packs the package `name` of `packages/` into `destination` and checks the packed files.
 * @param {string} name The directory name of the package.
 * @param {string} destination The directory the tarball goes into.
 * @returns {Promise<{ readonly passes: string[]; readonly errors: string[] }>} The lines to
 * print for the checks that passed and for the problems found.
 */
async function checkPackage(name, destination) {
  const unpackInto = join(destination, name);
  await mkdir(unpackInto);
  const packed = packAndUnpack(join(PACKAGES_DIR, name), destination, unpackInto);
  const leaks = findLeaks(await readFile(join(unpackInto, PACKED_MANIFEST), 'utf8'));
  const localPaths = await scanLocalPaths(packed);
  return {
    passes: [
      ...(leaks.length === 0 ? [`${name}: no workspace: or catalog: specifier`] : []),
      ...(localPaths.length === 0 ? [`${name}: no local absolute path in the packed files`] : []),
    ],
    errors: [
      ...(leaks.length > 0
        ? [`${name}: the packed package.json contains ${leaks.join(', ')}`]
        : []),
      ...localPaths.map((report) => `${name}: a packed file contains a local path: ${report}`),
    ],
  };
}

/**
 * Packs every package of `packages/` and prints its result.
 * @returns {Promise<boolean>} Whether every packed package.json is free of leaks and every
 * packed file is free of local absolute paths.
 */
async function main() {
  const destination = await mkdtemp(join(tmpdir(), 'prismdeck-pack-'));
  try {
    const entries = await readdir(PACKAGES_DIR, { withFileTypes: true });
    const results = await Promise.all(
      entries
        .filter((candidate) => candidate.isDirectory())
        .map((entry) => checkPackage(entry.name, destination)),
    );
    for (const { passes, errors } of results) {
      for (const line of passes) {
        stdout.write(`${line}\n`);
      }
      for (const line of errors) {
        stderr.write(`${line}\n`);
      }
    }
    return results.every(({ errors }) => errors.length === 0);
  } finally {
    await rm(destination, { recursive: true, force: true });
  }
}

if (argv[1] === fileURLToPath(import.meta.url) && !(await main())) {
  exit(1);
}
