// @vitest-environment happy-dom
import { PRESETS } from '../../../src/config/presets.ts';
import type { DeckData, SlideData } from '../../../src/deck-data.ts';
import {
  heroElement,
  renderSlide,
  setStep,
  stepElements,
} from '../../../src/runtime/dom/slide-dom.ts';
import { makeDeck } from '../deck/decks.ts';

/** A `default` slide at index 1 with one step; `change` overrides any field. */
function slide(change: Partial<SlideData> = {}): SlideData {
  return {
    id: 'slide-1',
    index: 1,
    layout: 'default',
    title: 'Slide 2',
    effect: 'random',
    accent: { a: '#ff2bd6', b: '#a033ff' },
    spectrum: false,
    glyph: null,
    slabHtml: null,
    recap: false,
    steps: ['<h1>Heading</h1>'],
    ...change,
  };
}

const deck: DeckData = { ...makeDeck([{}, {}, {}]), lang: 'en-GB' };

test('renders a default slide with a hero card and body cards', () => {
  const root = renderSlide(
    slide({
      layout: 'default',
      title: 'Batch size',
      steps: ['<h1>Small</h1>', '<ul><li>x</li></ul>'],
      slabHtml: 'Fail small.',
    }),
    deck,
    'keynote',
  );
  expect(root.tagName).toBe('SECTION');
  expect(root.classList.contains('page')).toBe(true);
  expect(root.lang).toBe('en-GB');
  expect(root.dataset).toMatchObject({ slide: '2', kind: 'feature', layout: 'keynote', step: '1' });
  expect(root.querySelector('.step-hero .page-name')?.textContent).toBe('Batch size');
  expect(root.querySelector('.step-hero .hero-text h1')?.textContent).toBe('Small');
  expect(root.querySelector('.step-hero .slab')?.innerHTML).toBe(
    '<p class="slab-text">Fail small.</p>',
  );
  expect(root.querySelectorAll('.step-body')).toHaveLength(1);
  expect(root.querySelector('.step-body .body-heading .page-name')?.textContent).toBe('Batch size');
  expect(root.querySelector('.step-body .body-heading .body-title')?.textContent).toBe('Small');
  expect(root.querySelector('.step-body .body-content')?.innerHTML).toBe('<ul><li>x</li></ul>');
  expect(stepElements(root).map((element) => element.dataset.step)).toEqual(['1', '2']);
  expect(root.style.getPropertyValue('--acc-a')).toBe('#ff2bd6');
  expect(root.style.getPropertyValue('--acc-b')).toBe('#a033ff');
  expect(root.style.getPropertyValue('--spectrum')).toBe('');
  expect(heroElement(root)?.classList.contains('slab-frame')).toBe(true);
  expect(root.querySelector('.glyph')).toBeNull();
});

test('the monolith variant draws the glyph and its echo; a slide without glyph has none', () => {
  const withGlyph = renderSlide(
    slide({ glyph: '小', slabHtml: 'Fail small.', steps: ['<h1>Small</h1>', '<p>Body</p>'] }),
    deck,
    'monolith',
  );
  expect(withGlyph.dataset.layout).toBe('monolith');
  const glyph = withGlyph.querySelector('.step-hero .decor > .glyph');
  expect(glyph?.textContent).toBe('小');
  expect(glyph?.closest('.decor')?.getAttribute('aria-hidden')).toBe('true');
  expect(withGlyph.querySelector('svg')).toBeNull();
  expect(withGlyph.querySelector('.step-body .decor > .glyph-echo')?.textContent).toBe('小');
  expect(withGlyph.querySelector('.slab')).toBeNull();
  expect(heroElement(withGlyph)).toBe(glyph);

  const withoutGlyph = renderSlide(
    slide({ slabHtml: 'Fail small.', steps: ['<h1>Small</h1>', '<p>Body</p>'] }),
    deck,
    'monolith',
  );
  expect(withoutGlyph.querySelector('.glyph, .glyph-echo, .decor, .slab')).toBeNull();
  expect(heroElement(withoutGlyph)).toBeNull();

  const keynoteWithoutSlab = renderSlide(slide({ glyph: '小' }), deck, 'keynote');
  expect(keynoteWithoutSlab.querySelector('.slab-stage, .glyph')).toBeNull();
  expect(heroElement(keynoteWithoutSlab)).toBeNull();
});

test('the cover shows the wordmark; the end slide shows the ring and recap tiles linking to #/<n>', () => {
  const cover = renderSlide(
    slide({ index: 0, layout: 'cover', title: 'Launch day', steps: ['<p>A short tour</p>'] }),
    deck,
    'keynote',
  );
  expect(cover.dataset).toMatchObject({ slide: '1', kind: 'cover' });
  const title = cover.querySelector('.step-hero .cover-title');
  expect(title?.querySelector('p.wordmark')?.textContent).toBe('Launch day');
  expect(title?.querySelector('p.wordmark + p')?.textContent).toBe('A short tour');
  expect(cover.querySelectorAll('.step')).toHaveLength(1);

  const recapDeck: DeckData = makeDeck([
    { layout: 'cover' },
    {},
    { layout: 'cover' },
    {},
    { layout: 'end' },
  ]);
  const end = renderSlide(
    slide({ index: 4, layout: 'end', title: 'Thanks', recap: true, steps: ['<h1>Questions</h1>'] }),
    recapDeck,
    'keynote',
  );
  expect(end.dataset).toMatchObject({ slide: '5', kind: 'closing' });
  expect(end.querySelector('.step-hero .decor > .ring')).not.toBeNull();
  expect(end.querySelector('.step-hero .hero-text h1')?.textContent).toBe('Questions');
  const steps = stepElements(end);
  expect(steps).toHaveLength(2);
  const tiles = [...end.querySelectorAll<HTMLAnchorElement>('.step-body ul.recap a.recap-tile')];
  expect(tiles.map((tile) => tile.getAttribute('href'))).toEqual(['#/2', '#/4']);
  expect(tiles.map((tile) => tile.querySelector('.recap-name')?.textContent)).toEqual([
    'Slide 2',
    'Slide 4',
  ]);
  expect(tiles[0]?.style.getPropertyValue('--acc-a')).toBe('#ff2bd6');

  const noRecap = renderSlide(
    slide({ index: 4, layout: 'end', recap: false }),
    recapDeck,
    'keynote',
  );
  expect(noRecap.querySelector('.recap')).toBeNull();
  expect(stepElements(noRecap)).toHaveLength(1);
});

test('spectrum slides set --spectrum to a gradient of all nine colors', () => {
  const root = renderSlide(slide({ layout: 'cover', spectrum: true }), deck, 'keynote');
  const { spectrum } = PRESETS.neon.colors;
  expect(spectrum).toHaveLength(9);
  expect(root.style.getPropertyValue('--spectrum')).toBe(
    `linear-gradient(90deg, ${spectrum.join(', ')})`,
  );
});

test('setStep marks other steps inert', () => {
  const root = renderSlide(
    slide({ steps: ['<h1>A</h1>', '<p>B</p>', '<p>C</p>'] }),
    deck,
    'keynote',
  );
  const [first, second, third] = stepElements(root);
  expect(first?.inert).toBe(false);
  expect(second?.inert).toBe(true);
  expect(third?.inert).toBe(true);

  setStep(root, 1);
  expect(root.dataset.step).toBe('2');
  expect([first?.inert, second?.inert, third?.inert]).toEqual([true, false, true]);

  setStep(root, 2);
  expect(root.dataset.step).toBe('3');
  expect([first?.inert, second?.inert, third?.inert]).toEqual([true, true, false]);
});

test('each call builds a new element tree', () => {
  const data = slide({ glyph: '小' });
  const one = renderSlide(data, deck, 'monolith');
  const two = renderSlide(data, deck, 'monolith');
  expect(one).not.toBe(two);
  expect(heroElement(one)).not.toBe(heroElement(two));
});
