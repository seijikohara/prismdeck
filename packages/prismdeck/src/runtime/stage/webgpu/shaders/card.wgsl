// A card of the spatial deck on the stage quad, whose quad is the card's unit square grown by
// the bleed: `local` runs over the unit square, so the card's rectangle is 0..1 on both axes.
// cards.ts joins quad.wgsl before this file. Two fragment entry points share the Card block:
//
// - face: the card target, premultiplied, read through its mip chain (trilinear and
//   anisotropic) at `opacity`. Card targets hold their top in row 0, like the composite's
//   sources, so the quad's top reads the target's top.
// - back: the card seen from behind, a dark glass plate with a faint rim, never the page
//   mirrored. The plate covers the card's rectangle; past it, across the bleed, the rim's
//   light fades out to 0 at the quad's border with zero slope at both ends, as a face's page
//   does (card-bleed.wgsl), so a back and a face end alike. `local` is interpolated
//   perspective-correctly, so the rim keeps its width in CSS px.
//
// Both draw over the card's edge glow (glowColor): the slide gradient from the card's left edge
// to its right, outside the card's rectangle only, strongest at its edge and fading out across
// the bleed to 0 at the quad's border with zero slope at both ends, at `glow`, the move's
// energy. A card at rest has `glow` 0 and draws exactly as without it.
//
// A live card of a move that draws an effect layer reads its face through the effect's cells
// (card-mask.wgsl, joined after this file) with `maskSide` and `progress`; every card of such
// a move is drawn on one side of the effect layer at a time (card-layer.wgsl, joined after
// this file) with `layerSide` and `layerDepth`.

struct Card {
  transform: mat4x4f, // the card's unit square -> target CSS px (homogeneous)
  quad: vec4f,        // the drawn quad in the unit square: x, y, width, height
  canvas: vec2f,      // the target's size in CSS px
  cardSize: vec2f,    // the card's size in CSS px
  bleed: vec2f,       // the bleed past each side of the card, in CSS px per axis
  rimWidth: f32,      // the rim's width in CSS px
  opacity: f32,       // 0..1: the face's opacity, or the plate's strength
  plate: vec4f,       // the plate's color, premultiplied
  rim: vec4f,         // the rim's color, premultiplied
  maskSide: f32,      // a masked face's side (card-mask.wgsl MASK_FROM, MASK_TO); 0 otherwise
  progress: f32,      // 0..1: the move's progress, for a masked face
  layerSide: f32,     // the side of the effect layer drawn (card-layer.wgsl); 0 otherwise
  layerDepth: vec4f,  // the effect layer's depth terms: near w, scale, tolerance
  glowA: vec3f,       // the edge glow's color at the card's left edge, sRGB-encoded
  glow: f32,          // 0..1: the edge glow's strength, the move's energy; 0 at rest
  glowB: vec3f,       // the edge glow's color at the card's right edge, sRGB-encoded
}

@group(0) @binding(0) var<uniform> card: Card;
@group(0) @binding(1) var cardSampler: sampler;
@group(1) @binding(0) var cardTexture: texture_2d<f32>;

// Keeps the antialiasing band open where the plate is seen edge-on, and the fade defined
// where there is no bleed.
const MIN_PIXEL_SPAN: f32 = 1e-4;
// The edge glow's opacity at the card's edge at full strength.
const GLOW_ALPHA: f32 = 0.85;

@vertex
fn vs(@builtin(vertex_index) vertex: u32) -> QuadVertex {
  return quadVertex(vertex, card.quad, card.transform, card.canvas);
}

// The texture coordinate of the face's card target at `local`, a point of the unit square.
fn faceUv(local: vec2f) -> vec2f {
  return (local - card.quad.xy) / card.quad.zw;
}

// The face's color at `local`, a point of the unit square.
fn faceColor(local: vec2f) -> vec4f {
  return textureSample(cardTexture, cardSampler, faceUv(local)) * card.opacity;
}

// Per axis, how far `local`, a point of the unit square, lies inside the card's rectangle from
// its nearer edge, in CSS px; negative past it.
fn insideCard(local: vec2f) -> vec2f {
  let px = local * card.cardSize;
  return min(px, card.cardSize - px);
}

// Per axis, the share of the light at the card's edge left at `inside` (insideCard): 1 inside
// the rectangle, down to 0 at the quad's border across the bleed, with zero slope at both ends.
fn bleedKeep(inside: vec2f) -> vec2f {
  return 1.0 - smoothstep(
    vec2f(0.0),
    max(card.bleed, vec2f(MIN_PIXEL_SPAN)),
    max(-inside, vec2f(0.0)),
  );
}

// The edge glow at `local`, a point of the unit square, premultiplied (see the file comment).
// It reads derivatives: call it in uniform control flow.
fn glowColor(local: vec2f) -> vec4f {
  let inside = insideCard(local);
  let edge = min(inside.x, inside.y);
  // CSS px that one screen pixel spans here, so the glow's inner edge is antialiased.
  let pixel = max(fwidth(edge), MIN_PIXEL_SPAN);
  let outside = 1.0 - smoothstep(-pixel, pixel, edge);
  let keep = bleedKeep(inside);
  let falloff = keep.x * keep.y;
  let alpha = GLOW_ALPHA * card.glow * outside * falloff * falloff;
  let color = mix(card.glowA, card.glowB, clamp(local.x, 0.0, 1.0));
  return vec4f(color * alpha, alpha);
}

// `color` over `glow`, both premultiplied.
fn overGlow(color: vec4f, glow: vec4f) -> vec4f {
  return color + glow * (1.0 - color.a);
}

@fragment
fn face(varyings: QuadVertex) -> @location(0) vec4f {
  return overGlow(faceColor(varyings.local), glowColor(varyings.local));
}

// The back's color at `local`, a point of the unit square. Not an entry point, so a back drawn
// among an effect layer (card-layer.wgsl) is the same back.
fn backColor(local: vec2f) -> vec4f {
  let inside = insideCard(local);
  let edge = min(inside.x, inside.y);
  // CSS px that one screen pixel spans here, so the rim's inner edge is antialiased.
  let pixel = max(fwidth(edge), MIN_PIXEL_SPAN);
  let rim = 1.0 - smoothstep(card.rimWidth - pixel, card.rimWidth + pixel, edge);
  let keep = bleedKeep(inside);
  let plate = mix(card.plate, card.rim, rim) * (keep.x * keep.y * card.opacity);
  return overGlow(plate, glowColor(local));
}

@fragment
fn back(varyings: QuadVertex) -> @location(0) vec4f {
  return backColor(varyings.local);
}
