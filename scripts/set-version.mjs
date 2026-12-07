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

/**
 * Semver 2.0.0 without a leading `v`: no empty identifier and no leading zero in a numeric
 * identifier. Group 1 holds the prerelease, group 2 the build metadata. The pattern is the one
 * that https://semver.org/#is-there-a-suggested-regular-expression-regex-to-check-a-semver-string
 * suggests, with non-capturing groups for the version core.
 */
const SEMVER_PATTERN =
  /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*)(?:\.(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*))*))?(?:\+([0-9a-zA-Z-]+(?:\.[0-9a-zA-Z-]+)*))?$/;

/** The dist-tag of a prerelease whose first identifier is numeric or `latest`. */
const FALLBACK_PRERELEASE_TAG = 'next';

/** The dist-tag that npm installs by default; a prerelease never takes it. */
const DEFAULT_DIST_TAG = 'latest';

const NUMERIC_PATTERN = /^[0-9]+$/;

/** A dist-tag that semver reads as the range of any version: `x` or `X` after any number of `v`. */
const ANY_VERSION_TAG_PATTERN = /^v*[xX]$/;

/** A dist-tag that semver reads as the range of one major version; group 1 holds the major. */
const MAJOR_RANGE_TAG_PATTERN = /^v+(0|[1-9][0-9]*)$/;

const PACKAGES_DIR = fileURLToPath(new URL('../packages/', import.meta.url));

const JSON_INDENT = 2;

/**
 * Returns whether a version is semver 2.0.0 without a leading `v`.
 * @param {string} version
 * @returns {boolean}
 */
export function isSemver(version) {
  return SEMVER_PATTERN.test(version);
}

/**
 * Returns the npm dist-tag of a prerelease: the first prerelease identifier, or `next` when that
 * identifier is numeric or `latest`. Returns `null` for a release without a prerelease.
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
  const [id = ''] = prerelease.split('.');
  return NUMERIC_PATTERN.test(id) || id === DEFAULT_DIST_TAG ? FALLBACK_PRERELEASE_TAG : id;
}

/**
 * Returns whether `npm publish` refuses a dist-tag as a semver range. npm refuses every tag that
 * `semver.validRange` accepts (https://github.com/npm/cli/blob/latest/lib/commands/publish.js).
 * A prerelease identifier holds only letters, digits and hyphens. Among those strings, semver 7
 * reads two shapes as ranges: `x` or `X` after any number of `v`, and a number without a leading
 * zero after one or more `v` (`v2` reads as `>=2.0.0 <3.0.0-0`). A number of
 * Number.MAX_SAFE_INTEGER or more is no range, because the upper bound of its range is no valid
 * version. A numeric identifier never reaches this check, because its dist-tag is `next`.
 * @param {string} tag A first prerelease identifier.
 * @returns {boolean}
 */
function isSemverRange(tag) {
  if (ANY_VERSION_TAG_PATTERN.test(tag)) {
    return true;
  }
  const major = MAJOR_RANGE_TAG_PATTERN.exec(tag)?.[1];
  return major !== undefined && Number(major) < Number.MAX_SAFE_INTEGER;
}

/**
 * Returns why the publish workflow cannot release a version, or `null` when it can. A release
 * version is semver without build metadata, because npm drops build metadata from the version it
 * publishes while the tag and the release would keep it, and its dist-tag is no semver range,
 * which npm refuses as a tag.
 * @param {string} version
 * @returns {string | null}
 */
export function releaseVersionProblem(version) {
  const match = SEMVER_PATTERN.exec(version);
  if (!match) {
    return `Invalid version "${version}": not semver 2.0.0 without a leading v`;
  }
  if (match[2] !== undefined) {
    return `Invalid version "${version}": build metadata is not allowed, because npm publishes the version without it`;
  }
  const tag = prereleaseTag(version);
  if (tag !== null && isSemverRange(tag)) {
    return `Invalid version "${version}": its dist-tag "${tag}" is a semver range, which npm refuses as a tag; start the prerelease with another identifier`;
  }
  return null;
}

/**
 * Returns the text of a package.json with its `version` set, formatted with two spaces and a
 * final newline.
 * @param {string} packageJson The text of a package.json.
 * @param {string} version A version that {@link releaseVersionProblem} accepts.
 * @returns {string}
 */
export function setVersion(packageJson, version) {
  const problem = releaseVersionProblem(version);
  if (problem !== null) {
    throw new Error(problem);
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
  const [first = '', version = '', ...rest] = args;
  if (first === '--dist-tag' || first === '--check-packed') {
    const problem = releaseVersionProblem(version);
    if (problem !== null) {
      stderr.write(`${problem}\n`);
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
  const problem = releaseVersionProblem(first);
  if (problem !== null) {
    stderr.write(`${problem}\n`);
    return 1;
  }
  setPackageVersions(first);
  return 0;
}

if (argv[1] === fileURLToPath(import.meta.url)) {
  exit(main(argv.slice(2)));
}
