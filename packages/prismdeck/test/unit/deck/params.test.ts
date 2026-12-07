import { parseDevParams } from '../../../src/runtime/deck/params.ts';

function parse(search: string) {
  return parseDevParams(new URLSearchParams(search));
}

test('reads nothing from an empty query', () => {
  expect(parse('')).toEqual({
    transition: null,
    freeze: null,
    seed: null,
    space: null,
    background: null,
    forceStatic: false,
    stage: null,
  });
});

test('reads every development parameter', () => {
  expect(
    parse(
      '?transition=glitch-slit&freeze=0.25&seed=42&space=helix&bg=nebula&mode=fallback&stage=fixed',
    ),
  ).toEqual({
    transition: 'glitch-slit',
    freeze: 0.25,
    seed: 42,
    space: 'helix',
    background: 'nebula',
    forceStatic: true,
    stage: 'fixed',
  });
});

test('reads ?freeze= as a progress from 0 to 1', () => {
  expect(parse('?freeze=0.5').freeze).toBe(0.5);
  expect(parse('?freeze=0').freeze).toBe(0);
  expect(parse('?freeze=1').freeze).toBe(1);
  expect(parse('?freeze=.75').freeze).toBe(0.75);
  const invalid = ['2', '-0.5', '', 'x', '0x1', '1e-1', 'NaN', 'Infinity'];
  expect(invalid.map((value) => [value, parse(`?freeze=${value}`).freeze])).toEqual(
    invalid.map((value) => [value, null]),
  );
});

test('reads ?transition= as a page move only', () => {
  expect(parse('?transition=particles').transition).toBe('particles');
  const invalid = ['shatter', 'random', 'grand-tour', 'swoop', 'Particles'];
  expect(invalid.map((value) => [value, parse(`?transition=${value}`).transition])).toEqual(
    invalid.map((value) => [value, null]),
  );
});

test('reads ?seed= as an unsigned 32-bit integer', () => {
  expect(parse('?seed=0').seed).toBe(0);
  expect(parse('?seed=4294967295').seed).toBe(4_294_967_295);
  const invalid = ['4294967296', '-1', '1.5', '', 'abc', '0x10'];
  expect(invalid.map((value) => [value, parse(`?seed=${value}`).seed])).toEqual(
    invalid.map((value) => [value, null]),
  );
});

test('reads the ids of ?space=, ?bg= and ?stage=, and ignores unknown values', () => {
  expect(parse('?space=ring&bg=bokeh&stage=fit')).toMatchObject({
    space: 'ring',
    background: 'bokeh',
    stage: 'fit',
  });
  expect(parse('?space=grid&bg=stars&stage=wide')).toMatchObject({
    space: null,
    background: null,
    stage: null,
  });
});

test('forces the static display with ?mode=fallback only', () => {
  expect(parse('?mode=fallback').forceStatic).toBe(true);
  expect(parse('?mode=canvas').forceStatic).toBe(false);
  expect(parse('?mode=Fallback').forceStatic).toBe(false);
});
