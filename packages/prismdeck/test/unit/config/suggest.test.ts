import { suggestKey } from '../../../src/config/index.ts';

test('returns the nearest key within distance 2, else null', () => {
  expect(suggestKey('layuot', ['layout', 'title'])).toBe('layout');
  expect(suggestKey('zzz', ['layout'])).toBeNull();
});

test('prefers the nearer key, then the earlier key on a tie', () => {
  expect(suggestKey('seeds', ['speed', 'seed'])).toBe('seed');
  expect(suggestKey('bat', ['cat', 'hat'])).toBe('cat');
});

test('counts insertions, deletions and substitutions', () => {
  expect(suggestKey('efects', ['effects'])).toBe('effects');
  expect(suggestKey('effectss', ['effects'])).toBe('effects');
  expect(suggestKey('affect', ['effect'])).toBe('effect');
  expect(suggestKey('glyphs!!', ['glyph'])).toBeNull();
  expect(suggestKey('key', [])).toBeNull();
});
