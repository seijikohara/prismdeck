import { test } from 'node:test';
import assert from 'node:assert/strict';
import { insertSection, parseLog, renderSection } from './changelog.mjs';

test('groups commits and links nothing outside the repository', () => {
  const s = renderSection('0.1.0', '2026-12-20', [
    { header: 'feat(cli): add dev', hash: 'abc1234' },
    { header: 'fix: clamp hash', hash: 'def5678' },
    { header: 'chore(release): v0.0.9', hash: '0000000' },
  ]);
  assert.equal(
    s,
    '## [0.1.0] - 2026-12-20\n\n### Features\n\n- cli: add dev (abc1234)\n\n### Fixes\n\n- clamp hash (def5678)\n',
  );
});

test('orders the groups Features, Fixes, Performance, Other and keeps the commit order', () => {
  const s = renderSection('1.0.0-beta.1', '2026-12-21', [
    { header: 'docs: describe the presets', hash: '1111111' },
    { header: 'perf(gpu): reuse the bind groups', hash: '2222222' },
    { header: 'feat!: drop the legacy flag', hash: '3333333' },
    { header: 'fix(parser)!: reject an empty deck', hash: '4444444' },
    { header: 'Merge branch "topic"', hash: '5555555' },
    { header: 'feat(cli): add preview', hash: '6666666' },
  ]);
  assert.equal(
    s,
    [
      '## [1.0.0-beta.1] - 2026-12-21',
      '',
      '### Features',
      '',
      '- **Breaking:** drop the legacy flag (3333333)',
      '- cli: add preview (6666666)',
      '',
      '### Fixes',
      '',
      '- **Breaking:** parser: reject an empty deck (4444444)',
      '',
      '### Performance',
      '',
      '- gpu: reuse the bind groups (2222222)',
      '',
      '### Other',
      '',
      '- docs: describe the presets (1111111)',
      '- Merge branch "topic" (5555555)',
      '',
    ].join('\n'),
  );
});

test('states that a version without commits has no changes', () => {
  assert.equal(
    renderSection('0.1.1', '2026-12-22', [{ header: 'chore(release): v0.1.0', hash: '7777777' }]),
    '## [0.1.1] - 2026-12-22\n\nNo changes.\n',
  );
});

test('inserts below Unreleased', () => {
  const changelog = [
    '# Changelog',
    '',
    'Format note.',
    '',
    '## [Unreleased]',
    '',
    '## [0.0.9] - 2026-12-10',
    '',
    '### Fixes',
    '',
    '- old fix (aaaaaaa)',
    '',
  ].join('\n');
  const section = '## [0.1.0] - 2026-12-20\n\n### Features\n\n- add dev (abc1234)\n';
  assert.equal(
    insertSection(changelog, section),
    [
      '# Changelog',
      '',
      'Format note.',
      '',
      '## [Unreleased]',
      '',
      '## [0.1.0] - 2026-12-20',
      '',
      '### Features',
      '',
      '- add dev (abc1234)',
      '',
      '## [0.0.9] - 2026-12-10',
      '',
      '### Fixes',
      '',
      '- old fix (aaaaaaa)',
      '',
    ].join('\n'),
  );
});

test('inserts the first section when Unreleased ends the file', () => {
  const section = '## [0.1.0] - 2026-12-20\n\nNo changes.\n';
  assert.equal(
    insertSection('# Changelog\n\n## [Unreleased]\n', section),
    '# Changelog\n\n## [Unreleased]\n\n## [0.1.0] - 2026-12-20\n\nNo changes.\n',
  );
});

test('fails without an Unreleased heading', () => {
  assert.throws(() => insertSection('# Changelog\n', '## [0.1.0] - 2026-12-20\n'), /Unreleased/);
});

test('parses the tab-separated hash and subject of each log line', () => {
  assert.deepEqual(parseLog('abc1234\tfeat: add dev\ndef5678\tfix: a\ttab\n\n'), [
    { hash: 'abc1234', header: 'feat: add dev' },
    { hash: 'def5678', header: 'fix: a\ttab' },
  ]);
});
