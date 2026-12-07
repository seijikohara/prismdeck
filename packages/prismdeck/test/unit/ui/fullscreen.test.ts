// @vitest-environment happy-dom
import { toggleFullscreen } from '../../../src/runtime/ui/fullscreen.ts';

afterEach(() => {
  Reflect.deleteProperty(document.documentElement, 'requestFullscreen');
  Reflect.deleteProperty(document, 'exitFullscreen');
  Reflect.deleteProperty(document, 'fullscreenElement');
});

test('does not throw when requestFullscreen is undefined', async () => {
  Object.defineProperty(document.documentElement, 'requestFullscreen', {
    configurable: true,
    value: undefined,
  });
  await expect(toggleFullscreen(document)).resolves.toBeUndefined();
});

test('enters full screen on the root element', async () => {
  const request = vi.fn<() => Promise<void>>(() => Promise.resolve());
  Object.defineProperty(document.documentElement, 'requestFullscreen', {
    configurable: true,
    value: request,
  });
  await toggleFullscreen(document);
  expect(request).toHaveBeenCalledOnce();
  expect(request.mock.contexts[0]).toBe(document.documentElement);
});

test('leaves full screen when an element is in full screen', async () => {
  const exit = vi.fn<() => Promise<void>>(() => Promise.resolve());
  Object.defineProperty(document, 'fullscreenElement', {
    configurable: true,
    value: document.documentElement,
  });
  Object.defineProperty(document, 'exitFullscreen', { configurable: true, value: exit });
  await toggleFullscreen(document);
  expect(exit).toHaveBeenCalledOnce();
});

test('passes a refused request on to the caller', async () => {
  const refusal = new TypeError('Permissions check failed');
  Object.defineProperty(document.documentElement, 'requestFullscreen', {
    configurable: true,
    value: () => Promise.reject(refusal),
  });
  await expect(toggleFullscreen(document)).rejects.toBe(refusal);
});
