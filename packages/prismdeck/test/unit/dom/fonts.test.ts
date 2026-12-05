// @vitest-environment happy-dom
import type { DeckData, SlideData } from '../../../src/deck-data.ts';
import { deckCharacters, fontShorthands, prefetchFonts } from '../../../src/runtime/dom/fonts.ts';
import { makeDeck } from '../deck/decks.ts';

/** A deck titled `Ab` whose slides take the fields of `changes`, one slide per entry. */
function withSlides(changes: readonly Partial<SlideData>[]): DeckData {
  const base = makeDeck(changes.map(() => ({})));
  const slides = base.slides.map((slide, index) => Object.assign({}, slide, changes[index]));
  return { ...base, title: 'Ab', slides };
}

test('collects each distinct character of every step, slab and title once', () => {
  const deck = withSlides([
    { title: 'ab', steps: ['<h1>bc</h1>', '<p>c&amp;d</p>'] },
    { title: 'ae', slabHtml: '<em>fg</em>', glyph: '小', steps: ['<p>gh</p>'] },
  ]);
  const characters = deckCharacters(deck);
  // Deck title, then per slide: title, glyph, slab, steps; each character at its first use.
  expect(characters).toBe('Abac&de小fgh');
  expect(new Set(characters).size).toBe(characters.length);
  expect(characters).not.toContain('<');
});

test('builds one shorthand per face and strips quotes', () => {
  expect(fontShorthands([{ family: '"Dela Gothic One"', style: 'normal', weight: '400' }])).toEqual(
    ['normal 400 16px "Dela Gothic One"'],
  );
  expect(
    fontShorthands([
      { family: "'Zen Kaku Gothic New'", style: 'normal', weight: '700' },
      { family: 'Zen Kaku Gothic New', style: 'normal', weight: '700' },
      { family: 'Variable Face', style: 'italic', weight: '100 900' },
    ]),
  ).toEqual(['normal 700 16px "Zen Kaku Gothic New"', 'italic 100 16px "Variable Face"']);
});

test('prefetchFonts loads every face for the text', async () => {
  const faces = [
    { family: 'One', style: 'normal', weight: '400' },
    { family: 'Two', style: 'normal', weight: '500' },
  ];
  const load = vi.fn<(font: string, text?: string) => Promise<FontFace[]>>(async () => []);
  await prefetchFonts(Object.assign(faces, { load }), 'xyz');
  expect(load.mock.calls).toEqual([
    ['normal 400 16px "One"', 'xyz'],
    ['normal 500 16px "Two"', 'xyz'],
  ]);
});

test('prefetchFonts rejects when a load fails', async () => {
  const faces = [{ family: 'One', style: 'normal', weight: '400' }];
  const failure = new Error('network');
  const load = vi.fn<(font: string, text?: string) => Promise<FontFace[]>>(async () => {
    throw failure;
  });
  await expect(prefetchFonts(Object.assign(faces, { load }), 'x')).rejects.toBe(failure);
});
