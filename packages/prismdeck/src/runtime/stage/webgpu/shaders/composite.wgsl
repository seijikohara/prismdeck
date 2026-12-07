// Draws a texture into a box of the pass's target: an element snapshot (premultiplied by
// drawElementImageToTexture with premultipliedAlpha) or a target of the backend. Joined after
// quad.wgsl, whose stage quad covers `box`. Element snapshots and targets both hold their top
// in row 0, and a render pass writes row 0 at the top of clip space, so no texture is read
// bottom-up.

struct Composite {
  transform: mat4x4f, // local CSS px -> target CSS px (homogeneous)
  box: vec4f,         // the quad and the texture's box in local CSS px: x, y, width, height
  canvas: vec2f,      // the target's size in CSS px
  uvMax: vec2f,       // texture coordinates of the box's far corner (size / ceil(size))
  opacity: f32,       // 0..1
}

@group(0) @binding(0) var<uniform> composite: Composite;
@group(0) @binding(1) var linearClamp: sampler;
@group(1) @binding(0) var sourceTexture: texture_2d<f32>;

@vertex
fn vs(@builtin(vertex_index) vertex: u32) -> QuadVertex {
  return quadVertex(vertex, composite.box, composite.transform, composite.canvas);
}

@fragment
fn fs(varyings: QuadVertex) -> @location(0) vec4f {
  let uv = (varyings.local - composite.box.xy) / composite.box.zw * composite.uvMax;
  // Level 0: at rest the stage draws a snapshot at full density, never from a lower level.
  return textureSampleLevel(sourceTexture, linearClamp, uv, 0.0) * composite.opacity;
}
