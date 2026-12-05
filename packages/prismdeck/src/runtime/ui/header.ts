/**
 * The header: the deck title as the wordmark, the slide indicator with one accent-colored
 * item per slide, and the variant switch. It is plain DOM above the stage, so moves never
 * redraw it.
 */
import { PRESETS } from '../../config/presets.ts';
import { VARIANTS, type DeckData, type SlideData, type Variant } from '../../deck-data.ts';
import type { ViewState } from '../stage/types.ts';

export interface HeaderOptions {
  readonly deck: DeckData;
  /** Called with the variant the viewer picks when it is not the one shown. */
  readonly onVariant: (variant: Variant) => void;
}

export interface Header {
  /** Shows `view` as the current slide and variant; a slide outside the deck marks none. */
  update(view: ViewState): void;
  readonly element: HTMLElement;
}

/** The spectrum of the wordmark and of spectrum slides; the runtime ships `neon` only. */
const SPECTRUM: readonly string[] = PRESETS.neon.colors.spectrum;

const VARIANT_LABELS: Readonly<Record<Variant, string>> = {
  keynote: 'Keynote',
  monolith: 'Monolith',
};
const SWITCH_LABEL = 'Variant';
const INDICATOR_LABEL = 'Slides';

function horizontalGradient(stops: readonly string[]): string {
  return `linear-gradient(90deg, ${stops.join(', ')})`;
}

function indicatorItem(slide: SlideData): HTMLLIElement {
  const item = document.createElement('li');
  item.style.setProperty(
    '--dot',
    horizontalGradient(slide.spectrum ? SPECTRUM : [slide.accent.a, slide.accent.b]),
  );
  const name = document.createElement('span');
  name.className = 'visually-hidden';
  name.textContent = slide.title;
  item.append(name);
  return item;
}

function variantButton(variant: Variant, onVariant: (variant: Variant) => void): HTMLButtonElement {
  const button = document.createElement('button');
  button.type = 'button';
  button.dataset.variant = variant;
  button.textContent = VARIANT_LABELS[variant];
  button.setAttribute('aria-pressed', 'false');
  button.addEventListener('click', (event) => {
    if (button.getAttribute('aria-pressed') !== 'true') {
      onVariant(variant);
    }
    // A pointer click (detail > 0) would leave focus here and give Space and Enter to the
    // button; keyboard activation (detail 0) keeps focus for the next key.
    if (event.detail > 0) {
      button.blur();
    }
  });
  return button;
}

/** Builds the header as the first child of `root`. */
export function mountHeader(root: HTMLElement, options: HeaderOptions): Header {
  const element = document.createElement('header');
  element.className = 'deck-header';
  // The wordmark sits outside every slide, so the header declares the full spectrum itself.
  element.style.setProperty('--spectrum', horizontalGradient(SPECTRUM));

  const wordmark = document.createElement('p');
  wordmark.className = 'header-wordmark';
  wordmark.textContent = options.deck.title;

  const indicator = document.createElement('ol');
  indicator.className = 'indicator';
  indicator.setAttribute('aria-label', INDICATOR_LABEL);
  const items = options.deck.slides.map(indicatorItem);
  indicator.append(...items);

  const variantSwitch = document.createElement('div');
  variantSwitch.className = 'variant-switch';
  variantSwitch.setAttribute('role', 'group');
  variantSwitch.setAttribute('aria-label', SWITCH_LABEL);
  const buttons = VARIANTS.map((variant) => variantButton(variant, options.onVariant));
  variantSwitch.append(...buttons);

  element.append(wordmark, indicator, variantSwitch);
  root.prepend(element);

  return {
    element,
    update(view: ViewState): void {
      items.forEach((item, index) => {
        if (index === view.slide) {
          item.setAttribute('aria-current', 'step');
        } else {
          item.removeAttribute('aria-current');
        }
      });
      for (const button of buttons) {
        button.setAttribute('aria-pressed', String(button.dataset.variant === view.variant));
      }
    },
  };
}
