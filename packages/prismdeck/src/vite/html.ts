import type { DeckData } from '../deck-data.ts';
import { PUBLIC_PATHS } from './virtual.ts';

/** The id of the element that the entry modules mount into. */
export const MOUNT_ROOT_ID = 'prismdeck';

const PRESENTER_TITLE_SUFFIX = ' (presenter)';

/**
 * The icon of a page whose deck has no icon of its own: an empty one, so the browser
 * requests no `/favicon.ico`, which a static host answers with 404.
 */
const EMPTY_ICON = 'data:,';

/**
 * The root-relative URL of the icon that a deck's public directory may hold. Vite rewrites
 * the URL of a public file in the HTML relative to each page for `base: './'`.
 */
export const PUBLIC_ICON = '/favicon.ico';

type PageDeck = Pick<DeckData, 'title' | 'lang'>;

/** The options of the page HTML. */
export interface PageOptions {
  /** The URL of the page icon; an empty icon by default. */
  readonly icon?: string;
}

const HTML_ESCAPES: Readonly<Record<string, string>> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

/** Escapes `text` for HTML text and for a quoted attribute value. */
function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (character) => HTML_ESCAPES[character] ?? character);
}

function page(title: string, lang: string, entry: string, options: PageOptions): string {
  return `<!doctype html>
<html lang="${escapeHtml(lang)}">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <link rel="icon" href="${escapeHtml(options.icon ?? EMPTY_ICON)}">
    <title>${escapeHtml(title)}</title>
  </head>
  <body>
    <div id="${MOUNT_ROOT_ID}"></div>
    <script type="module" src="${entry}"></script>
  </body>
</html>
`;
}

/** The HTML of `index.html`, which loads the audience entry. */
export function audienceHtml(deck: PageDeck, options: PageOptions = {}): string {
  return page(deck.title, deck.lang, PUBLIC_PATHS.audience, options);
}

/** The HTML of `presenter/index.html`, which loads the presenter entry. */
export function presenterHtml(deck: PageDeck, options: PageOptions = {}): string {
  return page(`${deck.title}${PRESENTER_TITLE_SUFFIX}`, deck.lang, PUBLIC_PATHS.presenter, options);
}
