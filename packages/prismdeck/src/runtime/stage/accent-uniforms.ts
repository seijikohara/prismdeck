/**
 * A slide's accent as shader uniforms. Colors are linear RGB scaled to unit luminance, so
 * every hue lights a shader equally and a shader states brightness in units of its cap.
 */
import { PRESETS } from '../../config/presets.ts';
import type { AccentPair } from '../../deck-data.ts';
import { type Vec3, hexToLinear, luminance } from './color.ts';
import { clamp01, lerpVec3 } from './space/math.ts';

/** The colors one frame of the background is drawn with. */
export interface AccentUniforms {
  /** The slide's accent color `a`, at unit luminance. */
  readonly colorA: Vec3;
  /** The slide's accent color `b`, at unit luminance. */
  readonly colorB: Vec3;
  /**
   * Weight of the spectrum colors against `colorA` and `colorB`: 0 on a slide with an accent
   * pair, 1 on a slide that uses the full spectrum, in between while a blend runs.
   */
  readonly spectrumMix: number;
}

/** AccentUniforms whose colors and mix mixAccentUniforms writes in place. */
export interface WritableAccentUniforms extends AccentUniforms {
  readonly colorA: [number, number, number];
  readonly colorB: [number, number, number];
  spectrumMix: number;
}

/** A block for mixAccentUniforms to write into, kept across frames. */
export function accentUniformsBlock(): WritableAccentUniforms {
  return { colorA: [0, 0, 0], colorB: [0, 0, 0], spectrumMix: 0 };
}

function lerp(from: number, to: number, t: number): number {
  return from + (to - from) * t;
}

/** Linear RGB of `hex` scaled to relative luminance 1, keeping its hue. Throws RangeError for black. */
export function unitLuminance(hex: string): Vec3 {
  const rgb = hexToLinear(hex);
  const level = luminance(rgb);
  if (level <= 0) {
    throw new RangeError(`${hex} has no luminance to scale`);
  }
  return [rgb[0] / level, rgb[1] / level, rgb[2] / level];
}

/** The uniforms of a slide with `accent`; `spectrum` is the slide's `spectrum` flag. */
export function accentUniforms(accent: AccentPair, spectrum: boolean): AccentUniforms {
  return {
    colorA: unitLuminance(accent.a),
    colorB: unitLuminance(accent.b),
    spectrumMix: spectrum ? 1 : 0,
  };
}

/** Writes `from` to `to` at `t` into `out`, channel by channel. */
function lerpVec3Into(from: Vec3, to: Vec3, t: number, out: [number, number, number]): void {
  out[0] = lerp(from[0], to[0], t);
  out[1] = lerp(from[1], to[1], t);
  out[2] = lerp(from[2], to[2], t);
}

/**
 * The uniforms `t` of the way from `from` to `to`, `t` clamped to 0..1; the ends are returned
 * as they are. Between them, the uniforms are written into `into` and returned when it is
 * given, else into a new block. Colors at unit luminance stay at unit luminance, as luminance
 * is linear in linear RGB.
 */
export function mixAccentUniforms(
  from: AccentUniforms,
  to: AccentUniforms,
  t: number,
  into?: WritableAccentUniforms,
): AccentUniforms {
  const amount = clamp01(t);
  if (amount === 0) {
    return from;
  }
  if (amount === 1) {
    return to;
  }
  if (into === undefined) {
    return {
      colorA: lerpVec3(from.colorA, to.colorA, amount),
      colorB: lerpVec3(from.colorB, to.colorB, amount),
      spectrumMix: lerp(from.spectrumMix, to.spectrumMix, amount),
    };
  }
  lerpVec3Into(from.colorA, to.colorA, amount, into.colorA);
  lerpVec3Into(from.colorB, to.colorB, amount, into.colorB);
  into.spectrumMix = lerp(from.spectrumMix, to.spectrumMix, amount);
  return into;
}

/** The spectrum colors of the `neon` preset in order, at unit luminance. */
export const SPECTRUM_COLORS: readonly Vec3[] = PRESETS.neon.colors.spectrum.map(unitLuminance);
