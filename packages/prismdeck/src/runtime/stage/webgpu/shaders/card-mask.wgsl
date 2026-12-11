// The mask of a page move's effect cells on a live card's face: the card left hides the cells
// that have departed, the card flown to the cells that have not arrived yet; the effect layer
// draws them in between. A cell that no particle carries off a card or onto it fades on that
// card instead (effects/matter/cells.ts cellOpacity). The effect writes each cell's times and
// whether a particle carries it into its cell map, which spans the card target as the face's
// texture does (the card's rectangle and its bleed): the texel over a part of the target holds
// (depart, arrive, carried off the card left, carried onto the card flown to) of the cell
// there. The face reads the map at its own texture coordinate, so a cell hides and shows
// exactly the texels of the target it covers. The face is drawn among the effect layer, on the
// side of it the pass keeps (card-layer.wgsl). cards.ts joins quad.wgsl, card.wgsl and
// card-layer.wgsl before this file.

// Card.maskSide of the card left and of the card flown to (cards.ts MASK_SIDES).
const MASK_FROM: f32 = 1.0;
const MASK_TO: f32 = 2.0;
// cells.ts UNCARRIED_FADE_SPAN: the share of the move over which a cell that no particle
// carries fades out after its departure, or in up to its arrival.
const UNCARRIED_FADE_SPAN: f32 = 0.16;

@group(2) @binding(0) var cellMap: texture_2d<f32>;

// cells.ts cellOpacity: how much of the cell `cell` (depart, arrive, carried off the card left,
// carried onto the card flown to) the card on `side` shows at `progress`, 0..1.
fn cellOpacity(cell: vec4f, progress: f32, side: f32) -> f32 {
  if (side == MASK_FROM) {
    if (cell.z > 0.5) {
      return select(0.0, 1.0, progress <= cell.x && progress < cell.y);
    }
    return saturate(1.0 - (progress - cell.x) / UNCARRIED_FADE_SPAN);
  }
  if (side == MASK_TO) {
    if (cell.w > 0.5) {
      return select(0.0, 1.0, progress >= cell.y);
    }
    return saturate(1.0 - (cell.y - progress) / UNCARRIED_FADE_SPAN);
  }
  return 0.0;
}

// The cell over `uv`, a texture coordinate of the card target, as the cell map holds it.
fn cellAt(uv: vec2f) -> vec4f {
  let size = vec2i(textureDimensions(cellMap));
  let texel = clamp(vec2i(floor(uv * vec2f(size))), vec2i(0), size - vec2i(1));
  return textureLoad(cellMap, texel, 0);
}

// A fragment the pass does not keep is discarded: it neither reads the face nor blends. One the
// mask hides draws the card's edge glow alone (card.wgsl glowColor), which belongs to the card,
// not to its cells; the glow is worked out first, as it reads derivatives. A fading cell shows
// its face at its opacity over the glow.
@fragment
fn maskedFace(varyings: QuadVertex) -> @location(0) vec4f {
  let reading = faceReading(varyings.local);
  let glow = glowColor(varyings.local);
  let shown = cellOpacity(cellAt(reading.uv), card.progress, card.maskSide);
  if (!keptBesideLayer(varyings.local)) {
    discard;
  }
  if (shown <= 0.0) {
    return glow;
  }
  return overGlow(keptFaceColor(reading) * shown, glow);
}
