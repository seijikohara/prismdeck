// One level of a mip chain drawn from the level above it, as WebGPU has no generateMipmap.
// Each texel of the level samples the level above at its own center, linearly, which averages
// the 2 × 2 texels under it where the level above is twice as large. Joined after
// fullscreen.wgsl; the pass covers the whole level.

@group(0) @binding(0) var linearClamp: sampler;
@group(0) @binding(1) var upper: texture_2d<f32>; // the level above, alone in its view

@fragment
fn downsample(@builtin(position) position: vec4f) -> @location(0) vec4f {
  // The size of the level drawn: half the level above, rounded down, at least 1.
  let lower = max(floor(vec2f(textureDimensions(upper)) * 0.5), vec2f(1.0));
  return textureSampleLevel(upper, linearClamp, position.xy / lower, 0.0);
}
