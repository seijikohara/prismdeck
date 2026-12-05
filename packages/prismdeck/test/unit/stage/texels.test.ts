import { mipLevels, textureExtent } from '../../../src/runtime/stage/texels.ts';

test('stores ceil texels and samples size / ceil', () => {
  expect(textureExtent({ width: 200.296875, height: 100.296875 })).toEqual({
    width: 201,
    height: 101,
    u: 200.296875 / 201,
    v: 100.296875 / 101,
  });
});

test('samples a whole-texel size whole', () => {
  expect(textureExtent({ width: 1920, height: 1080 })).toEqual({
    width: 1920,
    height: 1080,
    u: 1,
    v: 1,
  });
});

test('reports an empty element as zero texels sampled whole', () => {
  expect(textureExtent({ width: 0, height: 0 })).toEqual({ width: 0, height: 0, u: 1, v: 1 });
});

test('mip levels down to 1x1', () => {
  expect(mipLevels(1920, 1080)).toBe(11);
  expect(mipLevels(1, 1)).toBe(1);
  // 300 → 150 → 75 → 37 → 18 → 9 → 4 → 2 → 1
  expect(mipLevels(300, 100)).toBe(9);
});
