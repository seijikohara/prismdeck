// pixel-disintegrate: a wave spreads from u.origin. Where it arrives the page left coarsens
// into square pixels, which then break loose as glowing particles in the colors of the slide
// left, shrink and drift outward until they are gone. The page arriving appears behind them
// as a mosaic of the same pixels, flashes in its own colors and sharpens into the page.
//
// Particles fly outward, so a pixel can only be covered by particles from cells nearer the
// origin: it looks back along the line to the origin, MAX_TRAVEL cells deep and one cell to
// each side, instead of over every cell.

// Cell size in reference px.
const CELL_PX = 14.0;
// Timeline, in progress units. A cell breaks loose at CELL_START + its distance share of
// SWEEP + up to JITTER; it coarsens over PIXELATE before that and flies for FLIGHT after.
// Its pixel of the page arriving appears ARRIVE later, flashes over FLASH and sharpens over
// SHARPEN. The last cell is done before progress 1.
const CELL_START = 0.06;
const SWEEP = 0.56;
const JITTER = 0.07;
const PIXELATE = 0.1;
const FLIGHT = 0.26;
const ARRIVE = 0.03;
const FLASH = 0.1;
const SHARPEN = 0.16;
// Flight: farthest travel in cells, upward lift in cells, spread of the direction.
const MAX_TRAVEL = 4;
const TRAVEL_CELLS = 3.6;
const LIFT_CELLS = 0.9;
const SPREAD = 0.6;
// Cells the search may miss by rounding and to the side, in cells.
const SEARCH_SLACK = 1.5;
// Relative luminance weights of R, G and B.
const LUMA = vec3f(0.2126, 0.7152, 0.0722);
// Share of the particles that burn white-hot, and how white they burn.
const HOT_SHARE = 0.18;
const HOT_WHITE = 0.55;
// A particle travels at least TRAVEL_FLOOR of TRAVEL_CELLS, up to TRAVEL_RANGE more.
const TRAVEL_FLOOR = 0.5;
const TRAVEL_RANGE = 0.5;
// Half the side of a particle as it breaks loose, in cells, and how much smaller the
// smallest ones are.
const PARTICLE_HALF_SIZE = 0.46;
const PARTICLE_SIZE_SPREAD = 0.3;
// A particle's glow rises over ENERGY_RISE of its flight, then loses ENERGY_DECAY of it by
// the end; pixels of the text glow brighter than the dark ground (LIT_FLOOR at black,
// LIT_FLOOR + LIT_RANGE at white).
const ENERGY_RISE = 0.25;
const ENERGY_DECAY = 0.5;
const LIT_FLOOR = 0.6;
const LIT_RANGE = 0.8;
// The bright core of a particle, from the center out to these shares of its half size.
const CORE_INNER = 0.2;
const CORE_OUTER = 0.7;
// Glow of a cell coarsening into a pixel, and when its pixel of the page arriving starts to
// sharpen, as a share of FLASH.
const COARSE_GLOW_GAIN = 0.25;
const SHARPEN_DELAY = 0.3;
// The average of a cell is taken at four taps this share of a cell apart.
const TAP_SPREAD = 0.5;
const TAPS = 4;
// The effect fades in and out over this share of the progress at each end.
const FADE = 0.04;
// Offset of the hash that picks a cell's hue, against the hash of its start.
const HUE_HASH_OFFSET = 7.0;

const PARTICLE_GLOW_GAIN = 1.25;
const PARTICLE_CORE_GAIN = 0.6;
const FLASH_GAIN = 0.75;
const GAP_LEVEL = 0.05;

// When the cell at `cell` (grid coordinates) breaks loose.
fn cellStart(cell: vec2f, originCell: vec2f, reachCells: f32) -> f32 {
  let distanceShare = length(cell + 0.5 - originCell) / reachCells;
  return CELL_START + SWEEP * distanceShare + JITTER * hash12(cell + seedOffset());
}

// Average color of a cell of the view left or the view arriving: four taps inside it.
fn cellAverage(cell: vec2f, cellUv: vec2f, incoming: bool) -> vec3f {
  var sum = vec3f(0.0);
  for (var i = 0; i < TAPS; i++) {
    let tap = (cell + 0.5 + (vec2f(f32(i & 1), f32(i >> 1u)) - 0.5) * TAP_SPREAD) * cellUv;
    sum += select(getFromColor(tap).rgb, getToColor(tap).rgb, incoming);
  }
  return sum * 0.25;
}

fn transition(uv: vec2f) -> vec4f {
  let t = u.progress;
  let cellUv = vec2f(CELL_PX) / u.size;            // one cell in uv
  let grid = uv / cellUv;                           // position in cells
  let originCell = u.origin / cellUv;
  let reachCells = farthestCorner(u.origin * aspect()) / cellUv.y;
  let fade = ends(FADE, FADE);

  // Particles in flight over this pixel. The cells searched lie at most MAX_TRAVEL cells
  // nearer the origin and a cell to the side, so outside the times their particles can fly
  // the search is skipped.
  var inward = originCell - grid;
  let inwardLength = length(inward);
  inward = select(vec2f(0.0, 1.0), inward / inwardLength, inwardLength > 1e-3);
  let side = vec2f(-inward.y, inward.x);
  let share = inwardLength / reachCells;
  let firstStart = CELL_START + SWEEP * (share - (f32(MAX_TRAVEL) + SEARCH_SLACK) / reachCells);
  let lastStart = CELL_START + SWEEP * (share + SEARCH_SLACK / reachCells) + JITTER;
  let flying = t > firstStart && t < lastStart + FLIGHT;
  for (var k = 0; k <= MAX_TRAVEL && flying; k++) {
    for (var s = -1; s <= 1; s++) {
      let cell = floor(grid + inward * f32(k) + side * f32(s));
      let life = (t - cellStart(cell, originCell, reachCells)) / FLIGHT;
      if (life <= 0.0 || life >= 1.0) {
        continue;
      }
      let center = cell + 0.5;
      let h = hash22(cell + seedOffset());
      var radial = center - originCell;
      let radialLength = length(radial);
      radial = select(vec2f(0.0, -1.0), radial / radialLength, radialLength > 1e-3);
      let direction = normalize(radial + vec2f(-radial.y, radial.x) * (h.x - 0.5) * SPREAD);
      let travel = life * life * TRAVEL_CELLS * (TRAVEL_FLOOR + TRAVEL_RANGE * h.y);
      let spot = center + direction * travel + vec2f(0.0, -LIFT_CELLS * life * life);
      let halfSize = PARTICLE_HALF_SIZE * (1.0 - life * life) * (1.0 - PARTICLE_SIZE_SPREAD * h.y);
      let within = (grid - spot) / max(halfSize, 1e-4);
      if (max(abs(within.x), abs(within.y)) > 1.0) {
        continue;
      }
      // The pixel's color, lit up in the colors of the slide left as it burns out; pixels of
      // the text burn brighter than those of the dark ground.
      let pixel = getFromColor(center * cellUv).rgb;
      let energy = smoothstep(0.0, ENERGY_RISE, life) * (1.0 - ENERGY_DECAY * life);
      let hot = step(1.0 - HOT_SHARE, h.y);
      let glow = mix(fromAccent(h.x), WHITE, HOT_WHITE * hot);
      let lit = LIT_FLOOR + LIT_RANGE * dot(pixel, LUMA);
      var color = pixel * (1.0 - energy) + glow * energy * PARTICLE_GLOW_GAIN * lit;
      // A brighter core keeps the particle crisp against the dark gap.
      let core = 1.0 - smoothstep(CORE_INNER, CORE_OUTER, max(abs(within.x), abs(within.y)));
      color += glow * core * energy * PARTICLE_CORE_GAIN;
      return vec4f(color * fade + pixel * (1.0 - fade), 1.0);
    }
  }

  let cell = floor(grid);
  let cellBegins = cellStart(cell, originCell, reachCells);
  let hue = hash12(cell + seedOffset() + HUE_HASH_OFFSET);
  if (t < cellBegins) {
    // Intact, coarsening into pixels as the wave arrives.
    let coarse = smoothstep(cellBegins - PIXELATE, cellBegins, t);
    var color = getFromColor(uv).rgb;
    if (coarse > 0.0) {
      color = mix(color, cellAverage(cell, cellUv, false), coarse);
      color += fromAccent(hue) * coarse * coarse * COARSE_GLOW_GAIN * fade;
    }
    return vec4f(color, 1.0);
  }
  // The page arriving: a dark gap, a flash of its colors, the mosaic, then the page.
  let shown = t - cellBegins - ARRIVE;
  if (shown < 0.0) {
    return vec4f(getToColor(uv).rgb * GAP_LEVEL, 1.0);
  }
  let flash = 1.0 - smoothstep(0.0, FLASH, shown);
  let sharpen = smoothstep(SHARPEN_DELAY * FLASH, SHARPEN_DELAY * FLASH + SHARPEN, shown);
  var color = getToColor(uv).rgb;
  if (sharpen < 1.0) {
    color = mix(cellAverage(cell, cellUv, true), color, sharpen);
    color += toAccent(hue) * flash * flash * FLASH_GAIN * fade;
  }
  return vec4f(color, 1.0);
}
