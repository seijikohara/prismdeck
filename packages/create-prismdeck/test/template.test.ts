import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

import { compileDeck, type CompileDeckOptions } from 'prismdeck/vite';

import { TEMPLATE_DIR } from '../src/scaffold.ts';

/** The slide keys of spec §3.2. */
const SLIDE_KEYS = ['layout', 'title', 'effect', 'accent', 'glyph', 'slab', 'recap'];

/** The guides whose `markdown` code block is a sample deck. */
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

test.each(GUIDES)('the sample deck in %s compiles without warnings', async (guide) => {
  const text = await templateFile(guide);
  const sample = /^```markdown\n([\s\S]*?)^```$/m.exec(text)?.[1];
  expect(sample).toBeDefined();
  const { warnings } = await compileDeck({ source: sample ?? '', file: 'slides.md', config: {} });
  expect(warnings).toEqual([]);
});
