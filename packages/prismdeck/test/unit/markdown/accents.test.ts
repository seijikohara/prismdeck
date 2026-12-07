import { PRESETS } from '../../../src/config/presets.ts';
import { assignAccents, SPECTRUM } from '../../../src/markdown/accents.ts';

test('equals the spectrum of the neon preset', () => {
  expect(SPECTRUM).toEqual(PRESETS.neon.colors.spectrum);
  expect(SPECTRUM).toHaveLength(9);
});

test('gives default slides the spectrum in order and closes the loop', () => {
  const out = assignAccents([
    { layout: 'cover' },
    { layout: 'default' },
    { layout: 'default' },
    { layout: 'end' },
  ]);
  expect(out[0]).toEqual({ accent: { a: '#ff2bd6', b: '#ff5a1f' }, spectrum: true });
  expect(out[1]).toEqual({ accent: { a: '#ff2bd6', b: '#a033ff' }, spectrum: false });
  expect(out[2]).toEqual({ accent: { a: '#a033ff', b: '#ff2bd6' }, spectrum: false });
  expect(out[3]).toEqual({ accent: { a: '#ff2bd6', b: '#ff5a1f' }, spectrum: true });
});

test('wraps after nine colors', () => {
  const out = assignAccents(Array.from({ length: 11 }, () => ({ layout: 'default' as const })));
  expect(out[8]?.accent).toEqual({ a: '#ff5a1f', b: '#ff2bd6' });
  expect(out[9]?.accent).toEqual({ a: '#ff2bd6', b: '#a033ff' });
  expect(out[10]?.accent).toEqual({ a: '#a033ff', b: '#ff2bd6' });
});

test('a single color override moves the previous b; a pair stays fixed; spectrum sets spectrum', () => {
  const out = assignAccents([
    { layout: 'default' },
    { layout: 'default', accent: '#123456' },
    { layout: 'default', accent: ['#000000', '#ffffff'] },
    { layout: 'default', accent: 'spectrum' },
    { layout: 'default' },
  ]);
  expect(out[0]?.accent).toEqual({ a: '#ff2bd6', b: '#123456' });
  expect(out[1]?.accent).toEqual({ a: '#123456', b: '#3d5cff' });
  expect(out[2]).toEqual({ accent: { a: '#000000', b: '#ffffff' }, spectrum: false });
  expect(out[3]).toEqual({ accent: { a: '#ff2bd6', b: '#ff5a1f' }, spectrum: true });
  expect(out[4]?.accent).toEqual({ a: '#00f0e0', b: '#ff2bd6' });
});

test('takes the colors from the given spectrum', () => {
  const out = assignAccents(
    [{ layout: 'cover' }, { layout: 'default' }, { layout: 'default' }],
    ['#111111', '#222222', '#333333'],
  );
  expect(out[0]?.accent).toEqual({ a: '#111111', b: '#333333' });
  expect(out[1]?.accent).toEqual({ a: '#111111', b: '#222222' });
  expect(out[2]?.accent).toEqual({ a: '#222222', b: '#111111' });
});

test('applies a color or a pair on a cover or end slide instead of the spectrum', () => {
  const out = assignAccents([
    { layout: 'cover', accent: '#123456' },
    { layout: 'end', accent: ['#000000', '#ffffff'] },
  ]);
  expect(out[0]).toEqual({ accent: { a: '#123456', b: '#ff5a1f' }, spectrum: false });
  expect(out[1]).toEqual({ accent: { a: '#000000', b: '#ffffff' }, spectrum: false });
});
