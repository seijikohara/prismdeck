// @vitest-environment happy-dom
import {
  UNSUPPORTED_NOTICE,
  UNSUPPORTED_README_LINK_TEXT,
  UNSUPPORTED_README_URL,
} from '../../../src/runtime/detect.ts';
import { showNotice } from '../../../src/runtime/fallback/notice.ts';

test('the notice holds UNSUPPORTED_NOTICE and one README link, and replaces the root content', () => {
  const root = document.createElement('div');
  root.append(document.createElement('canvas'));
  showNotice(root);
  expect(root.querySelector('main.notice > p:first-child')?.textContent).toBe(UNSUPPORTED_NOTICE);
  const links = root.querySelectorAll('a');
  expect(links).toHaveLength(1);
  expect(links[0]?.getAttribute('href')).toBe(UNSUPPORTED_README_URL);
  expect(links[0]?.textContent).toBe(UNSUPPORTED_README_LINK_TEXT);
  expect(links[0]?.hasAttribute('target')).toBe(false);
  expect(root.querySelector('canvas')).toBeNull();
  expect(root.textContent).toBe(UNSUPPORTED_NOTICE + UNSUPPORTED_README_LINK_TEXT);
});

test('builds the notice with the elements of the root’s document', () => {
  const other = document.implementation.createHTMLDocument('');
  const root = other.createElement('div');
  other.body.append(root);
  const created = vi.spyOn(document, 'createElement');
  try {
    showNotice(root);
    expect(created).not.toHaveBeenCalled();
    expect(root.querySelector('main.notice a')).not.toBeNull();
  } finally {
    created.mockRestore();
  }
});
