// The cards of a move that draws an effect layer, drawn among that layer pixel by pixel: the
// backend draws every card twice around the layer's composite, the pass before it keeping only
// the fragments that lie behind the layer's matter and the pass after it only the others, so
// each fragment is drawn once, matter nearer the eye than a card's surface shows over it, and
// matter farther away shows under it. The layer's depth holds, per texel, the depth of the
// nearest matter there, or the far plane where it holds none. A card's fragment gets its depth
// in the same terms from its perspective w (Card.layerDepth: near w, scale, tolerance) and is
// compared with the layer's texel that the composite reads there. The pass that does not keep
// a fragment discards it before it reads the face, so each fragment reads its face and blends
// once. cards.ts joins quad.wgsl and card.wgsl before this file, and card-mask.wgsl after it
// for a live card's masked face.

// Card.layerSide of the pass before the composite and of the pass after it (cards.ts
// LAYER_SIDES).
const LAYER_BEHIND: f32 = 1.0;
const LAYER_FRONT: f32 = 2.0;

@group(0) @binding(2) var layerDepth: texture_depth_2d;

// The layer's depth of a point at perspective w.
fn layerDepthOf(w: f32) -> f32 {
  return (1.0 - card.layerDepth.x / w) * card.layerDepth.y;
}

// Whether a card's fragment of depth `cardDepth` lies behind the matter where the layer's
// depth is `layer`.
fn behindLayer(cardDepth: f32, layer: f32) -> bool {
  return cardDepth > layer + card.layerDepth.z;
}

// Whether the pass (Card.layerSide) keeps the card's fragment at `local`, a point of its unit
// square: one behind the layer's matter before the composite, any other after it.
fn keptBesideLayer(local: vec2f) -> bool {
  // The point on the target, homogeneous: its CSS px times w, and its perspective w.
  let p = card.transform * vec4f(local, 0.0, 1.0);
  // The layer spans the target: the texel the composite reads at this fragment.
  let share = p.xy / (p.w * card.canvas);
  let size = vec2i(textureDimensions(layerDepth));
  let texel = clamp(vec2i(floor(share * vec2f(size))), vec2i(0), size - vec2i(1));
  let behind = behindLayer(layerDepthOf(p.w), textureLoad(layerDepth, texel, 0));
  return behind == (card.layerSide == LAYER_BEHIND);
}

// Where a face is read at a point of its unit square: its texture coordinate there and the
// coordinate's derivatives across the pixel.
struct FaceReading {
  uv: vec2f,
  dx: vec2f,
  dy: vec2f,
}

// The face's reading at `local`, taken before the layer (or the mask) decides: a derivative
// needs uniform control flow.
fn faceReading(local: vec2f) -> FaceReading {
  let uv = faceUv(local);
  return FaceReading(uv, dpdx(uv), dpdy(uv));
}

// card.wgsl faceColor through `reading`, its derivatives given, so only the fragments a pass
// keeps read the face.
fn keptFaceColor(reading: FaceReading) -> vec4f {
  return textureSampleGrad(cardTexture, cardSampler, reading.uv, reading.dx, reading.dy) *
    card.opacity;
}

// A fragment the pass does not keep is discarded: it neither reads the face nor blends. The
// edge glow (card.wgsl glowColor) is worked out first: it reads derivatives.
@fragment
fn splitFace(varyings: QuadVertex) -> @location(0) vec4f {
  let reading = faceReading(varyings.local);
  let glow = glowColor(varyings.local);
  if (!keptBesideLayer(varyings.local)) {
    discard;
  }
  return overGlow(keptFaceColor(reading), glow);
}

@fragment
fn splitBack(varyings: QuadVertex) -> @location(0) vec4f {
  // Worked out before the layer decides: its antialiasing and its glow read derivatives.
  let color = backColor(varyings.local);
  if (!keptBesideLayer(varyings.local)) {
    discard;
  }
  return color;
}
