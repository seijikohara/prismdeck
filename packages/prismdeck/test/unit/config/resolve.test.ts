import { checkHeadmatter, PRESETS, presetCss, resolveOptions } from '../../../src/config/index.ts';
import { PAGE_MOVE_IDS } from '../../../src/deck-data.ts';

test('applies headmatter over config over preset', () => {
  const options = resolveOptions({ background: 'nebula', seed: 1 }, { background: 'bokeh' });
  expect(options).toMatchObject({
    background: 'bokeh',
    seed: 1,
    effect: 'random',
    space: 'constellation',
    variant: 'keynote',
    stage: 'fit',
    presenter: false,
    codeTheme: 'github-dark',
    lang: 'en',
  });
  expect(options.effects).toEqual(PAGE_MOVE_IDS);
});

test('takes the deck title from the headmatter, then the config, else null', () => {
  expect(resolveOptions({ title: 'Config' }, { title: 'Head' }).title).toBe('Head');
  expect(resolveOptions({ title: 'Config' }, {}).title).toBe('Config');
  expect(resolveOptions({}, {}).title).toBeNull();
});

test('resolves the config-only keys from deck.config.ts and the preset', () => {
  expect(
    resolveOptions({ preset: 'neon', stage: 'fixed', presenter: true, codeTheme: 'nord' }, {}),
  ).toEqual({
    title: null,
    lang: 'en',
    background: 'aurora',
    effect: 'random',
    effects: PAGE_MOVE_IDS,
    seed: null,
    space: 'constellation',
    variant: 'keynote',
    stage: 'fixed',
    presenter: true,
    codeTheme: 'nord',
  });
});

test('keeps a seed of 0 and the headmatter moves over the config moves', () => {
  const options = resolveOptions(
    { seed: 5, effects: ['particles'], effect: 'particles' },
    { seed: 0, effects: ['page-curl', 'neon-burn'] },
  );
  expect(options.seed).toBe(0);
  expect(options.effects).toEqual(['page-curl', 'neon-burn']);
  expect(options.effect).toBe('particles');
});

test('splits the headmatter into deck keys and slide keys', () => {
  const { value } = checkHeadmatter(
    {
      title: 'T',
      layout: 'cover',
      background: 'aurora',
      effect: 'particles',
    },
    's',
  );
  expect(value.deck).toEqual({
    title: 'T',
    background: 'aurora',
    effect: 'particles',
  });
  expect(value.slide).toEqual({
    title: 'T',
    layout: 'cover',
    effect: 'particles',
  });
});

test('the neon preset sets the colors, the fonts and the background', () => {
  expect(PRESETS.neon.colors).toMatchObject({
    ink: '#000000',
    text: '#f5f5f7',
    text2: '#a1a1a6',
    text3: '#8e8e93',
  });
  expect(PRESETS.neon.colors.spectrum).toEqual([
    '#ff2bd6',
    '#a033ff',
    '#3d5cff',
    '#00a8ff',
    '#00f0e0',
    '#3dff6e',
    '#c8ff00',
    '#ffc800',
    '#ff5a1f',
  ]);
  expect(PRESETS.neon.fonts.stylesheets).toContain('@fontsource/dela-gothic-one/400.css');
  expect(PRESETS.neon.fonts.stylesheets).toEqual([
    '@fontsource/zen-kaku-gothic-new/400.css',
    '@fontsource/zen-kaku-gothic-new/700.css',
    '@fontsource/zen-kaku-gothic-new/900.css',
    '@fontsource/dela-gothic-one/400.css',
    '@fontsource/m-plus-1-code/400.css',
    '@fontsource/m-plus-1-code/500.css',
  ]);
  expect(PRESETS.neon.fonts.body).toMatch(/^'Zen Kaku Gothic New', /);
  expect(PRESETS.neon.fonts.display).toMatch(/^'Dela Gothic One', /);
  expect(PRESETS.neon.fonts.code).toMatch(/^'M PLUS 1 Code', /);
  expect(PRESETS.neon.options.background).toBe('aurora');
});

test('presetCss writes the color and font tokens of a preset', () => {
  const css = presetCss(PRESETS.neon);
  expect(css).toContain('--text-3: #8e8e93;');
  expect(css).toContain('--font-display:');
  expect(css).toMatch(/^:root \{\n[\s\S]*\n\}\n$/);
  for (const token of [
    '--ink: #000000;',
    '--text: #f5f5f7;',
    '--text-2: #a1a1a6;',
    `--font-body: ${PRESETS.neon.fonts.body};`,
    `--font-display: ${PRESETS.neon.fonts.display};`,
    `--font-code: ${PRESETS.neon.fonts.code};`,
  ]) {
    expect(css).toContain(token);
  }
});
