// A triangle that covers clip space without vertex buffers: vertices 0, 1 and 2 land on
// (-1, -1), (3, -1) and (-1, 3). Draw three vertices as a triangle list.

@vertex
fn fullscreen(@builtin(vertex_index) vertex: u32) -> @builtin(position) vec4f {
  let corner = vec2f(f32((vertex << 1u) & 2u), f32(vertex & 2u));
  return vec4f(corner * 2.0 - 1.0, 0.0, 1.0);
}
