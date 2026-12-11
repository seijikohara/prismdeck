import { readFileSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { ConfigError } from '../../../src/config/validate.ts';
import { PAGE_MOVE_IDS } from '../../../src/deck-data.ts';
import { MissingImageError } from '../../../src/markdown/assets.ts';
import { compileDeck, slideId, type ImageDirectories } from '../../../src/markdown/compile.ts';
import { SlidesSyntaxError } from '../../../src/markdown/split.ts';
import { removeTempDirectories, tempDirectory } from '../temp-directories.ts';

afterEach(async () => {
  await removeTempDirectories();
});

function fixture(name: string): string {
  return readFileSync(new URL(`../../fixtures/${name}/slides.md`, import.meta.url), 'utf8');
}

/** The text of the last HTML comment of the source, which the compiler reads as notes. */
function lastCommentText(source: string): string {
  const comments = [...source.matchAll(/<!--([\s\S]*?)-->/g)];
  const text = comments.at(-1)?.[1]?.trim();
  if (text === undefined) {
    throw new Error('the source holds no comment');
  }
  return text;
}

async function rejection(promise: Promise<unknown>): Promise<ConfigError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof ConfigError) {
      return error;
    }
    throw error;
  }
  throw new Error('expected a ConfigError, but the promise resolved');
}

function compile(source: string): ReturnType<typeof compileDeck> {
  return compileDeck({ source, file: 'slides.md', config: {} });
}

/** The lines of the warnings about a comment that opens mid-line and runs past its line. */
async function midlineCommentLines(source: string): Promise<number[]> {
  const { warnings } = await compile(source);
  return warnings
    .filter((warning) => warning.message.includes('opens in the middle of a line'))
    .map((warning) => warning.line);
}

test('warns about a comment that opens mid-line and runs past its line, and takes no note', async () => {
  const source = [
    '# One',
    '',
    'Text <!-- meant as a note',
    'that runs on -->',
    '---',
    '# Two',
    '',
    '- item <!--',
    '  in a list -->',
    '',
    '> quote <!-- in',
    '> a blockquote -->',
  ].join('\n');
  expect(await midlineCommentLines(source)).toEqual([3, 8, 11]);
  const { notes } = await compile(source);
  expect(notes.notes).toEqual([null, null]);
});

test('does not warn about comments that open a line, close on their line, or sit in code', async () => {
  const source = [
    '# One',
    '',
    'Text <!-- closed on its line --> and more',
    '',
    'A code span `<!--` that stays open',
    '',
    '```html',
    'text <!-- in a fence',
    '```',
    '',
    '<!--',
    'A note that opens a line',
    '-->',
  ].join('\n');
  expect(await midlineCommentLines(source)).toEqual([]);
  const { notes } = await compile(source);
  expect(notes.notes).toEqual(['<p>A note that opens a line</p>\n']);
});

test('compiles the fixture deck', async () => {
  const source = fixture('basic');
  const noteText = lastCommentText(source);
  const { deck, notes, warnings } = await compileDeck({ source, file: 'slides.md', config: {} });
  expect(deck.slides.map((s) => s.layout)).toEqual(['cover', 'default', 'end']);
  expect(deck.slides.map((s) => s.index)).toEqual([0, 1, 2]);
  expect(deck.slides.map((s) => s.title)).toEqual(['Shipping small', 'Batch size', 'Thank you']);
  expect(deck.title).toBe('Shipping small');
  expect(deck.lang).toBe('en');
  expect(deck.settings.background).toBe('aurora');
  expect(deck.settings.seed).toBe(7);
  expect(deck.slides[1]?.steps).toHaveLength(2);
  expect(deck.slides[1]?.steps[1]).toContain('<li>One concern per pull request</li>');
  expect(deck.slides[1]?.glyph).toBe('小');
  expect(deck.slides[1]?.slabHtml).toBe('Small batches fail small.');
  expect(deck.slides[2]?.recap).toBe(true);
  expect(deck.slides[0]?.recap).toBe(false);
  expect(notes.notes).toHaveLength(3);
  expect(notes.notes[0]).toBeNull();
  expect(notes.notes[1]).toContain('<p>');
  expect(notes.notes[1]).toContain(noteText);
  expect(notes.notes[2]).toBeNull();
  expect(JSON.stringify(deck)).not.toContain(notes.notes[1] ?? 'unreachable');
  expect(JSON.stringify(deck)).not.toContain(noteText);
  expect(warnings).toEqual([]);
});

test('takes the deck settings from the preset when no level sets them', async () => {
  const { deck } = await compile('# A\n---\n# B\n');
  expect(deck.settings).toEqual({
    background: 'random',
    effect: 'random',
    effects: PAGE_MOVE_IDS,
    seed: null,
    space: 'constellation',
    variant: 'keynote',
    stage: 'fit',
  });
  expect(deck.lang).toBe('en');
  expect(deck.slides.map((s) => s.effect)).toEqual(['random', 'random']);
});

test('applies deck.config.ts below the headmatter and slide keys above both', async () => {
  const { deck } = await compileDeck({
    source:
      '---\neffect: neon-burn\nspace: ring\n---\n# A\n---\neffect: page-curl\n---\n# B\n---\n# C\n',
    file: 'slides.md',
    config: { effect: 'particles', space: 'helix', variant: 'monolith', stage: 'fixed' },
  });
  expect(deck.settings.effect).toBe('neon-burn');
  expect(deck.settings.space).toBe('ring');
  expect(deck.settings.variant).toBe('monolith');
  expect(deck.settings.stage).toBe('fixed');
  expect(deck.slides.map((s) => s.effect)).toEqual(['neon-burn', 'page-curl', 'neon-burn']);
});

test('takes title from the first heading, else Slide n', async () => {
  const { deck } = await compile('# Hi\n---\ntext\n---\nintro\n\n## Later *one*\n');
  expect(deck.slides.map((s) => s.title)).toEqual(['Hi', 'Slide 2', 'Later one']);
  expect(deck.title).toBe('Hi');
});

test('reports issues of every slide in one ConfigError with line numbers', async () => {
  const error = await rejection(compile('# A\n---\nlayout: wide\n---\nb\n---\nefect: x\n---\nc\n'));
  expect(error.issues.map((i) => i.source)).toEqual([
    'slides.md slide 2 (line 3)',
    'slides.md slide 3 (line 7)',
  ]);
  expect(error.issues.map((i) => i.path)).toEqual(['layout', 'efect']);
});

test('reports headmatter issues with the slide issues', async () => {
  const error = await rejection(compile('---\nefect: x\n---\n# A\n---\nrecap: 1\n---\nb\n'));
  expect(error.issues.map((i) => i.source)).toEqual([
    'slides.md headmatter',
    'slides.md slide 2 (line 6)',
  ]);
});

test('uses the headmatter title as the deck title and slide 1 title', async () => {
  const { deck } = await compileDeck({
    source: '---\ntitle: Deck title\n---\n# Heading\n---\n# Two\n',
    file: 'slides.md',
    config: { title: 'Config title' },
  });
  expect(deck.title).toBe('Deck title');
  expect(deck.slides.map((s) => s.title)).toEqual(['Deck title', 'Two']);
});

test('uses the deck.config.ts title as the deck title only', async () => {
  const { deck } = await compileDeck({
    source: '# Heading\n',
    file: 'slides.md',
    config: { title: 'Config title' },
  });
  expect(deck.title).toBe('Config title');
  expect(deck.slides[0]?.title).toBe('Heading');
});

test('applies the headmatter slide keys to the first slide that survives splitting', async () => {
  const { deck } = await compile(
    '---\ntitle: Deck title\nglyph: A\nslab: Hero\n---\n---\ntitle: First\n---\n# Body\n---\n# Two\n',
  );
  expect(deck.title).toBe('Deck title');
  expect(deck.slides).toHaveLength(2);
  expect(deck.slides[0]?.title).toBe('First');
  expect(deck.slides[0]?.layout).toBe('cover');
  expect(deck.slides[0]?.glyph).toBe('A');
  expect(deck.slides[0]?.slabHtml).toBe('Hero');
});

test('reports a dropped headmatter slide issue against the first surviving slide', async () => {
  const error = await rejection(compile('---\ntitle: Deck\n---\n---\nefect: x\n---\n# Body\n'));
  expect(error.issues.map((i) => i.source)).toEqual(['slides.md slide 1 (line 5)']);
});

test('warns about undrawable content with the slide line', async () => {
  const { warnings } = await compile('# A\n---\n# B\n\n<img src="https://x.test/a.png">\n');
  expect(warnings).toEqual([
    {
      file: 'slides.md',
      line: 3,
      message: 'HTML in Canvas does not draw an <img> with the absolute URL "https://x.test/a.png"',
    },
  ]);
});

test('warns once per unknown code language and renders known ones', async () => {
  const { deck, warnings } = await compile(
    '# A\n---\n# B\n\n```nolang\nx\n```\n---\n# C\n\n```nolang\ny\n```\n\n```ts\nconst z = 1\n```\n',
  );
  expect(warnings).toEqual([
    {
      file: 'slides.md',
      line: 3,
      message: 'the code language "nolang" is unknown; its code renders as plain text',
    },
  ]);
  expect(deck.slides[2]?.steps[0]).toContain('class="shiki');
  expect(deck.slides[2]?.steps[0]).toContain('language-ts');
});

test('replaces relative images with numbered placeholders across slides', async () => {
  const { deck, assets } = await compile(
    '# A\n\n![one](./one.png)\n---\nslab: See ![two](./two.png)\n---\n# B\n\n![three](/three.png)\n',
  );
  expect(assets).toEqual([
    { placeholder: '__PRISMDECK_ASSET_0__', specifier: './one.png' },
    { placeholder: '__PRISMDECK_ASSET_1__', specifier: './two.png' },
  ]);
  expect(deck.slides[0]?.steps[0]).toContain('src="__PRISMDECK_ASSET_0__"');
  expect(deck.slides[1]?.slabHtml).toContain('src="__PRISMDECK_ASSET_1__"');
  expect(deck.slides[1]?.steps[0]).toContain('src="/three.png"');
});

test('imports images whose names hold non-ASCII characters or spaces by their file names', async () => {
  const { assets } = await compile('# A\n\n![Chart](./画像.png)\n\n![Photo](<./my image.png>)\n');
  expect(assets.map((asset) => asset.specifier)).toEqual(['./画像.png', './my image.png']);
});

/**
 * A deck directory with `public/logo.svg` and `images/chart.png`, and its public directory;
 * afterEach removes it.
 */
async function imageDirectories(): Promise<ImageDirectories> {
  const sourceDir = await tempDirectory('prismdeck-compile-');
  const publicDir = join(sourceDir, 'public');
  await mkdir(publicDir);
  await mkdir(join(sourceDir, 'images'));
  await writeFile(join(publicDir, 'logo.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>\n');
  await writeFile(join(sourceDir, 'images', 'chart.png'), '');
  return { sourceDir, publicDir };
}

test('imports a root-relative image of the public directory and warns about the others', async () => {
  const { deck, assets, warnings } = await compileDeck({
    // `/../images/chart.png` names a file outside the public directory.
    source:
      '# A\n\n![Logo](/logo.svg)\n---\n# B\n\n![Gone](/gone.png)\n\n![Up](/../images/chart.png)\n',
    file: 'slides.md',
    config: {},
    imageDirectories: await imageDirectories(),
  });
  expect(assets).toEqual([{ placeholder: '__PRISMDECK_ASSET_0__', specifier: '/logo.svg' }]);
  expect(deck.slides[0]?.steps[0]).toContain('src="__PRISMDECK_ASSET_0__"');
  expect(deck.slides[1]?.steps[0]).toContain('src="/gone.png"');
  expect(warnings.map((warning) => [warning.line, warning.message])).toEqual([
    [
      5,
      'the image "/gone.png" names no file in the public directory; its root-relative URL stays as written',
    ],
    [
      5,
      'the image "/../images/chart.png" names no file in the public directory; its root-relative URL stays as written',
    ],
  ]);
});

test('reports every relative image that names no file with its slide line', async () => {
  const error = await compileDeck({
    source:
      '# A\n\n![Chart](./images/chart.png)\n---\n# B\n\n![One](./one.png)\n\n![Two](<./two two.png>)\n',
    file: 'slides.md',
    config: {},
    imageDirectories: await imageDirectories(),
  }).catch((caught: unknown) => caught);
  expect(error).toBeInstanceOf(MissingImageError);
  expect(error instanceof Error ? error.message : error).toBe(
    'slides.md:5: image not found: ./one.png\nslides.md:5: image not found: ./two two.png',
  );
});

test('imports the images of the notes for the notes module only', async () => {
  const { deck, notes, assets, notesAssets, warnings } = await compileDeck({
    source:
      '# A\n\n![Chart](./images/chart.png)\n\n<!--\n![Note](./images/chart.png)\n\n![Logo](/logo.svg) ![Gone](/gone.png)\n-->\n',
    file: 'slides.md',
    config: {},
    imageDirectories: await imageDirectories(),
  });
  expect(assets).toEqual([
    { placeholder: '__PRISMDECK_ASSET_0__', specifier: './images/chart.png' },
  ]);
  expect(notesAssets).toEqual([
    { placeholder: '__PRISMDECK_ASSET_1__', specifier: './images/chart.png' },
    { placeholder: '__PRISMDECK_ASSET_2__', specifier: '/logo.svg' },
  ]);
  expect(deck.slides[0]?.steps[0]).toContain('src="__PRISMDECK_ASSET_0__"');
  expect(notes.notes[0]).toContain('src="__PRISMDECK_ASSET_1__"');
  expect(notes.notes[0]).toContain('src="__PRISMDECK_ASSET_2__"');
  expect(notes.notes[0]).toContain('src="/gone.png"');
  expect(warnings.map((warning) => [warning.line, warning.message])).toEqual([
    [
      1,
      'the image "/gone.png" names no file in the public directory; its root-relative URL stays as written',
    ],
  ]);
});

test('reports a relative image of the notes that names no file', async () => {
  const error = await compileDeck({
    source: '# A\n---\n# B\n\n<!-- ![Gone](./gone.png) -->\n',
    file: 'slides.md',
    config: {},
    imageDirectories: await imageDirectories(),
  }).catch((caught: unknown) => caught);
  expect(error).toBeInstanceOf(MissingImageError);
  expect(error instanceof Error ? error.message : error).toBe(
    'slides.md:3: image not found: ./gone.png',
  );
});

test('imports each local candidate of a srcset on slides and in notes', async () => {
  const image =
    '<img src="./images/chart.png" srcset="./images/chart.png 1x, /logo.svg 2x, https://x.test/c.png 3x">';
  const { deck, notes, assets, notesAssets } = await compileDeck({
    source: `# A\n\n${image}\n\n<!--\n${image}\n-->\n`,
    file: 'slides.md',
    config: {},
    imageDirectories: await imageDirectories(),
  });
  expect(assets.map((asset) => asset.specifier)).toEqual([
    './images/chart.png',
    './images/chart.png',
    '/logo.svg',
  ]);
  expect(notesAssets.map((asset) => asset.placeholder)).toEqual([
    '__PRISMDECK_ASSET_3__',
    '__PRISMDECK_ASSET_4__',
    '__PRISMDECK_ASSET_5__',
  ]);
  expect(deck.slides[0]?.steps[0]).toContain(
    '<img src="__PRISMDECK_ASSET_0__" srcset="__PRISMDECK_ASSET_1__ 1x, __PRISMDECK_ASSET_2__ 2x, https://x.test/c.png 3x">',
  );
  expect(notes.notes[0]).toContain(
    '<img src="__PRISMDECK_ASSET_3__" srcset="__PRISMDECK_ASSET_4__ 1x, __PRISMDECK_ASSET_5__ 2x, https://x.test/c.png 3x">',
  );
});

test('assigns accents from the spectrum of the preset', async () => {
  const { deck } = await compile(
    '# A\n---\n# B\n---\naccent: "#123456"\n---\n# C\n---\nlayout: end\n---\n# D\n',
  );
  expect(deck.slides.map((s) => s.spectrum)).toEqual([true, false, false, true]);
  expect(deck.slides[1]?.accent).toEqual({ a: '#ff2bd6', b: '#123456' });
  expect(deck.slides[2]?.accent).toEqual({ a: '#123456', b: '#ff2bd6' });
});

test('gives each slide an id that changes only with its own source text', async () => {
  const before = await compile('# A\n---\n# B\n---\n# C\n');
  const after = await compile('# A\n---\n# X\n---\n# B\n---\n# C2\n');
  expect(after.deck.slides[2]?.id).toBe(before.deck.slides[1]?.id);
  expect(after.deck.slides[3]?.id).not.toBe(before.deck.slides[2]?.id);
  expect(before.deck.slides[0]?.id).toMatch(/^[0-9a-f]{16}$/);
});

test('derives the slide id from the SHA-256 hash of the source', () => {
  expect(slideId('')).toBe('e3b0c44298fc1c14');
  expect(slideId('# A\n')).toMatch(/^[0-9a-f]{16}$/);
});

test('warns about and ignores effect on an end slide', async () => {
  const { deck, warnings } = await compile('# A\n---\nlayout: end\neffect: particles\n---\nbye\n');
  expect(warnings).toEqual([
    {
      file: 'slides.md',
      line: 3,
      message: 'effect is ignored on an end slide; every move into an end slide flies grand-tour',
    },
  ]);
  expect(deck.slides[1]?.effect).toBe('random');
});

test('warns about effect on an end slide only when its own frontmatter sets it', async () => {
  const headmatterOnly = await compile('---\nlayout: end\neffect: particles\n---\nbye\n');
  expect(headmatterOnly.warnings).toEqual([]);
  expect(headmatterOnly.deck.settings.effect).toBe('particles');
  const dropped = await compile('---\neffect: particles\n---\n\n---\nlayout: end\n---\nbye\n');
  expect(dropped.warnings).toEqual([]);
  const own = await compile(
    '---\neffect: particles\n---\n\n---\nlayout: end\neffect: neon-burn\n---\nbye\n',
  );
  expect(own.warnings.map((warning) => [warning.line, warning.message])).toEqual([
    [6, 'effect is ignored on an end slide; every move into an end slide flies grand-tour'],
  ]);
});

test('separates slides and reads notes after <!-- inside an inline code span', async () => {
  const { deck, notes } = await compile(
    '# One\n\nType `<!--` to open a comment.\n---\n# Two\n\n<!-- say this -->\n',
  );
  expect(deck.slides.map((slide) => slide.title)).toEqual(['One', 'Two']);
  expect(deck.slides[0]?.steps[0]).toContain('<code>&lt;!--</code>');
  expect(notes.notes).toEqual([null, '<p>say this</p>\n']);
});

test('reads the deck keys of a headmatter after leading blank lines', async () => {
  const { deck } = await compile('\n\n---\nlang: ja\nseed: 3\n---\n# One\n');
  expect(deck.lang).toBe('ja');
  expect(deck.settings.seed).toBe(3);
  expect(deck.slides.map((slide) => slide.title)).toEqual(['One']);
});

test('passes a syntax error of the source through', async () => {
  await expect(compile('---\ntitle: [\n---\n# A\n')).rejects.toBeInstanceOf(SlidesSyntaxError);
});

test('reuses the highlighter across compiles without the Shiki singleton warning', async () => {
  const warn = vi.spyOn(console, 'warn');
  try {
    // Concurrent compiles also check that they share one creation of the highlighter.
    await Promise.all(
      Array.from({ length: 12 }, (_, count) =>
        compile(`# A\n\n\`\`\`ts\nconst a = ${count}\n\`\`\`\n`),
      ),
    );
    await compile('# B\n\n```ts\nconst b = 1\n```\n');
    const shikiWarnings = warn.mock.calls.filter(([message]) =>
      String(message).includes('[Shiki]'),
    );
    expect(shikiWarnings).toEqual([]);
  } finally {
    warn.mockRestore();
  }
});

test('reports an unknown code theme with its source and key path', async () => {
  const error = await rejection(
    compileDeck({ source: '# A\n', file: 'slides.md', config: { codeTheme: 'github-drak' } }),
  );
  expect(error.issues).toEqual([
    {
      source: 'deck.config.ts',
      path: 'codeTheme',
      message: 'unknown code theme "github-drak"; did you mean "github-dark"?',
    },
  ]);
});

test('reports an unknown code theme without a near name and the slide issues together', async () => {
  const error = await rejection(
    compileDeck({
      source: '# A\n---\nefect: x\n---\nb\n',
      file: 'slides.md',
      config: { codeTheme: 'no-such-theme' },
    }),
  );
  expect(error.issues).toEqual([
    { source: 'deck.config.ts', path: 'codeTheme', message: 'unknown code theme "no-such-theme"' },
    {
      source: 'slides.md slide 2 (line 3)',
      path: 'efect',
      message: 'unknown key "efect"; did you mean "effect"?',
    },
  ]);
});
