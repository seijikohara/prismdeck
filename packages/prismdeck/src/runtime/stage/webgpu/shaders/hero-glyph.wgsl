// Monolith glyph as a neon tube. The glyph's own snapshot is a filled character; its distance
// field (glyph-field.wgsl) gives the outline: the near blur crosses 0.5 on the alpha edge, so a
// thin band around 0.5 is the tube, a thinner one its white-hot core, and the falloff of both
// blurs is the glow. The tube takes the slide gradient diagonally across the glyph. The output
// adds light (premultiplied, alpha 0). `level` flickers when the slide enters. `local` is in
// glyph-local CSS px. webgpu/hero.ts joins quad.wgsl before this file, and the quad is the
// field's box.

struct Glyph {
  transform: mat4x4f, // glyph-local CSS px -> target CSS px (homogeneous)
  canvas: vec2f,      // the target's size in CSS px
  glyphSize: vec2f,   // the glyph's box in CSS px
  fieldBox: vec4f,    // the field in glyph-local CSS px; the quad drawn
  colorA: vec3f,      // accent color a, sRGB 0..1
  sigmaNear: f32,     // the near blur, CSS px
  colorB: vec3f,      // accent color b, sRGB 0..1
  tubeRadius: f32,    // half width of the tube, CSS px
  coreRadius: f32,    // half width of the core, CSS px
  level: f32,         // brightness 0..1
}

@group(0) @binding(0) var<uniform> glyph: Glyph;
@group(0) @binding(1) var linearClamp: sampler;
// R: the near blur, G: the wide blur of the glyph's alpha.
@group(1) @binding(0) var fieldTexture: texture_2d<f32>;

// For a straight edge the near blur is Phi(d / sigma); near the edge that is about
// 0.5 + d / (sigma * sqrt(2 pi)), so d = sigma * sqrt(2 pi) * (blur - 0.5).
const SQRT_TAU: f32 = 2.50662827463;
const TUBE_GAIN: f32 = 1.0;
const NEAR_GLOW_GAIN: f32 = 0.5;
const WIDE_GLOW_GAIN: f32 = 0.42;
const CORE_GAIN: f32 = 0.72;

@vertex
fn vs(@builtin(vertex_index) vertex: u32) -> QuadVertex {
  return quadVertex(vertex, glyph.fieldBox, glyph.transform, glyph.canvas);
}

@fragment
fn fs(varyings: QuadVertex) -> @location(0) vec4f {
  let local = varyings.local;
  // The field has no mips.
  let field = textureSampleLevel(
    fieldTexture,
    linearClamp,
    (local - glyph.fieldBox.xy) / glyph.fieldBox.zw,
    0.0,
  ).rg;
  let d = glyph.sigmaNear * SQRT_TAU * (field.r - 0.5);
  let tubeOffset = d / glyph.tubeRadius;
  let coreOffset = d / glyph.coreRadius;
  let tube = exp(-tubeOffset * tubeOffset);
  let core = exp(-coreOffset * coreOffset);
  // 4x(1 - x) peaks at 1 on the edge and falls to 0 deep inside and far outside.
  let nearGlow = 4.0 * field.r * (1.0 - field.r);
  let wideGlow = 4.0 * field.g * (1.0 - field.g);

  let uv = clamp(local / glyph.glyphSize, vec2f(0.0), vec2f(1.0));
  let tint = mix(glyph.colorA, glyph.colorB, 0.5 * (uv.x + uv.y));
  let light = tint * (TUBE_GAIN * tube + NEAR_GLOW_GAIN * nearGlow + WIDE_GLOW_GAIN * wideGlow)
    + vec3f(CORE_GAIN * core);
  return vec4f(light * glyph.level, 0.0);
}
