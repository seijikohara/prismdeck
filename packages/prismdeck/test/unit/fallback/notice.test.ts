// @vitest-environment happy-dom
import { UNSUPPORTED_NOTICE } from '../../../src/runtime/detect.ts';
import { showNotice } from '../../../src/runtime/fallback/notice.ts';

test('the notice text equals UNSUPPORTED_NOTICE and replaces the root content', () => {
  const root = document.createElement('div');
  root.append(document.createElement('canvas'));
  showNotice(root);
  expect(root.textContent).toBe(UNSUPPORTED_NOTICE);
  expect(root.querySelector('canvas')).toBeNull();
});
