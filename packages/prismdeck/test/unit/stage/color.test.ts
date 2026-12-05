import {
  contrastOnLuminance,
  contrastRatio,
  relativeLuminance,
} from '../../../src/runtime/stage/color.ts';

test('relative luminance follows WCAG 2 for black, white and a mid gray', () => {
  expect(relativeLuminance('#000000')).toBe(0);
  expect(relativeLuminance('#ffffff')).toBeCloseTo(1, 12);
  // sRGB 0x80 decodes to about 0.2159 in linear light.
  expect(relativeLuminance('#808080')).toBeCloseTo(0.2159, 4);
  expect(relativeLuminance('#FF2BD6')).toBe(relativeLuminance('#ff2bd6'));
});

test('relative luminance rejects anything but #rrggbb', () => {
  for (const bad of ['#fff', 'ff2bd6', '#ff2bd6ff', 'red', '#gg0000', '']) {
    expect(() => relativeLuminance(bad)).toThrow(SyntaxError);
  }
});

test('the contrast ratio is 21:1 for white on black and symmetric', () => {
  expect(contrastRatio(1, 0)).toBeCloseTo(21, 12);
  expect(contrastRatio(0, 1)).toBe(contrastRatio(1, 0));
  expect(contrastRatio(0.3, 0.3)).toBe(1);
});

test('contrastOnLuminance compares a color with a pixel of the given luminance', () => {
  expect(contrastOnLuminance('#ffffff', 0)).toBeCloseTo(21, 12);
  expect(contrastOnLuminance('#000000', 0)).toBe(1);
  expect(contrastOnLuminance('#808080', 0.2159)).toBeCloseTo(1, 3);
});
