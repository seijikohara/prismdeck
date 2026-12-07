import { backingStoreSize } from '../../../src/runtime/stage/canvas-renderer.ts';

const STAGE = { width: 1920, height: 1080 };

test('takes one texel per device pixel of the content box up to a ratio of 2', () => {
  expect(backingStoreSize(STAGE, { width: 3840, height: 2160 }, 2)).toEqual({
    width: 3840,
    height: 2160,
  });
  expect(backingStoreSize(STAGE, { width: 1920, height: 1080 }, 1)).toEqual(STAGE);
});

test('caps a device pixel ratio of 3 at 2', () => {
  expect(backingStoreSize(STAGE, { width: 5760, height: 3240 }, 3)).toEqual({
    width: 3840,
    height: 2160,
  });
});

test('scales the CSS size by the capped ratio without a device pixel content box', () => {
  expect(backingStoreSize(STAGE, null, 3)).toEqual({ width: 3840, height: 2160 });
  expect(backingStoreSize(STAGE, null, 1.5)).toEqual({ width: 2880, height: 1620 });
  expect(backingStoreSize({ width: 0, height: 0 }, null, 2)).toEqual({ width: 1, height: 1 });
});
