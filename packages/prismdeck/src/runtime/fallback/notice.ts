/**
 * The notice of the unsupported mode: the only content of the deck root in a browser
 * without HTML in Canvas or WebGPU element uploads. A second paragraph links to the README,
 * which states the supported browsers and holds the documentation.
 */
import {
  UNSUPPORTED_NOTICE,
  UNSUPPORTED_README_LINK_TEXT,
  UNSUPPORTED_README_URL,
} from '../detect.ts';

/**
 * Replaces the content of `root` with the unsupported notice and the README link, made with
 * the elements of `root`'s document.
 */
export function showNotice(root: HTMLElement): void {
  const document = root.ownerDocument;
  const text = document.createElement('p');
  text.textContent = UNSUPPORTED_NOTICE;
  const link = document.createElement('a');
  link.href = UNSUPPORTED_README_URL;
  link.textContent = UNSUPPORTED_README_LINK_TEXT;
  const linkParagraph = document.createElement('p');
  linkParagraph.append(link);
  const notice = document.createElement('main');
  notice.className = 'notice';
  notice.append(text, linkParagraph);
  root.replaceChildren(notice);
}
