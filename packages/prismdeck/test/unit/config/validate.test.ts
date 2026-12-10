import type { PrismdeckConfig, SlideKeys } from '../../../src/config/define.ts';
import {
  checkHeadmatter,
  checkSlideKeys,
  ConfigError,
  validateConfig,
} from '../../../src/config/index.ts';
import type { CheckedKey, ConfigOnlyKey, KeyTable } from '../../../src/config/validate.ts';

function catchError(run: () => unknown): ConfigError {
  try {
    run();
  } catch (error) {
    if (error instanceof ConfigError) {
      return error;
    }
    throw error;
  }
  throw new Error('expected a ConfigError, but nothing was thrown');
}

test('accepts the defaults of every key', () => {
  expect(
    validateConfig(
      {
        background: 'nebula',
        effects: ['particles', 'page-curl'],
        seed: 7,
        stage: 'fixed',
        presenter: true,
      },
      'deck.config.ts',
    ),
  ).toEqual({
    background: 'nebula',
    effects: ['particles', 'page-curl'],
    seed: 7,
    stage: 'fixed',
    presenter: true,
  });
});

test('accepts every key of deck.config.ts', () => {
  const config = {
    preset: 'neon',
    title: 'Shipping small',
    lang: 'ja-JP',
    background: 'bokeh',
    effect: 'glitch-slit',
    effects: ['neon-burn'],
    seed: 2 ** 32 - 1,
    space: 'helix',
    variant: 'monolith',
    stage: 'fit',
    presenter: false,
    codeTheme: 'github-light',
  };
  expect(validateConfig(config, 'deck.config.ts')).toEqual(config);
});

test('accepts random as the background in deck.config.ts and in the headmatter', () => {
  expect(validateConfig({ background: 'random' }, 'deck.config.ts')).toEqual({
    background: 'random',
  });
  const { value, issues } = checkHeadmatter({ background: 'random' }, 'slides.md headmatter');
  expect(issues).toEqual([]);
  expect(value.deck).toEqual({ background: 'random' });
});

test('collects every issue before it throws', () => {
  const error = catchError(() =>
    validateConfig({ background: 'galaxy', seed: -1, effects: [] }, 'deck.config.ts'),
  );
  expect(error).toBeInstanceOf(ConfigError);
  expect(error.issues.map((i) => i.path)).toEqual(['background', 'seed', 'effects']);
  expect(error.issues[0]?.message).toBe(
    'expected one of "random", "aurora", "nebula", "bokeh", received "galaxy"',
  );
});

test('lists each issue with its source and path in the error message', () => {
  const error = catchError(() =>
    validateConfig({ space: 'grid', presenter: 'yes' }, 'deck.config.ts'),
  );
  expect(error.message).toBe(
    [
      'deck.config.ts: space: expected one of "constellation", "helix", "ring", received "grid"',
      'deck.config.ts: presenter: expected a boolean, received "yes"',
    ].join('\n'),
  );
});

test('rejects a function or a non-object export', () => {
  expect(() => validateConfig(() => ({}), 'deck.config.ts')).toThrow(
    'deck.config.ts must export an object made with defineConfig()',
  );
  expect(() => validateConfig(null, 'deck.config.ts')).toThrow(
    'deck.config.ts must export an object made with defineConfig()',
  );
  expect(() => validateConfig(['neon'], 'deck.config.ts')).toThrow(ConfigError);
});

test('suggests the nearest key for an unknown key', () => {
  const error = catchError(() => validateConfig({ backgruond: 'aurora' }, 'deck.config.ts'));
  expect(error.issues[0]?.message).toBe('unknown key "backgruond"; did you mean "background"?');
});

test('reports an unknown key without a near key and without a suggestion', () => {
  const error = catchError(() => validateConfig({ transitionSpeed: 2 }, 'deck.config.ts'));
  expect(error.issues[0]?.message).toBe('unknown key "transitionSpeed"');
});

test('rejects slide keys in deck.config.ts', () => {
  const error = catchError(() => validateConfig({ layout: 'cover' }, 'deck.config.ts'));
  expect(error.issues[0]?.message).toBe('"layout" is valid in slides.md frontmatter only');
});

test('rejects config-only keys in the headmatter', () => {
  expect(checkHeadmatter({ presenter: true }, 'slides.md headmatter').issues[0]?.message).toBe(
    '"presenter" is valid in deck.config.ts only',
  );
  const { value, issues } = checkHeadmatter(
    { preset: 'neon', stage: 'fixed', codeTheme: 'nord', title: 'T' },
    'slides.md headmatter',
  );
  expect(issues.map((i) => i.path)).toEqual(['preset', 'stage', 'codeTheme']);
  expect(issues.every((i) => i.source === 'slides.md headmatter')).toBe(true);
  expect(value.deck).toEqual({ title: 'T' });
});

test('rejects deck keys and config-only keys in slide frontmatter', () => {
  const { value, issues } = checkSlideKeys(
    { background: 'nebula', presenter: true, glyph: '小' },
    'slides.md slide 2 (line 9)',
  );
  expect(issues.map((i) => i.message)).toEqual([
    '"background" is valid in the headmatter and deck.config.ts only',
    '"presenter" is valid in deck.config.ts only',
  ]);
  expect(value).toEqual({ glyph: '小' });
});

test('suggests the nearest slide key for an unknown slide key', () => {
  const { issues } = checkSlideKeys({ layuot: 'end' }, 's');
  expect(issues).toEqual([
    {
      source: 's',
      path: 'layuot',
      message: 'unknown key "layuot"; did you mean "layout"?',
    },
  ]);
});

test('rejects duplicate moves, seeds outside 0..2^32-1 and multi-grapheme glyphs', () => {
  const error = catchError(() =>
    validateConfig({ effects: ['particles', 'particles'], seed: 2 ** 32 }, 'deck.config.ts'),
  );
  expect(error.issues).toEqual([
    {
      source: 'deck.config.ts',
      path: 'effects[1]',
      message: 'duplicate move "particles"',
    },
    {
      source: 'deck.config.ts',
      path: 'seed',
      message: 'expected an integer from 0 to 4294967295, received 4294967296',
    },
  ]);
  expect(validateConfig({ seed: 0 }, 'deck.config.ts')).toEqual({ seed: 0 });
  expect(() => validateConfig({ seed: 1.5 }, 'deck.config.ts')).toThrow(ConfigError);

  const glyph = checkSlideKeys({ glyph: 'ab' }, 's');
  expect(glyph.issues).toEqual([
    {
      source: 's',
      path: 'glyph',
      message: 'expected one grapheme, received "ab"',
    },
  ]);
  expect(glyph.value).toEqual({});
  expect(checkSlideKeys({ glyph: '👩‍💻' }, 's').issues).toEqual([]);
});

test('tells to quote a number or a boolean given to a text key', () => {
  const hint = '; quote the value to make it text';
  const { issues } = checkSlideKeys({ glyph: 7, title: 2024, slab: true }, 's');
  expect(issues).toEqual([
    { source: 's', path: 'glyph', message: `expected one grapheme, received 7${hint}` },
    { source: 's', path: 'title', message: `expected a non-empty string, received 2024${hint}` },
    { source: 's', path: 'slab', message: `expected a non-empty string, received true${hint}` },
  ]);
  expect(checkSlideKeys({ glyph: '7', title: '2024', slab: 'true' }, 's').issues).toEqual([]);
  expect(checkSlideKeys({ title: '' }, 's').issues[0]?.message).toBe(
    'expected a non-empty string, received ""',
  );
});

test('rejects unknown moves in effects and effect', () => {
  const error = catchError(() =>
    validateConfig({ effect: 'fade', effects: ['particles', 'fade'] }, 'deck.config.ts'),
  );
  expect(error.issues.map((i) => i.path)).toEqual(['effect', 'effects[1]']);
  expect(error.issues[1]?.message).toBe(
    'expected one of "particles", "neon-burn", "pixel-disintegrate", "glitch-slit", "page-curl", "liquid-ripple", "scanline-wipe", received "fade"',
  );
});

test('rejects a language that is not a BCP 47 tag', () => {
  const { issues } = checkHeadmatter({ lang: 'english language' }, 's');
  expect(issues[0]?.message).toBe('expected a BCP 47 language tag, received "english language"');
  expect(checkHeadmatter({ lang: 'ja' }, 's').issues).toEqual([]);
});

test('accepts accent as a color, a pair or spectrum, and rejects other strings', () => {
  expect(checkSlideKeys({ accent: '#ff2bd6' }, 's')).toEqual({
    value: { accent: '#ff2bd6' },
    issues: [],
  });
  expect(checkSlideKeys({ accent: ['#000000', '#FFFFFF'] }, 's')).toEqual({
    value: { accent: ['#000000', '#FFFFFF'] },
    issues: [],
  });
  expect(checkSlideKeys({ accent: 'spectrum' }, 's')).toEqual({
    value: { accent: 'spectrum' },
    issues: [],
  });
  const expected = 'expected "#rrggbb", a pair ["#rrggbb", "#rrggbb"] or "spectrum"';
  expect(checkSlideKeys({ accent: 'red' }, 's').issues[0]?.message).toBe(
    `${expected}, received "red"`,
  );
  expect(checkSlideKeys({ accent: ['#000000'] }, 's').issues[0]?.message).toBe(
    `${expected}, received an array`,
  );
  expect(checkSlideKeys({ accent: '#fff' }, 's').issues).toHaveLength(1);
});

test('checks the types of layout, slab and recap', () => {
  const { value, issues } = checkSlideKeys(
    { layout: 'title', slab: '', recap: 'yes', title: 'Batch size' },
    's',
  );
  expect(issues.map((i) => [i.path, i.message])).toEqual([
    ['layout', 'expected one of "cover", "default", "end", received "title"'],
    ['slab', 'expected a non-empty string, received ""'],
    ['recap', 'expected a boolean, received "yes"'],
  ]);
  expect(value).toEqual({ title: 'Batch size' });
});

test('types the key tables so that a key without an entry does not compile', () => {
  expectTypeOf<CheckedKey>().toEqualTypeOf<keyof PrismdeckConfig | keyof SlideKeys>();
  expectTypeOf<ConfigOnlyKey>().toEqualTypeOf<'preset' | 'stage' | 'presenter' | 'codeTheme'>();
  // @ts-expect-error -- the table lacks an entry for `recap`, one of its keys
  const missing: KeyTable<'layout' | 'recap', boolean> = { layout: true };
  expect(missing).toEqual({ layout: true });
});
