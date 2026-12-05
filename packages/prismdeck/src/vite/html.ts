import type { DeckData } from '../deck-data.ts';
import { PUBLIC_PATHS } from './virtual.ts';

/** The id of the element that the entry modules mount into. */
export const MOUNT_ROOT_ID = 'prismdeck';

const PRESENTER_TITLE_SUFFIX = ' (presenter)';

type PageDeck = Pick<DeckData, 'title' | 'lang'>;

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

function page(title: string, lang: string, entry: string): string {
  return `<!doctype html>
<html lang="${escapeHtml(lang)}">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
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
export function audienceHtml(deck: PageDeck): string {
  return page(deck.title, deck.lang, PUBLIC_PATHS.audience);
}

/** The HTML of `presenter/index.html`, which loads the presenter entry. */
export function presenterHtml(deck: PageDeck): string {
  return page(`${deck.title}${PRESENTER_TITLE_SUFFIX}`, deck.lang, PUBLIC_PATHS.presenter);
}
