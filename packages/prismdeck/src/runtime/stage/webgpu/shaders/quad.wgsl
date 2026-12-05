// The stage quad of the passes that draw into a box of their target. Vertex i of a triangle
// strip is corner (i & 1, i >> 1) of `quad`, in local CSS px, mapped to the target's CSS px by
// `transform` as homogeneous coordinates, so a perspective tilt interpolates `local`
// perspective-correctly. A pass joins this file before its own shader.

struct QuadVertex {
  @builtin(position) position: vec4f,
  @location(0) local: vec2f, // position in local CSS px
}

fn quadVertex(vertex: u32, quad: vec4f, transform: mat4x4f, canvas: vec2f) -> QuadVertex {
  let corner = vec2f(f32(vertex & 1u), f32(vertex >> 1u));
  let local = quad.xy + corner * quad.zw;
  let p = transform * vec4f(local, 0.0, 1.0);
  var result: QuadVertex;
  // Target CSS px (y down) to clip space, keeping w for the perspective divide.
  result.position = vec4f(2.0 * p.x / canvas.x - p.w, p.w - 2.0 * p.y / canvas.y, 0.0, p.w);
  result.local = local;
  return result;
}
