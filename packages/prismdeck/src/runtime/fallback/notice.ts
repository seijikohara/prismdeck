/**
 * The notice of the unsupported mode: the only content of the deck root in a browser
 * without HTML in Canvas or WebGPU element uploads.
 */
import { UNSUPPORTED_NOTICE } from '../detect.ts';

/** Replaces the content of `root` with the unsupported notice. */
export function showNotice(root: HTMLElement): void {
  const text = document.createElement('p');
  text.textContent = UNSUPPORTED_NOTICE;
  const notice = document.createElement('main');
  notice.className = 'notice';
  notice.append(text);
  root.replaceChildren(notice);
}
