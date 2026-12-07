/**
 * sRGB color math for contrast checks and shader uniforms. Luminance and contrast follow
 * WCAG 2: the relative luminance of linear sRGB, and the contrast ratio with the 0.05 flare
 * term. `Vec3` is the one three-component vector type of the runtime.
 */

/**
 * Three numbers: a linear or sRGB-encoded color (channels 0..1 for displayable colors, more
 * where shader math scales them), or a point or direction in space.
 */
export type Vec3 = readonly [number, number, number];

const HEX_COLOR = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i;
const HEX_RADIX = 16;
const CHANNEL_MAX = 255;

/** sRGB transfer function constants (IEC 61966-2-1). */
const SRGB_ENCODED_KNEE = 0.040_45;
const SRGB_LINEAR_KNEE = 0.003_130_8;
const SRGB_LINEAR_SLOPE = 12.92;
const SRGB_GAMMA = 2.4;
const SRGB_OFFSET = 0.055;
const SRGB_SCALE = 1.055;

/** WCAG 2 relative luminance weights of linear R, G and B. */
const LUMINANCE_WEIGHT_R = 0.2126;
const LUMINANCE_WEIGHT_G = 0.7152;
const LUMINANCE_WEIGHT_B = 0.0722;
/** Flare term added to both luminances of the WCAG contrast ratio. */
const CONTRAST_FLARE = 0.05;

/** Decodes one sRGB-encoded channel (0..1) to linear light. */
export function srgbToLinear(channel: number): number {
  return channel <= SRGB_ENCODED_KNEE
    ? channel / SRGB_LINEAR_SLOPE
    : ((channel + SRGB_OFFSET) / SRGB_SCALE) ** SRGB_GAMMA;
}

/** Encodes one linear-light channel (0..1) to sRGB. */
function linearToSrgb(channel: number): number {
  return channel <= SRGB_LINEAR_KNEE
    ? channel * SRGB_LINEAR_SLOPE
    : SRGB_SCALE * channel ** (1 / SRGB_GAMMA) - SRGB_OFFSET;
}

/** One sRGB channel (0..1) written as two hex digits. */
function hexChannel(digits: string): number {
  return Number.parseInt(digits, HEX_RADIX) / CHANNEL_MAX;
}

/**
 * The sRGB-encoded channels (0..1, as CSS blends them) of a `#rrggbb` color. Throws
 * SyntaxError for any other format.
 */
export function hexToSrgb(hex: string): Vec3 {
  const match = HEX_COLOR.exec(hex);
  if (match === null) {
    throw new SyntaxError(`"${hex}" is not a #rrggbb color`);
  }
  const [, r = '', g = '', b = ''] = match;
  return [hexChannel(r), hexChannel(g), hexChannel(b)];
}

/** Linear RGB of a `#rrggbb` color. Throws SyntaxError for any other format. */
export function hexToLinear(hex: string): Vec3 {
  const [r, g, b] = hexToSrgb(hex);
  return [srgbToLinear(r), srgbToLinear(g), srgbToLinear(b)];
}

/** WCAG 2 relative luminance of a linear RGB color. */
export function luminance(linear: Vec3): number {
  return (
    linear[0] * LUMINANCE_WEIGHT_R + linear[1] * LUMINANCE_WEIGHT_G + linear[2] * LUMINANCE_WEIGHT_B
  );
}

/** WCAG 2 relative luminance (0..1) of a `#rrggbb` color. Throws SyntaxError for any other format. */
export function relativeLuminance(hex: string): number {
  return luminance(hexToLinear(hex));
}

/** WCAG 2 contrast ratio (1..21) between two relative luminances, in either order. */
function luminanceContrast(luminanceA: number, luminanceB: number): number {
  const lighter = Math.max(luminanceA, luminanceB);
  const darker = Math.min(luminanceA, luminanceB);
  return (lighter + CONTRAST_FLARE) / (darker + CONTRAST_FLARE);
}

/** WCAG 2 contrast ratio (1..21) between two linear RGB colors, in either order. */
export function contrastRatio(a: Vec3, b: Vec3): number {
  return luminanceContrast(luminance(a), luminance(b));
}

/** WCAG 2 contrast ratio of the `#rrggbb` color `hex` against a pixel of relative luminance `luminance`. */
export function contrastOnLuminance(hex: string, pixelLuminance: number): number {
  return luminanceContrast(relativeLuminance(hex), pixelLuminance);
}

/**
 * The linear RGB color `linear` after each of its sRGB-encoded channels rises by `dither`
 * (0..1, so one 8-bit code value is 1/255).
 */
export function raiseEncoded(linear: Vec3, dither: number): Vec3 {
  const raise = (channel: number): number => srgbToLinear(linearToSrgb(channel) + dither);
  return [raise(linear[0]), raise(linear[1]), raise(linear[2])];
}

/**
 * The gray of relative luminance `grayLuminance` after its encoded channels rise by `dither`,
 * in linear RGB: the brightest pixel a shader that writes up to that luminance and dithers by
 * up to `dither` can store. At the same luminance, the gray rises more than the primaries and
 * the preset's spectrum colors.
 */
export function capPixel(grayLuminance: number, dither: number): Vec3 {
  return raiseEncoded([grayLuminance, grayLuminance, grayLuminance], dither);
}

/**
 * The luminance a shader may write so that its pixels, raised by up to `dither` once encoded,
 * stay at or below `maxLuminance`: the gray one `dither` below the gray at the cap.
 */
export function luminanceUnderDither(maxLuminance: number, dither: number): number {
  return srgbToLinear(linearToSrgb(maxLuminance) - dither);
}
