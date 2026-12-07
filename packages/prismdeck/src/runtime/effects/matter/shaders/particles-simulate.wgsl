// Moves the particles through a curl-noise flow field (effects/matter/particles.ts simulate;
// shared.wgsl, matter-block.wgsl and matter-common.wgsl come first). Lengths are in units of
// the flow, Matter.stage.z CSS px. The steps are fixed (Matter.timing.y progress units each),
// so a frozen progress replays the same state at any frame rate. A particle rests on its source
// cell until it departs, gets a push off the card left (Matter.lift: toward the viewer of that
// card, and along it) that dies away, drifts along the field and the wind, and is pulled toward
// its destination cell on the card flown to before particles-draw.wgsl blends it onto that cell
// exactly.

@group(0) @binding(1) var<storage, read_write> particles: array<Particle>;
@group(0) @binding(2) var<storage, read> links: array<vec2u>;
@group(0) @binding(3) var<storage, read> counts: Counts;

// The field's scale (cycles per unit of the flow) and how fast it evolves per progress unit.
const FLOW_FREQUENCY: f32 = 1.15;
const FLOW_EVOLUTION: f32 = 1.4;
// The field's speed, in units of the flow per progress unit.
const FLOW_SPEED: f32 = 1.35;
// Progress units over which the push of the lift dies away.
const LIFT_DECAY: f32 = 0.08;
// Progress units over which the flow takes hold after the lift.
const FLOW_RISE: f32 = 0.1;
// How long before the landing blend the pull home starts, and its rate per progress unit.
const HOME_LEAD: f32 = 0.15;
const HOME_RATE: f32 = 16.0;
// Rate at which the velocity follows the forces, per progress unit (inertia).
const RESPONSE: f32 = 22.0;
// The scale of the noise's gradient, which the flow's speed was tuned with.
const NOISE_GRADIENT_SCALE: f32 = 42.0;
// Offsets that read three unrelated potentials out of the one noise.
const POTENTIAL_B: vec3f = vec3f(31.416, -47.853, 12.793);
const POTENTIAL_C: vec3f = vec3f(-233.7, 113.2, -91.1);

// ---------- 3D simplex noise with its gradient ----------

// A port to WGSL of snoise(vec3, out vec3 gradient) of webgl-noise (src/noise3Dgrad.glsl),
// by Ian McEwan (Ashima Arts) and Stefan Gustavson, https://github.com/stegu/webgl-noise
// (MIT License). The gradient is scaled by NOISE_GRADIENT_SCALE rather than webgl-noise's
// factor, and the noise's value is left out:
//
// Copyright (C) 2011 by Ashima Arts (Simplex noise)
// Copyright (C) 2011-2016 by Stefan Gustavson (Classic noise and others)
//
// Permission is hereby granted, free of charge, to any person obtaining a copy
// of this software and associated documentation files (the "Software"), to deal
// in the Software without restriction, including without limitation the rights
// to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
// copies of the Software, and to permit persons to whom the Software is
// furnished to do so, subject to the following conditions:
//
// The above copyright notice and this permission notice shall be included in
// all copies or substantial portions of the Software.
//
// THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
// IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
// FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
// AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
// LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
// OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
// THE SOFTWARE.

fn mod289v3(x: vec3f) -> vec3f {
  return x - floor(x * (1.0 / 289.0)) * 289.0;
}

fn mod289v4(x: vec4f) -> vec4f {
  return x - floor(x * (1.0 / 289.0)) * 289.0;
}

fn permute(x: vec4f) -> vec4f {
  return mod289v4(((x * 34.0) + 10.0) * x);
}

// The gradient of the noise at `v`.
fn simplexGradient(v: vec3f) -> vec3f {
  let C = vec2f(1.0 / 6.0, 1.0 / 3.0);
  var i = floor(v + dot(v, C.yyy));
  let x0 = v - i + dot(i, C.xxx);
  let g = step(x0.yzx, x0.xyz);
  let l = 1.0 - g;
  let i1 = min(g.xyz, l.zxy);
  let i2 = max(g.xyz, l.zxy);
  let x1 = x0 - i1 + C.xxx;
  let x2 = x0 - i2 + C.yyy;
  let x3 = x0 - 0.5;
  i = mod289v3(i);
  let p = permute(
    permute(permute(i.z + vec4f(0.0, i1.z, i2.z, 1.0)) + i.y + vec4f(0.0, i1.y, i2.y, 1.0)) +
      i.x + vec4f(0.0, i1.x, i2.x, 1.0),
  );
  let ns = vec3f(2.0 / 7.0, -13.0 / 14.0, 1.0 / 7.0);
  let j = p - 49.0 * floor(p * ns.z * ns.z);
  let x_ = floor(j * ns.z);
  let y_ = floor(j - 7.0 * x_);
  let x = x_ * ns.x + ns.yyyy;
  let y = y_ * ns.x + ns.yyyy;
  let h = 1.0 - abs(x) - abs(y);
  let b0 = vec4f(x.xy, y.xy);
  let b1 = vec4f(x.zw, y.zw);
  let s0 = floor(b0) * 2.0 + 1.0;
  let s1 = floor(b1) * 2.0 + 1.0;
  let sh = -step(h, vec4f(0.0));
  let a0 = b0.xzyw + s0.xzyw * sh.xxyy;
  let a1 = b1.xzyw + s1.xzyw * sh.zzww;
  var p0 = vec3f(a0.xy, h.x);
  var p1 = vec3f(a0.zw, h.y);
  var p2 = vec3f(a1.xy, h.z);
  var p3 = vec3f(a1.zw, h.w);
  let norm = inverseSqrt(vec4f(dot(p0, p0), dot(p1, p1), dot(p2, p2), dot(p3, p3)));
  p0 *= norm.x;
  p1 *= norm.y;
  p2 *= norm.z;
  p3 *= norm.w;
  let m = max(0.6 - vec4f(dot(x0, x0), dot(x1, x1), dot(x2, x2), dot(x3, x3)), vec4f(0.0));
  let m2 = m * m;
  let m4 = m2 * m2;
  let pdotx = vec4f(dot(p0, x0), dot(p1, x1), dot(p2, x2), dot(p3, x3));
  let temp = m2 * m * pdotx;
  var gradient = -8.0 * (temp.x * x0 + temp.y * x1 + temp.z * x2 + temp.w * x3);
  gradient += m4.x * p0 + m4.y * p1 + m4.z * p2 + m4.w * p3;
  return NOISE_GRADIENT_SCALE * gradient;
}

// ---------- The flow ----------

// A divergence-free flow: the curl of three noise potentials.
fn curl(p: vec3f) -> vec3f {
  let a = simplexGradient(p);
  let b = simplexGradient(p + POTENTIAL_B);
  let c = simplexGradient(p + POTENTIAL_C);
  return vec3f(c.y - b.z, a.z - c.x, b.x - a.y);
}

@compute @workgroup_size(256)
fn advance(@builtin(global_invocation_id) id: vec3u) {
  let k = id.x;
  if (k >= counts.particles) {
    return;
  }
  var particle = particles[k];
  let home = cellWorld(matter.toCard, links[k].y & CELL_MASK);
  let unit = matter.stage.z;
  let dt = matter.timing.y;
  let follow = 1.0 - exp(-dt * RESPONSE);
  let first = matter.steps.x;
  let count = matter.steps.y;
  for (var s = 0u; s < count; s++) {
    let tau = f32(first + s + 1u) * dt;
    if (tau <= particle.depart) {
      continue;
    }
    let age = tau - particle.depart;
    let landing = particle.arrive - LAND_BLEND;
    let settle = smoothstep(landing - HOME_LEAD, landing, tau);
    let free = smoothstep(0.0, FLOW_RISE, age) * (1.0 - settle);
    var force = matter.lift.xyz * exp(-age / LIFT_DECAY);
    let field = particle.position / unit * FLOW_FREQUENCY + vec3f(0.0, 0.0, tau * FLOW_EVOLUTION);
    force += curl(field) * (FLOW_SPEED * unit * free);
    force += matter.wind.xyz * free;
    force += (home - particle.position) * (HOME_RATE * settle);
    particle.velocity = mix(particle.velocity, force, follow);
    particle.position += particle.velocity * dt;
  }
  particles[k] = particle;
}
