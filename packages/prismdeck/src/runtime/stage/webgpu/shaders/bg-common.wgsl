// The shared head of the background shaders (bg-*.wgsl): inputs, noise, the slide palette and
// the output stage that caps brightness. webgpu/background.ts joins fullscreen.wgsl,
// `const SPECTRUM_SIZE`, this file and the variant's fragment entry point, `background`.
//
// Brightness: a variant writes linear RGB in units of the luminance cap, so palette(t) * k has
// luminance k. emit() rolls values above SHOULDER_KNEE off toward 1 and scales by
// steady.maxLuminance, so no pixel exceeds the cap whatever a variant adds up. The cap sits one
// 8-bit code value below BACKGROUND_MAX_LUMINANCE, which leaves room for the dither and for the
// rounding of the 8-bit store.
//
// Rows: the variants count y up from the bottom of the target. fragPosition() turns
// @builtin(position), which counts y down from the top, into that, and the pointer arrives
// counted from the bottom as well.

// What changes from frame to frame; pushed to the frame's uniform ring.
struct BackgroundFrame {
  size: vec2f,       // width, height of the target in pixels (the pass covers all of it)
  pointer: vec2f,    // 0..1 from the bottom-left corner of the target
  colorA: vec3f,     // accent color a, linear RGB at unit luminance
  time: f32,         // seconds
  colorB: vec3f,     // accent color b, linear RGB at unit luminance
  spectrumMix: f32,  // 0 = colors a and b, 1 = the spectrum
}

// What never changes; written once per device.
struct BackgroundSteady {
  spectrum: array<vec4f, SPECTRUM_SIZE>, // the spectrum colors in .rgb, at unit luminance
  maxLuminance: f32,                     // relative luminance emit() scales the cap to
}

@group(0) @binding(0) var<uniform> frame: BackgroundFrame;
@group(0) @binding(1) var<uniform> steady: BackgroundSteady;

const TAU: f32 = 6.28318530718;
const LUMA: vec3f = vec3f(0.2126, 0.7152, 0.0722);
const FBM_OCTAVES: i32 = 5;
// Each octave turns by about 37 degrees and doubles the frequency.
const OCTAVE: mat2x2f = mat2x2f(1.6, 1.2, -1.2, 1.6);
// Share of the cap passed through unchanged; above it, values roll off toward the cap.
const SHOULDER_KNEE: f32 = 0.6;
// One 8-bit code value; the dither moves a channel by up to half of one.
const CODE_VALUE: f32 = 1.0 / 255.0;

// The pixel's position in the target, counted from its bottom-left corner; pixel centers
// sit at half pixels on both axes.
fn fragPosition(position: vec4f) -> vec2f {
  return vec2f(position.x, frame.size.y - position.y);
}

// ---------- Noise ----------

// Two pseudo-random numbers in 0..1 for a point, from a hash without sine, which stays stable
// on GPUs whose sine is imprecise for large arguments. The constants are those of hash22 in
// "Hash without Sine" by David Hoskins, https://www.shadertoy.com/view/4djSRW (MIT License):
//
// Copyright (c)2014 David Hoskins.
//
// Permission is hereby granted, free of charge, to any person obtaining a copy
// of this software and associated documentation files (the "Software"), to deal
// in the Software without restriction, including without limitation the rights
// to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
// copies of the Software, and to permit persons to whom the Software is
// furnished to do so, subject to the following conditions:
//
// The above copyright notice and this permission notice shall be included in all
// copies or substantial portions of the Software.
//
// THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
// IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
// FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
// AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
// LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
// OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
// SOFTWARE.
fn hash22(p: vec2f) -> vec2f {
  var p3 = fract(p.xyx * vec3f(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.xx + p3.yz) * p3.zy);
}

// Gradient noise, about -1..1, with a quintic fade so that its slope is continuous.
fn noise(p: vec2f) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  let a = dot(hash22(i) * 2.0 - 1.0, f);
  let b = dot(hash22(i + vec2f(1.0, 0.0)) * 2.0 - 1.0, f - vec2f(1.0, 0.0));
  let c = dot(hash22(i + vec2f(0.0, 1.0)) * 2.0 - 1.0, f - vec2f(0.0, 1.0));
  let d = dot(hash22(i + vec2f(1.0, 1.0)) * 2.0 - 1.0, f - vec2f(1.0, 1.0));
  return 2.0 * mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

// Fractal noise, about 0..1, centered on 0.5.
fn fbm(start: vec2f) -> f32 {
  var p = start;
  var sum = 0.0;
  var amplitude = 0.5;
  for (var octave = 0; octave < FBM_OCTAVES; octave++) {
    sum += amplitude * noise(p);
    p = OCTAVE * p;
    amplitude *= 0.5;
  }
  return 0.5 + 0.5 * sum;
}

// ---------- Palette ----------

// The spectrum as a loop: t = 0..1 runs through the colors and back to the first.
fn spectrumAt(t: f32) -> vec3f {
  let x = fract(t) * f32(SPECTRUM_SIZE);
  let i = min(u32(x), SPECTRUM_SIZE - 1u);
  let j = (i + 1u) % SPECTRUM_SIZE;
  return mix(steady.spectrum[i].rgb, steady.spectrum[j].rgb, smoothstep(0.0, 1.0, fract(x)));
}

// The slide color at t, also a loop: color a at t = 0, color b at t = 0.5, a again at t = 1.
// Every result has unit luminance.
fn palette(t: f32) -> vec3f {
  let pair = mix(frame.colorA, frame.colorB, 0.5 - 0.5 * cos(TAU * t));
  return mix(pair, spectrumAt(t), frame.spectrumMix);
}

// ---------- Output ----------

// Luminance in units of the cap: unchanged up to the knee, then an exponential shoulder that
// approaches 1 without reaching it.
fn shoulder(level: f32) -> f32 {
  let range = 1.0 - SHOULDER_KNEE;
  let over = max(level - SHOULDER_KNEE, 0.0);
  return min(level, SHOULDER_KNEE) + range * (1.0 - exp(-over / range));
}

fn encodeSrgb(linear: vec3f) -> vec3f {
  let curve = 1.055 * pow(linear, vec3f(1.0 / 2.4)) - 0.055;
  return mix(linear * 12.92, curve, step(vec3f(0.0031308), linear));
}

// `raw` (linear RGB in units of the cap) as an opaque sRGB-encoded pixel at `frag`
// (fragPosition()). The hue is kept; only the luminance is compressed. A dither of under one
// code value breaks up banding in the dark gradients; channels at black stay black.
fn emit(raw: vec3f, frag: vec2f) -> vec4f {
  let color = max(raw, vec3f(0.0));
  let level = dot(color, LUMA);
  var capped = vec3f(0.0);
  if (level > 0.0) {
    capped = color * (shoulder(level) / level);
  }
  var srgb = encodeSrgb(capped * steady.maxLuminance);
  // Interleaved gradient noise: 0..1, different at neighboring pixels.
  let dither = fract(52.9829189 * fract(dot(frag, vec2f(0.06711056, 0.00583715))));
  srgb += (dither - 0.5) * CODE_VALUE * step(vec3f(0.5 * CODE_VALUE), srgb);
  return vec4f(srgb, 1.0);
}
