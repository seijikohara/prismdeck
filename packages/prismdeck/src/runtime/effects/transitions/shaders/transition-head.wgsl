// The shared head of the screen-space transitions: the uniform block, the two views, the
// palette, noise and easing. Each transition body defines `fn transition(uv: vec2f) -> vec4f`
// and reads the two views with getFromColor() and getToColor(). transition.ts joins
// `const SPECTRUM_SIZE`, the fullscreen triangle, this head, one body and the fragment entry
// point, which shows the view left at progress 0 and the view flown to at progress 1.
//
// Coordinates: uv runs 0..1 across the stage with y growing downward, as the views hold their
// top in row 0 and @builtin(position) counts rows from the top. Lengths stated in "stage
// heights" are in p = uv * aspect() space, where x runs 0..ratio.
//
// Colors are sRGB-encoded 0..1, as the views hold them; light is added on top and the 8-bit
// target clamps it.
//
// Every texture read is textureSampleLevel: the bodies read in non-uniform control flow
// (early returns, loops over cells), where textureSample is not allowed.

struct Transition {
  progress: f32,      // 0..1, linear in time
  ratio: f32,         // stage width / height
  seed: f32,          // 0..1, new for every move
  fromSpectrum: f32,  // 1 when the slide left uses the full spectrum
  size: vec2f,        // the stage in reference px: REFERENCE_STAGE_HEIGHT_PX tall
  origin: vec2f,      // where the transition starts: 0..1, y down
  resolution: vec2f,  // the target's size in texels
  toSpectrum: f32,    // 1 when the slide flown to uses the full spectrum
  padding: f32,
  fromA: vec4f,       // the slide left: accent a and b, sRGB 0..1 (rgb)
  fromB: vec4f,
  toA: vec4f,         // the slide flown to: accent a and b
  toB: vec4f,
  spectrum: array<vec4f, SPECTRUM_SIZE>, // the spectrum colors, sRGB 0..1 (rgb)
}

@group(0) @binding(0) var<uniform> u: Transition;
@group(0) @binding(1) var linearClamp: sampler;
@group(1) @binding(0) var fromView: texture_2d<f32>;
@group(1) @binding(1) var toView: texture_2d<f32>;

const PI = 3.14159265359;
const TAU = 6.28318530718;
const WHITE = vec3f(1.0);
// Each octave of fbm() turns by about 37 degrees and doubles the frequency.
const OCTAVE = mat2x2f(1.6, 1.2, -1.2, 1.6);

// ---------- Views ----------

fn getFromColor(uv: vec2f) -> vec4f {
  return textureSampleLevel(fromView, linearClamp, uv, 0.0);
}

fn getToColor(uv: vec2f) -> vec4f {
  return textureSampleLevel(toView, linearClamp, uv, 0.0);
}

fn insideStage(uv: vec2f) -> bool {
  return all(uv >= vec2f(0.0)) && all(uv <= vec2f(1.0));
}

// x scaled by the aspect ratio, so lengths are in stage heights in both directions.
fn aspect() -> vec2f {
  return vec2f(u.ratio, 1.0);
}

// Distance from `point` (stage heights) to the farthest corner of the stage.
fn farthestCorner(point: vec2f) -> f32 {
  let extent = aspect();
  return max(
    max(length(point), length(point - vec2f(extent.x, 0.0))),
    max(length(point - vec2f(0.0, extent.y)), length(point - extent))
  );
}

// ---------- Palette ----------

// The spectrum at t (0..1 from the first color to the last), blended smoothly.
fn spectrumAt(t: f32) -> vec3f {
  let position = clamp(t, 0.0, 1.0) * f32(SPECTRUM_SIZE - 1);
  let index = i32(floor(position));
  let next = min(index + 1, SPECTRUM_SIZE - 1);
  return mix(u.spectrum[index].rgb, u.spectrum[next].rgb, smoothstep(0.0, 1.0, fract(position)));
}

// A color of the gradient of the slide left at t (0..1): a to b, or the spectrum.
fn fromAccent(t: f32) -> vec3f {
  return mix(mix(u.fromA.rgb, u.fromB.rgb, clamp(t, 0.0, 1.0)), spectrumAt(t), u.fromSpectrum);
}

// A color of the gradient of the slide flown to at t (0..1).
fn toAccent(t: f32) -> vec3f {
  return mix(mix(u.toA.rgb, u.toB.rgb, clamp(t, 0.0, 1.0)), spectrumAt(t), u.toSpectrum);
}

// ---------- Noise ----------

// Pseudo-random numbers in 0..1 for a point, from a hash without sine, which stays stable on
// GPUs whose sine is imprecise for large arguments. The constants are those of hash12 and
// hash22 in "Hash without Sine" by David Hoskins, https://www.shadertoy.com/view/4djSRW
// (MIT License):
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
fn hash12(p: vec2f) -> f32 {
  var p3 = fract(p.xyx * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

fn hash22(p: vec2f) -> vec2f {
  var p3 = fract(p.xyx * vec3f(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.xx + p3.yz) * p3.zy);
}

// Value noise, 0..1, with a smoothstep fade between the lattice points.
fn valueNoise(p: vec2f) -> f32 {
  let cell = floor(p);
  let f = fract(p);
  let w = f * f * (3.0 - 2.0 * f);
  let a = hash12(cell);
  let b = hash12(cell + vec2f(1.0, 0.0));
  let c = hash12(cell + vec2f(0.0, 1.0));
  let d = hash12(cell + vec2f(1.0, 1.0));
  return mix(mix(a, b, w.x), mix(c, d, w.x), w.y);
}

// `octaves` octaves of value noise, 0..1.
fn fbmOctaves(start: vec2f, octaves: i32) -> f32 {
  var p = start;
  var sum = 0.0;
  var amplitude = 0.5;
  var total = 0.0;
  for (var octave = 0; octave < octaves; octave++) {
    sum += amplitude * valueNoise(p);
    total += amplitude;
    p = OCTAVE * p;
    amplitude *= 0.5;
  }
  return sum / total;
}

// Four octaves: detailed enough for edges seen up close.
fn fbm(p: vec2f) -> f32 {
  return fbmOctaves(p, 4);
}

// An offset from the seed, so each move draws a new pattern.
fn seedOffset() -> vec2f {
  return vec2f(u.seed * 173.0, u.seed * 59.0);
}

// ---------- Easing ----------

fn easeInOutSine(t: f32) -> f32 {
  return 0.5 - 0.5 * cos(PI * t);
}

// 0 at both ends of the move and 1 in between: an effect fades in over `fadeIn` of the
// progress and out over `fadeOut`, so the first and last frames show no effect.
fn ends(fadeIn: f32, fadeOut: f32) -> f32 {
  return smoothstep(0.0, fadeIn, u.progress) * (1.0 - smoothstep(1.0 - fadeOut, 1.0, u.progress));
}
