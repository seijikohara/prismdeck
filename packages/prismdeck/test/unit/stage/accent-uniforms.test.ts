import { PRESETS } from '../../../src/config/presets.ts';
import type { AccentPair } from '../../../src/deck-data.ts';
import {
  SPECTRUM_COLORS,
  accentUniforms,
  accentUniformsBlock,
  mixAccentUniforms,
  unitLuminance,
} from '../../../src/runtime/stage/accent-uniforms.ts';
import { type Vec3, hexToLinear, luminance } from '../../../src/runtime/stage/color.ts';

const SPECTRUM = PRESETS.neon.colors.spectrum;

/** The accent of two neighbors in the spectrum, as the compiler assigns slides. */
function accentAt(index: number): AccentPair {
  return {
    a: SPECTRUM[index % SPECTRUM.length] ?? '',
    b: SPECTRUM[(index + 1) % SPECTRUM.length] ?? '',
  };
}

/** Expects `scaled` to be `original` times one positive factor: the same hue. */
function expectSameHue(scaled: Vec3, original: Vec3): void {
  const factor = luminance(scaled) / luminance(original);
  expect(factor).toBeGreaterThan(0);
  for (const [index, channel] of original.entries()) {
    expect(scaled[index]).toBeCloseTo(channel * factor, 9);
  }
}

test('unitLuminance scales a color to luminance 1 and keeps its hue', () => {
  for (const color of SPECTRUM) {
    const scaled = unitLuminance(color);
    expect(luminance(scaled)).toBeCloseTo(1, 9);
    expectSameHue(scaled, hexToLinear(color));
  }
  expect(() => unitLuminance('#000000')).toThrow(RangeError);
});

test('accent uniforms have unit luminance and mix linearly', () => {
  const from = accentUniforms(accentAt(0), false);
  const to = accentUniforms(accentAt(4), true);
  expect(luminance(from.colorA)).toBeCloseTo(1, 9);
  expect(luminance(from.colorB)).toBeCloseTo(1, 9);
  expect([from.spectrumMix, to.spectrumMix]).toEqual([0, 1]);
  expect(from.colorA).toEqual(unitLuminance(accentAt(0).a));

  const half = mixAccentUniforms(from, to, 0.5);
  expect(half.spectrumMix).toBeCloseTo(0.5, 12);
  for (const [index, channel] of half.colorB.entries()) {
    expect(channel).toBeCloseTo(((from.colorB[index] ?? 0) + (to.colorB[index] ?? 0)) / 2, 12);
  }
  for (const t of [0.1, 0.25, 0.5, 0.75, 0.9]) {
    const mixed = mixAccentUniforms(from, to, t);
    expect(luminance(mixed.colorA)).toBeCloseTo(1, 9);
    expect(luminance(mixed.colorB)).toBeCloseTo(1, 9);
  }
});

test('the mix returns its ends at 0 and 1 and clamps beyond them', () => {
  const from = accentUniforms(accentAt(2), false);
  const to = accentUniforms(accentAt(7), false);
  expect(mixAccentUniforms(from, to, 0)).toBe(from);
  expect(mixAccentUniforms(from, to, 1)).toBe(to);
  expect(mixAccentUniforms(from, to, -1)).toBe(from);
  expect(mixAccentUniforms(from, to, 2)).toBe(to);
});

test('the mix writes between its ends into the block it is given, frame after frame', () => {
  const from = accentUniforms(accentAt(2), false);
  const to = accentUniforms(accentAt(7), true);
  const block = accentUniformsBlock();
  for (const t of [0.25, 0.5, 0.75]) {
    const mixed = mixAccentUniforms(from, to, t, block);
    expect(mixed).toBe(block);
    expect(mixed).toEqual(mixAccentUniforms(from, to, t));
  }
  expect(mixAccentUniforms(from, to, 0, block)).toBe(from);
  expect(mixAccentUniforms(from, to, 1, block)).toBe(to);
});

test('the spectrum colors are the neon spectrum in order, at unit luminance', () => {
  expect(SPECTRUM_COLORS).toHaveLength(SPECTRUM.length);
  for (const [index, color] of SPECTRUM.entries()) {
    expect(SPECTRUM_COLORS[index]).toEqual(unitLuminance(color));
  }
});
