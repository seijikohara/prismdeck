// @vitest-environment happy-dom
import { DRAWABLE } from '../../../src/runtime/detect.ts';
import { noSnapshotYet } from '../../../src/runtime/stage/upload-rule.ts';

function drawableElement(): Element {
  const element = document.createElement('section');
  element.setAttribute(DRAWABLE, '');
  return element;
}

function plainElement(): Element {
  return document.createElement('section');
}

test('an InvalidStateError on a drawable element means no snapshot yet', () => {
  const el = drawableElement();
  expect(
    noSnapshotYet(el, new DOMException('No cached paint record for element.', 'InvalidStateError')),
  ).toBe(true);
  expect(noSnapshotYet(plainElement(), new DOMException('x', 'InvalidStateError'))).toBe(false);
  expect(noSnapshotYet(el, new TypeError('x'))).toBe(false);
});

test('another DOMException on a drawable element is not a missing snapshot', () => {
  expect(noSnapshotYet(drawableElement(), new DOMException('x', 'NotSupportedError'))).toBe(false);
});
