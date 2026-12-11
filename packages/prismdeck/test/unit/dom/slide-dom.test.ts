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
import { openOtherWindow } from '../other-window.ts';
import { cssRules, customProperties, readStyle } from '../styles/css-rules.ts';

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

test('builds the slide with the document it is given, such as the document of an iframe', async () => {
  const other = openOtherWindow();
  try {
    const otherDocument = other.view.document;
    const root = renderSlide(
      slide({ steps: ['<h1>Small</h1>', '<p>x</p>'], slabHtml: 'Fail small.' }),
      deck,
      'keynote',
      otherDocument,
    );
    const elements = [root, ...root.querySelectorAll('*')];
    expect(elements.filter((element) => element.ownerDocument !== otherDocument)).toEqual([]);
  } finally {
    await other.close();
  }
});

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
    document,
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
    document,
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
    document,
  );
  expect(withoutGlyph.querySelector('.glyph, .glyph-echo, .decor, .slab')).toBeNull();
  expect(heroElement(withoutGlyph)).toBeNull();

  const keynoteWithoutSlab = renderSlide(slide({ glyph: '小' }), deck, 'keynote', document);
  expect(keynoteWithoutSlab.querySelector('.slab-stage, .glyph')).toBeNull();
  expect(heroElement(keynoteWithoutSlab)).toBeNull();
});

test('the cover shows the wordmark; the end slide shows the ring and recap tiles linking to #/<n>', () => {
  const cover = renderSlide(
    slide({ index: 0, layout: 'cover', title: 'Launch day', steps: ['<p>A short tour</p>'] }),
    deck,
    'keynote',
    document,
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
    document,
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
    document,
  );
  expect(noRecap.querySelector('.recap')).toBeNull();
  expect(stepElements(noRecap)).toHaveLength(1);
});

test('spectrum slides set --spectrum to a gradient of all nine colors', () => {
  const root = renderSlide(slide({ layout: 'cover', spectrum: true }), deck, 'keynote', document);
  const { spectrum } = PRESETS.neon.colors;
  expect(spectrum).toHaveLength(9);
  expect(root.style.getPropertyValue('--spectrum')).toBe(
    `linear-gradient(90deg, ${spectrum.join(', ')})`,
  );
});

/**
 * The value of the custom property `name` that the layouts declare on `element` itself: the
 * last matching rule in source order. The rules this test reads have ascending specificity in
 * source order, so the last match is the one the cascade picks.
 */
function declaredOn(element: HTMLElement, name: string): string | undefined {
  return cssRules(readStyle('layouts.css'))
    .filter((rule) => customProperties(rule.declarations).has(name))
    .filter((rule) => rule.selector.split(',').some((part) => element.matches(part.trim())))
    .map((rule) => customProperties(rule.declarations).get(name))
    .at(-1);
}

/*
 * A custom property resolves its var() references on the element that declares it. This test
 * guarantees that a cover slide with an author accent pair and no full spectrum gets --spectrum
 * and --grad from rules declared on the slide root itself, the element that holds the pair
 * inline, so both gradients take the slide's pair and not a default inherited from :root.
 * happy-dom does not compute the cascade, so the test reads the declared rules and the inline
 * style; it does not check the painted colors.
 */
test('a cover slide without the spectrum builds --spectrum and --grad from its accent pair', () => {
  const root = renderSlide(
    slide({ layout: 'cover', spectrum: false, accent: { a: '#00e5ff', b: '#ff2bd6' } }),
    deck,
    'keynote',
    document,
  );
  expect(root.style.getPropertyValue('--acc-a')).toBe('#00e5ff');
  expect(root.style.getPropertyValue('--acc-b')).toBe('#ff2bd6');
  expect(root.style.getPropertyValue('--spectrum')).toBe('');
  expect(declaredOn(root, '--spectrum')).toBe('linear-gradient(90deg, var(--acc-a), var(--acc-b))');
  expect(declaredOn(root, '--grad')).toBe('var(--spectrum)');
});

test('setStep marks other steps inert', () => {
  const root = renderSlide(
    slide({ steps: ['<h1>A</h1>', '<p>B</p>', '<p>C</p>'] }),
    deck,
    'keynote',
    document,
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
  const one = renderSlide(data, deck, 'monolith', document);
  const two = renderSlide(data, deck, 'monolith', document);
  expect(one).not.toBe(two);
  expect(heroElement(one)).not.toBe(heroElement(two));
});
