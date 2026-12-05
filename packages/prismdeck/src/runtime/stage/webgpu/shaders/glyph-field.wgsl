// The distance field of the monolith glyph, built once per upload: two Gaussian blurs of the
// glyph's alpha, near (R) and wide (G), in two separable passes. Pass 0 blurs the glyph's
// snapshot horizontally; pass 1 blurs the result of pass 0 vertically. The field covers the
// glyph's box grown by a margin, so that the glow can leave the box. Row 0 of the field is the
// top of the box, as in the element snapshots. webgpu/hero.ts joins fullscreen.wgsl before
// this file.

struct Field {
  fieldBox: vec4f,  // the field in glyph-local CSS px: x, y, width, height
  fieldSize: vec2f, // the field in texels
  glyphSize: vec2f, // the glyph's box in CSS px
  uvMax: vec2f,     // texture coordinates of the far corner of the glyph's snapshot
  lod: f32,         // the snapshot's mip level whose texels match the field's
  sigmaNear: f32,   // in field texels
  sigmaWide: f32,   // in field texels
  blurPass: u32,    // 0 = horizontal over the glyph, 1 = vertical over pass 0
}

@group(0) @binding(0) var<uniform> field: Field;
@group(0) @binding(1) var trilinearClamp: sampler;
// Pass 0: the glyph's snapshot, with its mip chain when it has one; pass 1: the result of pass 0.
@group(1) @binding(0) var source: texture_2d<f32>;

// Taps on each side, at most; sigmaWide stays below a third of it.
const MAX_RADIUS: i32 = 96;

fn glyphAlpha(local: vec2f) -> f32 {
  let uv = local / field.glyphSize;
  if (any(uv < vec2f(0.0)) || any(uv > vec2f(1.0))) {
    return 0.0;
  }
  return textureSampleLevel(source, trilinearClamp, uv * field.uvMax, field.lod).a;
}

fn fieldAt(texel: vec2i) -> vec2f {
  if (any(texel < vec2i(0)) || any(texel >= vec2i(field.fieldSize))) {
    return vec2f(0.0);
  }
  return textureLoad(source, texel, 0).rg;
}

@fragment
fn blur(@builtin(position) position: vec4f) -> @location(0) vec4f {
  let radius = min(ceil(3.0 * field.sigmaWide), f32(MAX_RADIUS));
  // CSS px per field texel on each axis; position.xy is a texel center, y down from the top.
  let texelPx = field.fieldBox.zw / field.fieldSize;
  let local = field.fieldBox.xy + position.xy * texelPx;
  let texel = vec2i(position.xy);
  let sigmas = vec2f(field.sigmaNear, field.sigmaWide);
  var sum = vec2f(0.0);
  var weights = vec2f(0.0);
  for (var s = -MAX_RADIUS; s <= MAX_RADIUS; s++) {
    let x = f32(s);
    if (abs(x) > radius) {
      continue;
    }
    let w = exp(-0.5 * x * x / (sigmas * sigmas));
    var value: vec2f;
    if (field.blurPass == 0u) {
      value = vec2f(glyphAlpha(local + vec2f(x * texelPx.x, 0.0)));
    } else {
      value = fieldAt(texel + vec2i(0, s));
    }
    sum += w * value;
    weights += w;
  }
  return vec4f(sum / weights, 0.0, 1.0);
}
