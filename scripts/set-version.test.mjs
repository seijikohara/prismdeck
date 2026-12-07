import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { execPath } from 'node:process';
import { fileURLToPath } from 'node:url';
import {
  isSemver,
  packedManifestProblems,
  prereleaseTag,
  releaseVersionProblem,
  setVersion,
} from './set-version.mjs';

const SCRIPT = fileURLToPath(new URL('./set-version.mjs', import.meta.url));

/**
 * Runs the command line of set-version.mjs.
 * @param {string[]} args
 */
function run(args) {
  return spawnSync(execPath, [SCRIPT, ...args], { encoding: 'utf8' });
}

test('validates semver and derives the prerelease dist-tag', () => {
  assert.equal(isSemver('1.0.0-beta.1'), true);
  assert.equal(isSemver('1.0'), false);
  assert.equal(prereleaseTag('1.0.0-beta.1'), 'beta');
  assert.equal(prereleaseTag('1.0.0-1'), 'next');
  assert.equal(prereleaseTag('1.0.0'), null);
});

test('accepts build metadata and rejects other shapes', () => {
  assert.equal(isSemver('1.2.3+build.5'), true);
  assert.equal(isSemver('1.2.3-rc.1+build.5'), true);
  assert.equal(isSemver('v1.2.3'), false);
  assert.equal(isSemver('1.2.3-'), false);
  assert.equal(isSemver('1.2.3 '), false);
});

test('rejects empty identifiers and leading zeros in numeric identifiers', () => {
  assert.equal(isSemver('1.0.0-.1'), false);
  assert.equal(isSemver('1.0.0-beta..1'), false);
  assert.equal(isSemver('1.0.0-beta.'), false);
  assert.equal(isSemver('01.0.0'), false);
  assert.equal(isSemver('1.00.0'), false);
  assert.equal(isSemver('1.0.00'), false);
  assert.equal(isSemver('1.0.0-01'), false);
  assert.equal(isSemver('1.0.0-beta.01'), false);
  assert.equal(isSemver('1.0.0+'), false);
  assert.equal(isSemver('1.0.0-0a.01b'), true);
  assert.equal(isSemver('1.0.0-rc.0'), true);
  assert.equal(isSemver('1.0.0+001'), true);
});

test('never derives latest for a prerelease and ignores build metadata', () => {
  assert.equal(prereleaseTag('1.0.0-latest.1'), 'next');
  assert.equal(prereleaseTag('1.0.0-rc.2+build.5'), 'rc');
  assert.equal(prereleaseTag('1.0.0+build.5'), null);
});

test('accepts the release versions that npm publishes unchanged', () => {
  for (const version of [
    '0.1.0',
    '1.0.0-beta.1',
    '1.0.0-rc.0',
    '1.0.0-1',
    '1.0.0-latest.1',
    '1.0.0-next.2',
    '1.0.0-v.1',
    '1.0.0-v01.1',
    '1.0.0-vx1.1',
    '1.0.0-xx.1',
    '1.0.0-V2.1',
    '1.0.0-x-1.1',
    '1.0.0-v9007199254740991.1',
  ]) {
    assert.equal(releaseVersionProblem(version), null, version);
  }
});

test('rejects versions that are not semver', () => {
  for (const version of ['1.0', 'v1.0.0', '1.0.0-.1', '01.0.0', '1.0.0-01']) {
    assert.match(releaseVersionProblem(version) ?? '', /not semver/, version);
  }
});

test('rejects build metadata, which npm drops from the published version', () => {
  assert.match(releaseVersionProblem('1.0.0+build.5') ?? '', /build metadata/);
  assert.match(releaseVersionProblem('1.0.0-rc.1+build.5') ?? '', /build metadata/);
});

test('rejects a prerelease whose dist-tag npm reads as a semver range', () => {
  for (const [version, tag] of [
    ['1.0.0-x.1', 'x'],
    ['1.0.0-X', 'X'],
    ['1.0.0-vx.1', 'vx'],
    ['1.0.0-vvX.1', 'vvX'],
    ['1.0.0-v2.0', 'v2'],
    ['1.0.0-v0', 'v0'],
    ['1.0.0-vv10.1', 'vv10'],
    ['1.0.0-v9007199254740990.1', 'v9007199254740990'],
  ]) {
    const problem = releaseVersionProblem(version) ?? '';
    assert.match(problem, /semver range/, version);
    assert.ok(problem.includes(`"${tag}"`), `${version}: ${problem}`);
  }
});

test('sets the version and keeps the rest of package.json', () => {
  const manifest =
    '{\n  "name": "prismdeck",\n  "version": "0.0.0",\n  "files": [\n    "dist"\n  ]\n}\n';
  assert.equal(
    setVersion(manifest, '0.1.0'),
    '{\n  "name": "prismdeck",\n  "version": "0.1.0",\n  "files": [\n    "dist"\n  ]\n}\n',
  );
});

test('rejects a version that is not a release version', () => {
  assert.throws(() => setVersion('{"version": "0.0.0"}', '1.0'), /1\.0/);
  assert.throws(() => setVersion('{"version": "0.0.0"}', '1.0.0+build.5'), /build metadata/);
  assert.throws(() => setVersion('{"version": "0.0.0"}', '1.0.0-x.1'), /semver range/);
});

test('prints the dist-tag and fails on a version that is not a release version', () => {
  assert.deepEqual(
    [run(['--dist-tag', '1.0.0-beta.1']).status, run(['--dist-tag', '1.0.0-beta.1']).stdout],
    [0, 'beta\n'],
  );
  assert.equal(run(['--dist-tag', '1.0.0']).stdout, '\n');
  for (const version of ['1.0.0+build.5', '1.0.0-x.1', '01.0.0']) {
    const result = run(['--dist-tag', version]);
    assert.equal(result.status, 1, version);
    assert.equal(result.stdout, '', version);
    assert.ok(result.stderr.includes(version), result.stderr);
  }
  assert.equal(run(['--dist-tag']).status, 1);
});

test('reports a packed version mismatch and workspace-only specifiers', () => {
  assert.deepEqual(
    packedManifestProblems(
      JSON.stringify({ version: '0.0.0', dependencies: { prismdeck: 'workspace:*' } }),
      '0.1.0',
    ),
    ['version is 0.0.0, expected 0.1.0', 'contains prismdeck@workspace:*'],
  );
  assert.deepEqual(
    packedManifestProblems(
      JSON.stringify({ version: '0.1.0', dependencies: { a: '^1.0.0' } }),
      '0.1.0',
    ),
    [],
  );
});
