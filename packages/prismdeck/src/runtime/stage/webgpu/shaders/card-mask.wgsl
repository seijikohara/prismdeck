// The mask of a page move's effect cells on a live card's face: the card left hides the cells
// that have departed, the card flown to the cells that have not arrived yet; the effect layer
// draws them in between. The effect writes each cell's times into its cell map, which spans
// the card target as the face's texture does (the card's rectangle and its bleed): the texel
// over a part of the target holds (depart, arrive) of the cell there. The face reads the map
// at its own texture coordinate, so a cell hides and shows exactly the texels of the target it
// covers. The face is drawn among the effect layer, on the side of it the pass keeps
// (card-layer.wgsl). cards.ts joins quad.wgsl, card.wgsl and card-layer.wgsl before this file.

// Card.maskSide of the card left and of the card flown to (cards.ts MASK_SIDES).
const MASK_FROM: f32 = 1.0;
const MASK_TO: f32 = 2.0;

@group(2) @binding(0) var cellMap: texture_2d<f32>;

// The card left shows a cell up to its departure, and never once it has arrived.
fn fromCardShows(times: vec2f, progress: f32) -> bool {
  return progress <= times.x && progress < times.y;
}

// The card flown to shows a cell from its arrival on.
fn toCardShows(times: vec2f, progress: f32) -> bool {
  return progress >= times.y;
}

// The times (depart, arrive) of the cell over `uv`, a texture coordinate of the card target.
fn cellTimesAt(uv: vec2f) -> vec2f {
  let size = vec2i(textureDimensions(cellMap));
  let texel = clamp(vec2i(floor(uv * vec2f(size))), vec2i(0), size - vec2i(1));
  return textureLoad(cellMap, texel, 0).xy;
}

// A fragment the pass does not keep is discarded: it neither reads the face nor blends. One the
// mask hides draws the card's edge glow alone (card.wgsl glowColor), which belongs to the card,
// not to its cells; the glow is worked out first, as it reads derivatives.
@fragment
fn maskedFace(varyings: QuadVertex) -> @location(0) vec4f {
  let reading = faceReading(varyings.local);
  let glow = glowColor(varyings.local);
  let times = cellTimesAt(reading.uv);
  let fromShows = fromCardShows(times, card.progress);
  let toShows = toCardShows(times, card.progress);
  let shows = (card.maskSide == MASK_FROM && fromShows) || (card.maskSide == MASK_TO && toShows);
  if (!keptBesideLayer(varyings.local)) {
    discard;
  }
  if (!shows) {
    return glow;
  }
  return overGlow(keptFaceColor(reading), glow);
}
