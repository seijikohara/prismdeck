import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { findLeaks, findLocalPaths, scanLocalPaths } from './check-publishable.mjs';

test('finds workspace: and catalog: specifiers', () => {
  assert.deepEqual(
    findLeaks(JSON.stringify({ dependencies: { a: 'workspace:*', b: 'catalog:', c: '^1.0.0' } })),
    ['a@workspace:*', 'b@catalog:'],
  );
});

test('checks every dependency field', () => {
  assert.deepEqual(
    findLeaks(
      JSON.stringify({
        devDependencies: { d: 'workspace:^' },
        peerDependencies: { p: 'catalog:default' },
        optionalDependencies: { o: 'workspace:~' },
      }),
    ),
    ['d@workspace:^', 'p@catalog:default', 'o@workspace:~'],
  );
});

test('ignores the specifiers outside the dependency fields', () => {
  assert.deepEqual(
    findLeaks(JSON.stringify({ name: 'x', scripts: { build: 'workspace:build' } })),
    [],
  );
});

test('finds home directories, file URLs and drive-letter paths', () => {
  assert.deepEqual(
    findLocalPaths(
      [
        'const a = "/Users/example/deck/slides.md";',
        "import b from '/home/example/src/b.ts';",
        '//# sourceURL=file:///opt/build/c.js',
        'const d = "C:\\work\\d.ts"; const e = `D:/work/e.ts`;',
      ].join('\n'),
    ),
    [
      '/Users/example/deck/slides.md',
      '/home/example/src/b.ts',
      'file:///opt/build/c.js',
      'C:\\work\\d.ts',
      'D:/work/e.ts',
    ],
  );
});

test('accepts URLs, data URIs and relative paths', () => {
  assert.deepEqual(
    findLocalPaths(
      'fetch("https://example.com/a"); const b = "data:image/svg+xml,a"; import c from "./c.js"; const d = "/assets/d.js";',
    ),
    [],
  );
});

test('reports each packed file with the local paths it holds', async () => {
  const root = await mkdtemp(join(tmpdir(), 'check-publishable-'));
  try {
    await mkdir(join(root, 'dist'));
    await writeFile(join(root, 'dist', 'clean.js'), 'export const a = "./a.js";\n');
    await writeFile(join(root, 'dist', 'leak.js'), 'const b = "/home/example/b.ts";\n');
    await writeFile(join(root, 'README.md'), 'Open file:///tmp/c.html.\n');
    assert.deepEqual(await scanLocalPaths(root), [
      'README.md: file:///tmp/c.html.',
      `${join('dist', 'leak.js')}: /home/example/b.ts`,
    ]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
