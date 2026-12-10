import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execPath } from 'node:process';
import { fileURLToPath } from 'node:url';
import {
  PUBLISH,
  SKIP,
  fileIntegrity,
  publishAction,
  registryIntegrity,
  tarballIntegrity,
} from './check-registry.mjs';

const SCRIPT = fileURLToPath(new URL('./check-registry.mjs', import.meta.url));

/** The sha512 integrity of zero bytes, as `openssl dgst -sha512 -binary | base64` prints it. */
const EMPTY_INTEGRITY =
  'sha512-z4PhNX7vuL3xVChQ1m2AB9Yg5AULVxXcg/SpIdNs6c5H0NE8XYXysP+DGNKHfuwvY7kxvUdBeoGlODJ6+SfaPg==';

const LOCAL = 'sha512-bG9jYWw=';
const OTHER = 'sha512-b3RoZXI=';

const dir = await mkdtemp(join(tmpdir(), 'check-registry-'));
after(() => rm(dir, { recursive: true, force: true }));

/** The output of `npm view <spec> dist.integrity --json` for a spec that npm does not hold. */
const E404_OUTPUT = JSON.stringify({
  error: { code: 'E404', summary: 'No match found for version 9.9.9', detail: '' },
});

test('computes the sha512 integrity in the form that npm reports', async () => {
  assert.equal(tarballIntegrity(Buffer.alloc(0)), EMPTY_INTEGRITY);
  const file = join(dir, 'empty.tgz');
  await writeFile(file, '');
  assert.equal(fileIntegrity(file), EMPTY_INTEGRITY);
});

test('reads the integrity that npm view prints as JSON', () => {
  assert.equal(
    registryIntegrity({ status: 0, stdout: JSON.stringify([LOCAL]), stderr: '' }),
    LOCAL,
  );
  assert.equal(registryIntegrity({ status: 0, stdout: JSON.stringify(LOCAL), stderr: '' }), LOCAL);
});

test('reads E404 as a version that npm does not hold', () => {
  assert.equal(
    registryIntegrity({ status: 1, stdout: E404_OUTPUT, stderr: 'npm error code E404' }),
    null,
  );
});

test('fails on any other npm error', () => {
  const e500 = JSON.stringify({ error: { code: 'E500', summary: 'Internal Server Error' } });
  assert.throws(
    () => registryIntegrity({ status: 1, stdout: e500, stderr: 'npm error code E500' }),
    /E500/,
  );
  assert.throws(
    () => registryIntegrity({ status: 1, stdout: '', stderr: 'npm error network ETIMEDOUT' }),
    /ETIMEDOUT/,
  );
  assert.throws(() => registryIntegrity({ status: null, stdout: '', stderr: '' }), /npm view/);
});

test('names npm and the cause when npm cannot start', () => {
  const error = Object.assign(new Error('spawnSync npm ENOENT'), { code: 'ENOENT' });
  assert.throws(
    () => registryIntegrity({ status: null, stdout: null, stderr: null, error }),
    (thrown) =>
      thrown instanceof Error &&
      thrown.message.includes('npm') &&
      thrown.message.includes('ENOENT') &&
      thrown.cause === error,
  );
});

test('fails with the missing npm command named when npm is not on the PATH', async () => {
  const tarball = join(dir, 'missing-npm.tgz');
  await writeFile(tarball, '');
  const emptyPath = await mkdtemp(join(tmpdir(), 'check-registry-path-'));
  after(() => rm(emptyPath, { recursive: true, force: true }));
  const result = spawnSync(execPath, [SCRIPT, 'prismdeck', '0.2.0', tarball], {
    encoding: 'utf8',
    env: { PATH: emptyPath },
  });
  assert.equal(result.status, 1);
  assert.equal(result.stdout, '');
  assert.match(result.stderr, /::error::prismdeck@0\.2\.0: .*npm.*ENOENT/);
  assert.doesNotMatch(result.stderr, /TypeError/);
});

test('fails on output that holds no single sha512 integrity', () => {
  for (const stdout of ['', '[]', JSON.stringify([LOCAL, OTHER]), JSON.stringify(['sha1-abc='])]) {
    assert.throws(() => registryIntegrity({ status: 0, stdout, stderr: '' }), /npm view/, stdout);
  }
});

test('publishes a version that npm does not hold', () => {
  assert.equal(publishAction('prismdeck@0.2.0', LOCAL, null), PUBLISH);
});

test('skips a version that npm holds with the same tarball', () => {
  assert.equal(publishAction('prismdeck@0.2.0', LOCAL, LOCAL), SKIP);
});

test('fails on a version that npm holds with another tarball', () => {
  assert.throws(
    () => publishAction('prismdeck@0.2.0', LOCAL, OTHER),
    (error) =>
      error instanceof Error &&
      error.message.includes('prismdeck@0.2.0') &&
      error.message.includes(LOCAL) &&
      error.message.includes(OTHER),
  );
});

test('fails without a package, a version and a tarball', () => {
  const result = spawnSync(execPath, [SCRIPT, 'prismdeck', '0.2.0'], { encoding: 'utf8' });
  assert.equal(result.status, 1);
  assert.equal(result.stdout, '');
  assert.match(result.stderr, /Usage/);
});
