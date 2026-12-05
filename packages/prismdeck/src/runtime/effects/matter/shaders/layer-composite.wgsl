// Composites the effect layer of the particles effect (effects/matter/layer.ts) over the stage
// canvas, blended 'over'. The layer's color is premultiplied and can run past 1 (rgba16float),
// where light adds up: each channel above `knee` is compressed toward `cap` (a soft knee), as
// far as `tone` says (schedule.ts toneWeight, 0 at both ends of the move), and alpha is held at
// 1 at most, so 'over' never scales what lies behind by a negative factor. The layer can be
// smaller than the canvas: it is read linearly at the fragment's place. layer.ts joins
// stage/webgpu/shaders/fullscreen.wgsl before it.

struct LayerComposite {
  size: vec2f, // the canvas in texels
  tone: f32,   // 0..1: how far the compression applies
  knee: f32,   // the channel value from which the color is compressed
  cap: f32,    // the value the compressed color approaches, above `knee`
}

@group(0) @binding(0) var<uniform> composite: LayerComposite;
@group(0) @binding(1) var layerSampler: sampler;
@group(1) @binding(0) var layerTexture: texture_2d<f32>;

// `color` with each channel above the knee compressed toward the cap: unchanged below it,
// continuous with slope 1 at it, never reaching the cap.
fn capped(color: vec3f) -> vec3f {
  let room = composite.cap - composite.knee;
  let over = max(color - vec3f(composite.knee), vec3f(0.0));
  return min(color, vec3f(composite.knee)) + room * (vec3f(1.0) - exp(-over / room));
}

@fragment
fn compositeLayer(@builtin(position) position: vec4f) -> @location(0) vec4f {
  let color = textureSampleLevel(layerTexture, layerSampler, position.xy / composite.size, 0.0);
  let rgb = mix(color.rgb, capped(color.rgb), composite.tone);
  return vec4f(rgb, min(color.a, 1.0));
}
