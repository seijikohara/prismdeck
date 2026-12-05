/**
 * The DOM of one slide. A slide root (`section.page`) holds one full-frame step card per
 * step, in order; `data-step` on the root names the step shown, and the other step cards
 * are inert. The static display shows these elements directly, and the canvas mode draws
 * them into the stage through HTML in Canvas.
 *
 * Step HTML and the slab HTML come from the compiler and are inserted as HTML: authors are
 * trusted. Titles and glyphs are inserted as text.
 */
import { PRESETS } from '../../config/presets.ts';
import type { DeckData, SlideData, SlideLayout, Variant } from '../../deck-data.ts';

type Child = Node | string;

/** The `data-kind` value of each slide layout. */
const KIND_OF_LAYOUT: Readonly<Record<SlideLayout, string>> = {
  cover: 'cover',
  default: 'feature',
  end: 'closing',
};

/** The spectrum that `spectrum` slides use; the runtime ships the `neon` preset only. */
const SPECTRUM: readonly string[] = PRESETS.neon.colors.spectrum;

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
  tag: K,
  className: string,
  html: string,
): HTMLElementTagNameMap[K] {
  const element = h(tag, className);
  element.innerHTML = html;
  return element;
}

function setAccent(element: HTMLElement, slide: SlideData): void {
  element.style.setProperty('--acc-a', slide.accent.a);
  element.style.setProperty('--acc-b', slide.accent.b);
}

/** The first heading of the slide's first step, or null when it has none. */
function firstHeading(slide: SlideData): Element | null {
  const template = document.createElement('template');
  template.innerHTML = slide.steps[0] ?? '';
  return template.content.querySelector(HEADING_SELECTOR);
}

/** The kicker: the slide title above the content. */
function pageName(slide: SlideData): HTMLElement {
  return h('p', 'page-name', [slide.title]);
}

/**
 * A full-step layer for a decoration that bleeds off the card edge. The layer clips the
 * decoration, so the card itself never clips and overflowing content stays visible.
 */
function decor(decoration: Element): HTMLElement {
  const layer = h('div', 'decor', [decoration]);
  layer.setAttribute('aria-hidden', 'true');
  return layer;
}

/** A step card; `number` is one-based. */
function stepCard(kind: 'hero' | 'body', number: number, children: readonly Child[]): HTMLElement {
  const element = h('div', `step step-${kind}`, children);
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
function slab(html: string): HTMLElement {
  const text = withHtml('p', 'slab-text', html);
  const panel = h('div', 'slab', [text]);
  panel.dataset.size = slabSize(text.textContent ?? '');
  const glow = h('div', 'slab-glow');
  glow.setAttribute('aria-hidden', 'true');
  return h('div', 'slab-stage', [h('div', 'slab-frame', [glow, panel])]);
}

/**
 * Monolith hero: one large character. It is drawable text, not SVG, because HTML in
 * Canvas does not draw SVG references; the canvas turns it into a neon tube and the static
 * display styles it with CSS.
 */
function glyph(character: string, className: 'glyph' | 'glyph-echo'): HTMLElement {
  return h('div', className, [character]);
}

/** The hero element of a `default` slide in `variant`, or null when the slide lacks its key. */
function heroDecoration(slide: SlideData, variant: Variant): HTMLElement | null {
  if (variant === 'keynote') {
    return slide.slabHtml === null ? null : slab(slide.slabHtml);
  }
  return slide.glyph === null ? null : decor(glyph(slide.glyph, 'glyph'));
}

/** End hero: a neon ring in the full spectrum, a blurred glow under a sharp tube. */
function ring(): HTMLElement {
  return h('div', 'ring', [h('div', 'ring-glow'), h('div', 'ring-tube')]);
}

function bodyHeading(slide: SlideData): HTMLElement {
  const heading = firstHeading(slide);
  const children: Child[] = [pageName(slide)];
  if (heading !== null) {
    children.push(withHtml('p', 'body-title', heading.innerHTML));
  }
  return h('div', 'body-heading', children);
}

/** A body card: the heading column, then `content`, the `.body-content` element. */
function bodyStep(
  slide: SlideData,
  variant: Variant,
  number: number,
  content: HTMLElement,
): HTMLElement {
  const children: Child[] = [h('div', 'body-grid', [bodyHeading(slide), content])];
  if (slide.layout === 'default' && variant === 'monolith' && slide.glyph !== null) {
    children.unshift(decor(glyph(slide.glyph, 'glyph-echo')));
  }
  return stepCard('body', number, children);
}

function heroStep(slide: SlideData, variant: Variant): HTMLElement {
  const html = slide.steps[0] ?? '';
  if (slide.layout === 'cover') {
    const title = withHtml('div', 'cover-title', html);
    const wordmark = h('p', 'wordmark', [slide.title]);
    // The glow behind the wordmark repeats the text through `attr(data-text)`.
    wordmark.dataset.text = slide.title;
    title.prepend(wordmark);
    return stepCard('hero', 1, [title]);
  }
  if (slide.layout === 'end') {
    return stepCard('hero', 1, [withHtml('div', 'hero-text', html), decor(ring())]);
  }
  const text = withHtml('div', 'hero-text', html);
  text.prepend(pageName(slide));
  const decoration = heroDecoration(slide, variant);
  return stepCard('hero', 1, decoration === null ? [text] : [text, decoration]);
}

function recapTile(slide: SlideData): HTMLElement {
  const children: Child[] = [h('span', 'recap-name', [slide.title])];
  const heading = firstHeading(slide);
  if (heading !== null) {
    children.push(h('span', 'recap-copy', [heading.textContent ?? '']));
  }
  const link = h('a', 'recap-tile', children);
  link.href = `${SLIDE_LINK_PREFIX}${slide.index + 1}`;
  setAccent(link, slide);
  return h('li', '', [link]);
}

/** A list with one link tile per `default` slide of the deck. */
function recap(deck: DeckData): HTMLElement {
  const slides = deck.slides.filter((candidate) => candidate.layout === 'default');
  return h('ul', 'recap', slides.map(recapTile));
}

/**
 * Builds the root element of `slide` in `variant`, showing its first step. Each call builds
 * a new element tree.
 */
export function renderSlide(slide: SlideData, deck: DeckData, variant: Variant): HTMLElement {
  const root = h('section', 'page');
  root.lang = deck.lang;
  root.dataset.slide = String(slide.index + 1);
  root.dataset.kind = KIND_OF_LAYOUT[slide.layout];
  root.dataset.layout = variant;
  setAccent(root, slide);
  if (slide.spectrum) {
    root.style.setProperty('--spectrum', `linear-gradient(90deg, ${SPECTRUM.join(', ')})`);
  }
  root.append(heroStep(slide, variant));
  slide.steps.slice(1).forEach((html, offset) => {
    // Step 1 is the hero card; the body cards are steps 2 and later.
    root.append(bodyStep(slide, variant, offset + 2, withHtml('div', 'body-content', html)));
  });
  if (slide.layout === 'end' && slide.recap) {
    root.append(
      bodyStep(slide, variant, slide.steps.length + 1, h('div', 'body-content', [recap(deck)])),
    );
  }
  setStep(root, 0);
  return root;
}

/** The step cards of a slide root made by {@link renderSlide}, in order. */
export function stepElements(root: HTMLElement): readonly HTMLElement[] {
  return [...root.children].filter(
    (child): child is HTMLElement =>
      child instanceof HTMLElement && child.classList.contains('step'),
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
