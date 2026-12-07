// The glow of the particles: the quad a particle's light is drawn on, without vertex
// buffers, and the shape of its light over the quad, a hot core and a wide halo.
// particles-draw.wgsl joins it before its entry points. No binding: it reads its arguments.

// The light's hot core and its wide halo: falloffs over its extent, and the halo's share.
const CORE_FALLOFF: f32 = 10.0;
const HALO_FALLOFF: f32 = 3.2;
const HALO_SHARE: f32 = 0.2;

// Corner `vertex` (0..3) of a quad drawn as a triangle strip: (-1, -1), (1, -1), (-1, 1),
// (1, 1).
fn quadCorner(vertex: u32) -> vec2f {
  return vec2f(f32(vertex & 1u), f32(vertex >> 1u)) * 2.0 - 1.0;
}

// The light's shape at `local`, a point of the quad, whose light reaches `extent` from its
// center in the same units: 1 + HALO_SHARE at the center, falling off toward the extent.
fn glowShape(local: vec2f, extent: f32) -> f32 {
  let r2 = dot(local, local) / (extent * extent);
  return exp(-r2 * CORE_FALLOFF) + HALO_SHARE * exp(-r2 * HALO_FALLOFF);
}
