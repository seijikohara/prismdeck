/**
 * The compiler against a splitter that copies the frontmatter of each slide, so the frontmatter
 * of the slide that carries the headmatter equals the headmatter but is not the same object.
 */
import { compileDeck } from '../../../src/markdown/compile.ts';
import type * as Split from '../../../src/markdown/split.ts';

vi.mock('../../../src/markdown/split.ts', async (importOriginal) => {
  const original = await importOriginal<typeof Split>();
  const splitSlides: typeof original.splitSlides = (source, file) => {
    const split = original.splitSlides(source, file);
    const slides = split.slides.map((slide) => ({
      ...slide,
      frontmatter: Object.freeze({ ...slide.frontmatter }),
    }));
    return { ...split, slides };
  };
  return { ...original, splitSlides };
});

test('checks the headmatter of a copied split result as the headmatter, not as slide keys', async () => {
  const { deck } = await compileDeck({
    source: '---\nlang: ja\nseed: 3\nlayout: end\n---\n# One\n',
    file: 'slides.md',
    config: {},
  });
  expect(deck.lang).toBe('ja');
  expect(deck.settings.seed).toBe(3);
  expect(deck.slides.map((slide) => slide.layout)).toEqual(['end']);
});
