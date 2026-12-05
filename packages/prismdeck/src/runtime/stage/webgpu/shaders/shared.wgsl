// The constants and hashes the background shaders (bg-common.wgsl) and the screen-space
// transitions (effects/transitions/shaders/transition-head.wgsl) share. webgpu/background.ts
// and effects/transitions/transition.ts join this file ahead of their heads.

const TAU: f32 = 6.28318530718;
// The BT.709 weights of R, G and B. Their dot product with linear RGB is relative luminance;
// with sRGB-encoded RGB it is luma.
const LUMA: vec3f = vec3f(0.2126, 0.7152, 0.0722);
// Each octave of a fractal noise turns by about 37 degrees and doubles the frequency.
const OCTAVE: mat2x2f = mat2x2f(1.6, 1.2, -1.2, 1.6);

// ---------- Hashes ----------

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

// One number in 0..1 for a point.
fn hash12(p: vec2f) -> f32 {
  var p3 = fract(p.xyx * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

// Two numbers in 0..1 for a point.
fn hash22(p: vec2f) -> vec2f {
  var p3 = fract(p.xyx * vec3f(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.xx + p3.yz) * p3.zy);
}
