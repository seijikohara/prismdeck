import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { SIZE_LIMITS_KB, gzipSizeKb, jsFiles, oversized } from './check-size.mjs';

const dir = await mkdtemp(join(tmpdir(), 'check-size-'));
after(() => rm(dir, { recursive: true, force: true }));

test('sets the limits of spec section 12', () => {
  assert.deepEqual(SIZE_LIMITS_KB, { prismdeck: 160, 'create-prismdeck': 20 });
});

test('sums the gzip size of each file in kB', async () => {
  const first = 'export const a = 1;\n'.repeat(50);
  const second = 'export function b() { return 2; }\n';
  await writeFile(join(dir, 'a.js'), first);
  await writeFile(join(dir, 'b.js'), second);
  const expected = (gzipSync(first).length + gzipSync(second).length) / 1000;
  assert.equal(gzipSizeKb([join(dir, 'a.js'), join(dir, 'b.js')]), expected);
});

test('lists the .js files of a directory tree', async () => {
  const root = join(dir, 'dist');
  await mkdir(join(root, 'nested'), { recursive: true });
  await writeFile(join(root, 'index.js'), '');
  await writeFile(join(root, 'index.d.ts'), '');
  await writeFile(join(root, 'nested', 'chunk.js'), '');
  await writeFile(join(root, 'nested', 'style.css'), '');
  assert.deepEqual(jsFiles(root), [join(root, 'index.js'), join(root, 'nested', 'chunk.js')]);
});

test('reports the packages above their limit', () => {
  assert.deepEqual(
    oversized(
      { prismdeck: 160.5, 'create-prismdeck': 20 },
      { prismdeck: 160, 'create-prismdeck': 20 },
    ),
    ['prismdeck'],
  );
});
