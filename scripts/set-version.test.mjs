import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isSemver, packedManifestProblems, prereleaseTag, setVersion } from './set-version.mjs';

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

test('never derives latest for a prerelease and ignores build metadata', () => {
  assert.equal(prereleaseTag('1.0.0-latest.1'), 'next');
  assert.equal(prereleaseTag('1.0.0-.1'), 'next');
  assert.equal(prereleaseTag('1.0.0-rc.2+build.5'), 'rc');
  assert.equal(prereleaseTag('1.0.0+build.5'), null);
});

test('sets the version and keeps the rest of package.json', () => {
  const manifest =
    '{\n  "name": "prismdeck",\n  "version": "0.0.0",\n  "files": [\n    "dist"\n  ]\n}\n';
  assert.equal(
    setVersion(manifest, '0.1.0'),
    '{\n  "name": "prismdeck",\n  "version": "0.1.0",\n  "files": [\n    "dist"\n  ]\n}\n',
  );
});

test('rejects a version that is not semver', () => {
  assert.throws(() => setVersion('{"version": "0.0.0"}', '1.0'), /1\.0/);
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
