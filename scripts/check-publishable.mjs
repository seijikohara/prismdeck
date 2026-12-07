// Packs each package with `pnpm pack` and fails when a packed package.json still contains a
// `workspace:` or `catalog:` specifier, which the registry cannot resolve.
import { execFileSync } from 'node:child_process';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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
 * Packs the package in `dir` into `destination` and returns the packed package.json.
 * @param {string} dir The package directory.
 * @param {string} destination The directory the tarball goes into.
 * @returns {string}
 */
function packedManifest(dir, destination) {
  const output = execFileSync('pnpm', ['pack', '--json', '--pack-destination', destination], {
    cwd: dir,
    encoding: 'utf8',
  });
  const { filename } = JSON.parse(output);
  return execFileSync('tar', ['-xzOf', filename, PACKED_MANIFEST], { encoding: 'utf8' });
}

/**
 * Packs every package of `packages/` and prints its result.
 * @returns {Promise<boolean>} Whether every packed package.json is free of leaks.
 */
async function main() {
  const destination = await mkdtemp(join(tmpdir(), 'prismdeck-pack-'));
  let clean = true;
  try {
    const entries = await readdir(PACKAGES_DIR, { withFileTypes: true });
    for (const entry of entries.filter((candidate) => candidate.isDirectory())) {
      const leaks = findLeaks(packedManifest(join(PACKAGES_DIR, entry.name), destination));
      if (leaks.length > 0) {
        stderr.write(`${entry.name}: the packed package.json contains ${leaks.join(', ')}\n`);
        clean = false;
      } else {
        stdout.write(`${entry.name}: no workspace: or catalog: specifier\n`);
      }
    }
  } finally {
    await rm(destination, { recursive: true, force: true });
  }
  return clean;
}

if (argv[1] === fileURLToPath(import.meta.url) && !(await main())) {
  exit(1);
}
