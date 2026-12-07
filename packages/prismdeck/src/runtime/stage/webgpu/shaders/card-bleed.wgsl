// Fades a card target across its bleed. The target holds the card's stage rectangle with a
// bleed around it; this pass, blended 'multiply' (srcFactor 'zero', dstFactor 'src'), scales
// every channel of the premultiplied target by the fade. The fade is 1 inside the stage
// rectangle, so those texels keep their value exactly, and falls to 0 at the target's border
// with zero slope at both ends. cards.ts joins fullscreen.wgsl before this file; the pass
// covers the whole target. Rows count from the target's top, as @builtin(position) does.

struct Bleed {
  stage: vec4f, // the stage rectangle in target texels: left, top, right, bottom
  bleed: f32,   // the bleed's width in texels
}

@group(0) @binding(0) var<uniform> fade: Bleed;

@fragment
fn fadeBleed(@builtin(position) position: vec4f) -> @location(0) vec4f {
  let p = position.xy;
  let outside = max(max(fade.stage.xy - p, p - fade.stage.zw), vec2f(0.0));
  let keep = 1.0 - smoothstep(vec2f(0.0), vec2f(fade.bleed), outside);
  return vec4f(keep.x * keep.y);
}
