// Keynote slab: the slab's own snapshot on a perspective-tilted quad (quad.wgsl applies the
// tilt), with a neon rim in the slide gradient and a bloom around it. The quad is larger than
// the slab by the bloom's reach; `local` is in slab-local CSS px. The output is premultiplied:
// the face covers what is behind it, and the rim and the bloom add light. webgpu/hero.ts joins
// quad.wgsl before this file.

struct Slab {
  transform: mat4x4f, // slab-local CSS px -> target CSS px (homogeneous)
  quad: vec4f,        // the quad in slab-local CSS px: x, y, width, height
  canvas: vec2f,      // the target's size in CSS px
  uvMax: vec2f,       // texture coordinates of the slab's far corner
  box: vec4f,         // the slab in slab-local CSS px: x, y, width, height
  colorA: vec3f,      // accent color a, sRGB 0..1
  radius: f32,        // corner radius, CSS px
  colorB: vec3f,      // accent color b, sRGB 0..1
  rimWidth: f32,      // half width of the rim's hot line, CSS px
  light: vec2f,       // the pointer's offset from the center of the stage, -1..1 per axis
  glow: f32,          // reach of the bloom, CSS px
  reach: f32,         // how far the quad extends past the slab; the bloom ends there
  time: f32,          // seconds
}

@group(0) @binding(0) var<uniform> slab: Slab;
@group(0) @binding(1) var linearClamp: sampler;
@group(1) @binding(0) var slabTexture: texture_2d<f32>;

const TAU: f32 = 6.28318530718;
// The slide gradient: linear-gradient(120deg, a, b), clockwise from "to top" as in CSS.
const GRADIENT_ANGLE: f32 = 2.09439510239;
// Bloom: a Gaussian shoulder at the edge and a long, faint exponential tail.
const BLOOM_NEAR_GAIN: f32 = 0.46;
const BLOOM_FAR_GAIN: f32 = 0.14;
const BLOOM_FAR_REACH: f32 = 2.4;
// Rim: the gradient line, and white light where the pointer's light and the sweep fall.
const RIM_GAIN: f32 = 1.1;
const RIM_HOT_GAIN: f32 = 0.7;
// The sweep: a highlight that runs once around the rim every SWEEP_PERIOD seconds.
const SWEEP_PERIOD: f32 = 7.0;
const SWEEP_SHARPNESS: f32 = 18.0;
// Sheen: a faint band of light across the face that slides with the pointer.
const SHEEN_GAIN: f32 = 0.045;
const SHEEN_WIDTH: f32 = 0.18;

// Signed distance to a rounded box centered at the origin; negative inside.
fn roundedBox(p: vec2f, halfSize: vec2f, radius: f32) -> f32 {
  let q = abs(p) - halfSize + radius;
  return length(max(q, vec2f(0.0))) + min(max(q.x, q.y), 0.0) - radius;
}

@vertex
fn vs(@builtin(vertex_index) vertex: u32) -> QuadVertex {
  return quadVertex(vertex, slab.quad, slab.transform, slab.canvas);
}

@fragment
fn fs(varyings: QuadVertex) -> @location(0) vec4f {
  let local = varyings.local;
  let size = slab.box.zw;
  let p = local - slab.box.xy - 0.5 * size;
  let d = roundedBox(p, 0.5 * size, slab.radius);

  // The slide gradient across the slab, laid out as CSS lays out linear-gradient(120deg).
  let direction = vec2f(sin(GRADIENT_ANGLE), -cos(GRADIENT_ANGLE));
  let span = abs(size.x * direction.x) + abs(size.y * direction.y);
  let tint = mix(slab.colorA, slab.colorB, clamp(dot(p, direction) / span + 0.5, 0.0, 1.0));

  let uv = (local - slab.box.xy) / size;
  var face = vec4f(0.0);
  if (all(uv >= vec2f(0.0)) && all(uv <= vec2f(1.0))) {
    // Level 0: the slab is drawn at about the size of its snapshot.
    face = textureSampleLevel(slabTexture, linearClamp, uv * slab.uvMax, 0.0);
  }

  // Where on the rim: e spans -1..1 across the slab; lit is 1 on the side of the pointer.
  let e = p / (0.5 * size);
  let lit = clamp(0.5 + 0.5 * dot(e / max(length(e), 1e-3), slab.light), 0.0, 1.0);
  let angle = atan2(e.y, e.x);
  // Rounding can leave 0.5 + 0.5 * cos() a hair below 0, and pow() is undefined for a
  // negative base, so max() keeps the base at or above 0.
  let wave = max(0.5 + 0.5 * cos(angle - TAU * slab.time / SWEEP_PERIOD), 0.0);
  let sweep = pow(wave, SWEEP_SHARPNESS);

  let rimOffset = d / slab.rimWidth;
  let rim = exp(-rimOffset * rimOffset);
  let outside = max(d, 0.0);
  let nearOffset = outside / slab.glow;
  var bloom = BLOOM_NEAR_GAIN * exp(-nearOffset * nearOffset)
    + BLOOM_FAR_GAIN * exp(-outside / (BLOOM_FAR_REACH * slab.glow));
  // The bloom fades in across the edge, so it never shows through the face, and out before
  // the quad ends, so the quad's edge never shows.
  bloom *= smoothstep(-slab.rimWidth, slab.rimWidth, d)
    * (1.0 - smoothstep(0.5 * slab.reach, slab.reach, d));

  let sheenOffset = (dot(e, normalize(vec2f(1.0, 0.55))) + 0.7 * slab.light.x - 0.2) / SHEEN_WIDTH;
  let sheen = SHEEN_GAIN * exp(-sheenOffset * sheenOffset) * face.a;

  let light = tint * (rim * RIM_GAIN * (0.55 + 0.9 * lit) + bloom * (0.75 + 0.5 * lit))
    + vec3f(rim * RIM_HOT_GAIN * max(sweep, 0.35 * lit * lit) + sheen);
  return vec4f(face.rgb + light, face.a);
}
