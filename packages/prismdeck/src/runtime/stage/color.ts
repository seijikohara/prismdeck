/**
 * sRGB color math for contrast checks. Luminance and contrast follow WCAG 2: the relative
 * luminance of linear sRGB, and the contrast ratio with the 0.05 flare term.
 */

const HEX_COLOR = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i;
const HEX_RADIX = 16;
const CHANNEL_MAX = 255;

/** sRGB transfer function constants (IEC 61966-2-1). */
const SRGB_ENCODED_KNEE = 0.040_45;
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
function srgbToLinear(channel: number): number {
  return channel <= SRGB_ENCODED_KNEE
    ? channel / SRGB_LINEAR_SLOPE
    : ((channel + SRGB_OFFSET) / SRGB_SCALE) ** SRGB_GAMMA;
}

/** Linear light (0..1) of a channel written as two hex digits. */
function linearChannel(digits: string): number {
  return srgbToLinear(Number.parseInt(digits, HEX_RADIX) / CHANNEL_MAX);
}

/** WCAG 2 relative luminance (0..1) of a `#rrggbb` color. Throws SyntaxError for any other format. */
export function relativeLuminance(hex: string): number {
  const match = HEX_COLOR.exec(hex);
  if (match === null) {
    throw new SyntaxError(`"${hex}" is not a #rrggbb color`);
  }
  const [, r = '', g = '', b = ''] = match;
  return (
    linearChannel(r) * LUMINANCE_WEIGHT_R +
    linearChannel(g) * LUMINANCE_WEIGHT_G +
    linearChannel(b) * LUMINANCE_WEIGHT_B
  );
}

/** WCAG 2 contrast ratio (1..21) between two relative luminances, in either order. */
export function contrastRatio(luminanceA: number, luminanceB: number): number {
  const lighter = Math.max(luminanceA, luminanceB);
  const darker = Math.min(luminanceA, luminanceB);
  return (lighter + CONTRAST_FLARE) / (darker + CONTRAST_FLARE);
}

/** WCAG 2 contrast ratio of the `#rrggbb` color `hex` against a pixel of relative luminance `luminance`. */
export function contrastOnLuminance(hex: string, luminance: number): number {
  return contrastRatio(relativeLuminance(hex), luminance);
}
