/**
 * The DOM of one slide. A slide root (`section.page`) holds one full-frame step card per
 * step, in order; `data-step` on the root names the step shown, and the other step cards
 * are inert. The static display shows these elements directly, and the canvas mode draws
 * them into the stage through HTML in Canvas.
 *
 * Step HTML and the slab HTML come from the compiler and are inserted as HTML: authors are
 * trusted. Titles and glyphs are inserted as text. Every element is made by the document the
 * caller names, such as the document of the element that will hold the slide.
 */
import {
  type DeckData,
  type SlideData,
  type SlideLayout,
  type Variant,
  stepCount,
} from '../../deck-data.ts';
import { spectrumGradient } from '../theme.ts';
import { isHtmlElement } from './nodes.ts';

type Child = Node | string;

/** The `data-kind` value of each slide layout. */
const KIND_OF_LAYOUT: Readonly<Record<SlideLayout, string>> = {
  cover: 'cover',
  default: 'feature',
  end: 'closing',
};

/** Prefix of a slide link; the slide number after it is one-based. */
const SLIDE_LINK_PREFIX = '#/';

const HEADING_SELECTOR = 'h1, h2, h3, h4, h5, h6';

/**
 * Slab text sizes by text length in characters: a short text is set large so the slab
 * reads as one statement; a long one is set small enough to fit the slab.
 */
const SLAB_SHORT_MAX_CHARS = 30;
const SLAB_MEDIUM_MAX_CHARS = 64;

function h<K extends keyof HTMLElementTagNameMap>(
  document: Document,
  tag: K,
  className: string,
  children: readonly Child[] = [],
): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  element.className = className;
  element.append(...children);
  return element;
}

/** An element of `tag` whose content is `html`. */
function withHtml<K extends keyof HTMLElementTagNameMap>(
  document: Document,
  tag: K,
  className: string,
  html: string,
): HTMLElementTagNameMap[K] {
  const element = h(document, tag, className);
  element.innerHTML = html;
  return element;
}

function setAccent(element: HTMLElement, slide: SlideData): void {
  element.style.setProperty('--acc-a', slide.accent.a);
  element.style.setProperty('--acc-b', slide.accent.b);
}

/** The first heading of the slide's first step, or null when it has none. */
function firstHeading(document: Document, slide: SlideData): Element | null {
  const template = document.createElement('template');
  template.innerHTML = slide.steps[0] ?? '';
  return template.content.querySelector(HEADING_SELECTOR);
}

/** The kicker: the slide title above the content. */
function pageName(document: Document, slide: SlideData): HTMLElement {
  return h(document, 'p', 'page-name', [slide.title]);
}

/**
 * A full-step layer for a decoration that bleeds off the card edge. The layer clips the
 * decoration, so the card itself never clips and overflowing content stays visible.
 */
function decor(document: Document, decoration: Element): HTMLElement {
  const layer = h(document, 'div', 'decor', [decoration]);
  layer.setAttribute('aria-hidden', 'true');
  return layer;
}

/** A step card; `number` is one-based. */
function stepCard(
  document: Document,
  kind: 'hero' | 'body',
  number: number,
  children: readonly Child[],
): HTMLElement {
  const element = h(document, 'div', `step step-${kind}`, children);
  element.dataset.step = String(number);
  return element;
}

function slabSize(text: string): string {
  if (text.length <= SLAB_SHORT_MAX_CHARS) {
    return 'short';
  }
  return text.length <= SLAB_MEDIUM_MAX_CHARS ? 'medium' : 'long';
}

/** Keynote hero: the slab text on a tilted slab with a glowing gradient rim. */
function slab(document: Document, html: string): HTMLElement {
  const text = withHtml(document, 'p', 'slab-text', html);
  const panel = h(document, 'div', 'slab', [text]);
  panel.dataset.size = slabSize(text.textContent ?? '');
  const glow = h(document, 'div', 'slab-glow');
  glow.setAttribute('aria-hidden', 'true');
  return h(document, 'div', 'slab-stage', [h(document, 'div', 'slab-frame', [glow, panel])]);
}

/**
 * Monolith hero: one large character. It is drawable text, not SVG, because HTML in
 * Canvas does not draw SVG references; the canvas turns it into a neon tube and the static
 * display styles it with CSS.
 */
function glyph(
  document: Document,
  character: string,
  className: 'glyph' | 'glyph-echo',
): HTMLElement {
  return h(document, 'div', className, [character]);
}

/** The hero element of a `default` slide in `variant`, or null when the slide lacks its key. */
function heroDecoration(
  document: Document,
  slide: SlideData,
  variant: Variant,
): HTMLElement | null {
  if (variant === 'keynote') {
    return slide.slabHtml === null ? null : slab(document, slide.slabHtml);
  }
  return slide.glyph === null ? null : decor(document, glyph(document, slide.glyph, 'glyph'));
}

/** End hero: a neon ring in the full spectrum, a blurred glow under a sharp tube. */
function ring(document: Document): HTMLElement {
  return h(document, 'div', 'ring', [
    h(document, 'div', 'ring-glow'),
    h(document, 'div', 'ring-tube'),
  ]);
}

function bodyHeading(document: Document, slide: SlideData): HTMLElement {
  const heading = firstHeading(document, slide);
  const children: Child[] = [pageName(document, slide)];
  if (heading !== null) {
    children.push(withHtml(document, 'p', 'body-title', heading.innerHTML));
  }
  return h(document, 'div', 'body-heading', children);
}

/** A body card: the heading column, then `content`, the `.body-content` element. */
function bodyStep(
  document: Document,
  slide: SlideData,
  variant: Variant,
  number: number,
  content: HTMLElement,
): HTMLElement {
  const children: Child[] = [
    h(document, 'div', 'body-grid', [bodyHeading(document, slide), content]),
  ];
  if (slide.layout === 'default' && variant === 'monolith' && slide.glyph !== null) {
    children.unshift(decor(document, glyph(document, slide.glyph, 'glyph-echo')));
  }
  return stepCard(document, 'body', number, children);
}

function heroStep(document: Document, slide: SlideData, variant: Variant): HTMLElement {
  const html = slide.steps[0] ?? '';
  if (slide.layout === 'cover') {
    const title = withHtml(document, 'div', 'cover-title', html);
    const wordmark = h(document, 'p', 'wordmark', [slide.title]);
    // The glow behind the wordmark repeats the text through `attr(data-text)`.
    wordmark.dataset.text = slide.title;
    title.prepend(wordmark);
    return stepCard(document, 'hero', 1, [title]);
  }
  if (slide.layout === 'end') {
    return stepCard(document, 'hero', 1, [
      withHtml(document, 'div', 'hero-text', html),
      decor(document, ring(document)),
    ]);
  }
  const text = withHtml(document, 'div', 'hero-text', html);
  text.prepend(pageName(document, slide));
  const decoration = heroDecoration(document, slide, variant);
  return stepCard(document, 'hero', 1, decoration === null ? [text] : [text, decoration]);
}

function recapTile(document: Document, slide: SlideData): HTMLElement {
  const children: Child[] = [h(document, 'span', 'recap-name', [slide.title])];
  const heading = firstHeading(document, slide);
  if (heading !== null) {
    children.push(h(document, 'span', 'recap-copy', [heading.textContent ?? '']));
  }
  const link = h(document, 'a', 'recap-tile', children);
  link.href = `${SLIDE_LINK_PREFIX}${slide.index + 1}`;
  setAccent(link, slide);
  return h(document, 'li', '', [link]);
}

/** A list with one link tile per `default` slide of the deck. */
function recap(document: Document, deck: DeckData): HTMLElement {
  const slides = deck.slides.filter((candidate) => candidate.layout === 'default');
  return h(
    document,
    'ul',
    'recap',
    slides.map((slide) => recapTile(document, slide)),
  );
}

/**
 * Builds the root element of `slide` in `variant` with the elements of `document`, showing its
 * first step. Each call builds a new element tree.
 */
export function renderSlide(
  slide: SlideData,
  deck: DeckData,
  variant: Variant,
  document: Document,
): HTMLElement {
  const root = h(document, 'section', 'page');
  root.lang = deck.lang;
  root.dataset.slide = String(slide.index + 1);
  root.dataset.kind = KIND_OF_LAYOUT[slide.layout];
  root.dataset.layout = variant;
  setAccent(root, slide);
  if (slide.spectrum) {
    root.style.setProperty('--spectrum', spectrumGradient());
  }
  root.append(heroStep(document, slide, variant));
  slide.steps.slice(1).forEach((html, offset) => {
    // Step 1 is the hero card; the body cards are steps 2 and later.
    const content = withHtml(document, 'div', 'body-content', html);
    root.append(bodyStep(document, slide, variant, offset + 2, content));
  });
  if (slide.layout === 'end' && slide.recap) {
    // The recap card is the last of the slide's step cards (stepCount).
    const content = h(document, 'div', 'body-content', [recap(document, deck)]);
    root.append(bodyStep(document, slide, variant, stepCount(slide), content));
  }
  setStep(root, 0);
  return root;
}

/** The step cards of a slide root made by {@link renderSlide}, in order. */
export function stepElements(root: HTMLElement): readonly HTMLElement[] {
  return [...root.children].filter(
    (child): child is HTMLElement => isHtmlElement(child) && child.classList.contains('step'),
  );
}

/**
 * Shows the step at the zero-based index `step` of a slide root: `data-step` on the root
 * becomes its one-based number, and every other step card becomes inert.
 */
export function setStep(root: HTMLElement, step: number): void {
  root.dataset.step = String(step + 1);
  stepElements(root).forEach((element, index) => {
    element.inert = index !== step;
  });
}

/** The hero element of a slide root: the keynote `.slab-frame` or the monolith `.glyph`, else null. */
export function heroElement(root: HTMLElement): HTMLElement | null {
  const hero = stepElements(root)[0];
  return hero?.querySelector<HTMLElement>('.slab-frame, .glyph') ?? null;
}
