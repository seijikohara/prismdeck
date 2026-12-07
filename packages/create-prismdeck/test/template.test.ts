import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

import { compileDeck, type CompileDeckOptions } from 'prismdeck/vite';

import { TEMPLATE_DIR } from '../src/scaffold.ts';

/** The slide keys of spec §3.2. */
const SLIDE_KEYS = ['layout', 'title', 'effect', 'accent', 'glyph', 'slab', 'recap'];

/** The guides that hold sample decks. */
const GUIDES = ['AGENTS.md', '.claude/skills/prismdeck/SKILL.md'];

async function templateFile(name: string): Promise<string> {
  return readFile(join(TEMPLATE_DIR, name), 'utf8');
}

type DeckConfig = CompileDeckOptions['config'];

async function templateConfig(): Promise<DeckConfig> {
  const url = pathToFileURL(join(TEMPLATE_DIR, 'deck.config.ts')).href;
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- compileDeck validates the config
  const module = (await import(url)) as { readonly default: DeckConfig };
  return module.default;
}

test('the template slides compile without warnings and use every slide key', async () => {
  const source = await templateFile('slides.md');
  const { deck, notes, warnings } = await compileDeck({ source, file: 'slides.md', config: {} });
  expect(warnings).toEqual([]);
  expect(new Set(deck.slides.map((s) => s.layout))).toEqual(new Set(['cover', 'default', 'end']));
  expect(SLIDE_KEYS.filter((key) => !new RegExp(`^${key}:`, 'm').test(source))).toEqual([]);
  expect(deck.slides.some((s) => s.glyph !== null)).toBe(true);
  expect(deck.slides.some((s) => s.slabHtml !== null)).toBe(true);
  expect(deck.slides.some((s) => s.recap)).toBe(true);
  expect(deck.slides.some((s) => s.steps.length > 1)).toBe(true);
  expect(notes.notes.some((note) => note !== null)).toBe(true);
  expect(deck.slides.some((s) => s.steps.some((step) => step.includes('highlighted')))).toBe(true);
});

test('the template config holds the defaults and passes validation', async () => {
  const config = await templateConfig();
  const source = await templateFile('slides.md');
  const { deck, warnings } = await compileDeck({ source, file: 'slides.md', config });
  const defaults = await compileDeck({ source, file: 'slides.md', config: {} });
  expect(warnings).toEqual([]);
  expect(deck).toEqual(defaults.deck);
});

/** A fenced code block of a guide: its info string and its content. */
interface FencedBlock {
  readonly info: string;
  readonly content: string;
}

const FENCED_BLOCK_PATTERN = /^```([^\n]*)\n([\s\S]*?)^```$/gm;
/** A line of a sample deck that separates slides or encloses frontmatter. */
const SEPARATOR_LINE_PATTERN = /^---$/m;
/** Each slide of a guide sample has one top-level heading. */
const SLIDE_HEADING_PATTERN = /^# /gm;
/** A slide key line of a sample, with the key and its value. */
const SLIDE_KEY_LINE_PATTERN = new RegExp(`^(${SLIDE_KEYS.join('|')}):\\s*(.*)$`, 'gm');
/**
 * oxfmt formats a `markdown` fence inside a Markdown file and inserts a blank line after each
 * `---`, which turns the frontmatter of a slide into body text; a `text` fence keeps the sample.
 */
const SAMPLE_FENCE_INFO = 'text';

/** The fenced blocks of `text` that hold a `---` line: the sample decks of a guide. */
function sampleDecks(text: string): FencedBlock[] {
  return [...text.matchAll(FENCED_BLOCK_PATTERN)]
    .map(([, info = '', content = '']) => ({ info: info.trim(), content }))
    .filter(({ content }) => SEPARATOR_LINE_PATTERN.test(content));
}

/** The values of the slide key lines of `sample`, per key. */
function keyValues(sample: string): Map<string, string[]> {
  const values = new Map<string, string[]>();
  for (const [, key = '', value = ''] of sample.matchAll(SLIDE_KEY_LINE_PATTERN)) {
    values.set(key, [...(values.get(key) ?? []), value]);
  }
  return values;
}

/** A sample deck of a guide, named by the guide and its position there. */
interface GuideSample extends FencedBlock {
  readonly name: string;
}

const GUIDE_SAMPLES: readonly GuideSample[] = (
  await Promise.all(
    GUIDES.map(async (guide) =>
      sampleDecks(await templateFile(guide)).map(({ info, content }, index) => ({
        info,
        content,
        name: `${guide} #${index + 1}`,
      })),
    ),
  )
).flat();

test.each(GUIDES)('%s holds a sample deck', (guide) => {
  expect(GUIDE_SAMPLES.some((sample) => sample.name.startsWith(`${guide} #`))).toBe(true);
});

test.each(GUIDE_SAMPLES)(
  'the sample deck $name compiles to the slides that it shows',
  async ({ info, content }) => {
    const { deck, warnings } = await compileDeck({
      source: content,
      file: 'slides.md',
      config: {},
    });
    expect(warnings).toEqual([]);
    expect(deck.slides).toHaveLength(content.match(SLIDE_HEADING_PATTERN)?.length ?? 0);
    // A key line that the parser missed lands in the body of a slide as text.
    const bodies = deck.slides.flatMap((slide) => slide.steps).join('\n');
    expect(SLIDE_KEYS.filter((key) => bodies.includes(`${key}:`))).toEqual([]);

    const keys = keyValues(content);
    const titles = deck.slides.map((slide) => slide.title);
    expect(titles).toEqual(expect.arrayContaining(keys.get('title') ?? []));
    const glyphs = deck.slides.flatMap((slide) => (slide.glyph === null ? [] : [slide.glyph]));
    expect(glyphs).toEqual(keys.get('glyph') ?? []);
    const slabs = deck.slides.filter((slide) => slide.slabHtml !== null);
    expect(slabs).toHaveLength(keys.get('slab')?.length ?? 0);
    const recaps = deck.slides.filter((slide) => slide.recap);
    expect(recaps).toHaveLength(keys.get('recap')?.filter((value) => value === 'true').length ?? 0);
    // A sample with `layout: end` ends on its one `end` slide.
    const endSlides = deck.slides.flatMap((slide) => (slide.layout === 'end' ? [slide.index] : []));
    const hasEndLayout = keys.get('layout')?.includes('end') === true;
    expect(endSlides).toEqual(hasEndLayout ? [deck.slides.length - 1] : []);
    expect(info).toBe(SAMPLE_FENCE_INFO);
  },
);
