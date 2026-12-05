import { BACKGROUND_MAX_LUMINANCE } from '../../../src/runtime/stage/constants.ts';
import {
  capPixel,
  contrastOnLuminance,
  contrastRatio,
  hexToLinear,
  hexToSrgb,
  luminance,
  luminanceUnderDither,
  raiseEncoded,
  relativeLuminance,
} from '../../../src/runtime/stage/color.ts';

/** One 8-bit code value of an sRGB-encoded channel. */
const CODE_VALUE = 1 / 255;
/** WCAG 2 AA contrast for body text. */
const AA_CONTRAST = 4.5;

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
    expect(() => hexToSrgb(bad)).toThrow(SyntaxError);
  }
});

test('hexToSrgb reads the encoded channels and hexToLinear decodes them', () => {
  expect(hexToSrgb('#ff8000')).toEqual([1, 128 / 255, 0]);
  const [red, green, blue] = hexToLinear('#ff8000');
  expect(red).toBe(1);
  expect(green).toBeCloseTo(0.2159, 4);
  expect(blue).toBe(0);
  expect(luminance(hexToLinear('#3d5cff'))).toBe(relativeLuminance('#3d5cff'));
});

test('the contrast ratio is 21:1 for white on black and symmetric', () => {
  const white = [1, 1, 1] as const;
  const black = [0, 0, 0] as const;
  expect(contrastRatio(white, black)).toBeCloseTo(21, 12);
  expect(contrastRatio(black, white)).toBe(contrastRatio(white, black));
  expect(contrastRatio([0.3, 0.3, 0.3], [0.3, 0.3, 0.3])).toBe(1);
});

test('contrastOnLuminance compares a color with a pixel of the given luminance', () => {
  expect(contrastOnLuminance('#ffffff', 0)).toBeCloseTo(21, 12);
  expect(contrastOnLuminance('#000000', 0)).toBe(1);
  expect(contrastOnLuminance('#808080', 0.2159)).toBeCloseTo(1, 3);
});

test('the background cap keeps --text-2 and --text-3 at 4.5:1 after one code value of dithering', () => {
  const brightest = capPixel(BACKGROUND_MAX_LUMINANCE, CODE_VALUE);
  expect(contrastRatio(hexToLinear('#8e8e93'), brightest)).toBeGreaterThanOrEqual(AA_CONTRAST);
  expect(contrastRatio(hexToLinear('#a1a1a6'), brightest)).toBeGreaterThanOrEqual(AA_CONTRAST);
});

test('capPixel is the gray of the given luminance, raised by the dither once encoded', () => {
  const [red, green, blue] = capPixel(BACKGROUND_MAX_LUMINANCE, 0);
  expect(red).toBeCloseTo(BACKGROUND_MAX_LUMINANCE, 12);
  expect([green, blue]).toEqual([red, red]);
  expect(luminance(capPixel(BACKGROUND_MAX_LUMINANCE, CODE_VALUE))).toBeGreaterThan(
    BACKGROUND_MAX_LUMINANCE,
  );
  expect(raiseEncoded([0, 0, 0], CODE_VALUE)[0]).toBeCloseTo(CODE_VALUE / 12.92, 12);
});

test('luminanceUnderDither leaves room for the dither below the cap', () => {
  const below = luminanceUnderDither(BACKGROUND_MAX_LUMINANCE, CODE_VALUE);
  expect(below).toBeLessThan(BACKGROUND_MAX_LUMINANCE);
  expect(luminance(capPixel(below, CODE_VALUE))).toBeCloseTo(BACKGROUND_MAX_LUMINANCE, 12);
  expect(luminanceUnderDither(BACKGROUND_MAX_LUMINANCE, 0)).toBeCloseTo(
    BACKGROUND_MAX_LUMINANCE,
    12,
  );
});
