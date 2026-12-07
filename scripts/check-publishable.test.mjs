import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findLeaks } from './check-publishable.mjs';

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
