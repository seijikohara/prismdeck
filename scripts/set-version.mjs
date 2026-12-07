// Validates a release version and sets it in the package.json of every package.
// Usage:
//   node scripts/set-version.mjs <version>                       sets the version of every package
//   node scripts/set-version.mjs --dist-tag <version>            prints the npm dist-tag of a
//                                                                prerelease, or an empty line
//   node scripts/set-version.mjs --check-packed <version> <tgz>…  checks packed package.json files
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { argv, exit, stderr, stdout } from 'node:process';
import { fileURLToPath } from 'node:url';
import { PACKED_MANIFEST, findLeaks } from './check-publishable.mjs';

/** The release version pattern of the publish workflow: semver 2.0.0 without a leading `v`. */
const SEMVER_PATTERN = /^[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?$/;

/** The dist-tag of a prerelease whose first identifier is empty, numeric or `latest`. */
const FALLBACK_PRERELEASE_TAG = 'next';

/** The dist-tag that npm installs by default; a prerelease never takes it. */
const DEFAULT_DIST_TAG = 'latest';

const NUMERIC_PATTERN = /^[0-9]+$/;

const PACKAGES_DIR = fileURLToPath(new URL('../packages/', import.meta.url));

const JSON_INDENT = 2;

/**
 * Returns whether a version is a release version that the publish workflow accepts.
 * @param {string} version
 * @returns {boolean}
 */
export function isSemver(version) {
  return SEMVER_PATTERN.test(version);
}

/**
 * Returns the npm dist-tag of a prerelease: the first prerelease identifier, or `next` when that
 * identifier is empty, numeric or `latest`. Returns `null` for a release without a prerelease.
 * @param {string} version A version that {@link isSemver} accepts.
 * @returns {string | null}
 */
export function prereleaseTag(version) {
  const match = SEMVER_PATTERN.exec(version);
  if (!match) {
    throw new Error(`Invalid version "${version}"`);
  }
  const prerelease = match[1];
  if (prerelease === undefined) {
    return null;
  }
  const [id = ''] = prerelease.slice(1).split('.');
  return id === '' || NUMERIC_PATTERN.test(id) || id === DEFAULT_DIST_TAG
    ? FALLBACK_PRERELEASE_TAG
    : id;
}

/**
 * Returns the text of a package.json with its `version` set, formatted with two spaces and a
 * final newline.
 * @param {string} packageJson The text of a package.json.
 * @param {string} version A version that {@link isSemver} accepts.
 * @returns {string}
 */
export function setVersion(packageJson, version) {
  if (!isSemver(version)) {
    throw new Error(`Invalid version "${version}"`);
  }
  const pkg = JSON.parse(packageJson);
  pkg.version = version;
  return `${JSON.stringify(pkg, null, JSON_INDENT)}\n`;
}

/**
 * Returns the problems of a packed package.json: a version other than `version`, and every
 * `workspace:` or `catalog:` specifier.
 * @param {string} manifest The text of the packed package.json.
 * @param {string} version The expected version.
 * @returns {string[]}
 */
export function packedManifestProblems(manifest, version) {
  const actual = JSON.parse(manifest).version;
  return [
    ...(actual === version ? [] : [`version is ${actual}, expected ${version}`]),
    ...findLeaks(manifest).map((leak) => `contains ${leak}`),
  ];
}

/**
 * Sets the version of every package of `packages/`.
 * @param {string} version
 */
function setPackageVersions(version) {
  const dirs = readdirSync(PACKAGES_DIR, { withFileTypes: true }).filter((e) => e.isDirectory());
  for (const dir of dirs) {
    const file = join(PACKAGES_DIR, dir.name, 'package.json');
    writeFileSync(file, setVersion(readFileSync(file, 'utf8'), version));
    stdout.write(`${dir.name}: ${version}\n`);
  }
}

/**
 * Checks the package.json inside each tarball and prints the result.
 * @param {string} version
 * @param {string[]} tarballs
 * @returns {boolean} Whether every tarball passes.
 */
function checkPacked(version, tarballs) {
  let clean = true;
  for (const tarball of tarballs) {
    const manifest = execFileSync('tar', ['-xzOf', tarball, PACKED_MANIFEST], { encoding: 'utf8' });
    const problems = packedManifestProblems(manifest, version);
    if (problems.length > 0) {
      stderr.write(`${tarball}: ${problems.join('; ')}\n`);
      clean = false;
    } else {
      stdout.write(`${tarball}: version ${version}, no workspace: or catalog: specifier\n`);
    }
  }
  return clean;
}

/**
 * Runs the command line and returns its exit code.
 * @param {string[]} args
 * @returns {number}
 */
function main(args) {
  const [first, version, ...rest] = args;
  if (first === '--dist-tag' || first === '--check-packed') {
    if (version === undefined || !isSemver(version)) {
      stderr.write(`Invalid version "${version ?? ''}"\n`);
      return 1;
    }
    if (first === '--dist-tag') {
      stdout.write(`${prereleaseTag(version) ?? ''}\n`);
      return 0;
    }
    if (rest.length === 0) {
      stderr.write('No tarball to check\n');
      return 1;
    }
    return checkPacked(version, rest) ? 0 : 1;
  }
  if (first === undefined || !isSemver(first)) {
    stderr.write(`Invalid version "${first ?? ''}"\n`);
    return 1;
  }
  setPackageVersions(first);
  return 0;
}

if (argv[1] === fileURLToPath(import.meta.url)) {
  exit(main(argv.slice(2)));
}
