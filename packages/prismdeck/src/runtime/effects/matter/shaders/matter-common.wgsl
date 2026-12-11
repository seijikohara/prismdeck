// The shared head of the particles effect's shaders (effects/matter/particles.ts), after
// shared.wgsl and the Matter block (matter-block.wgsl, which names the spaces): the particle
// record, the counts, and the cells' times (particle-cells.ts cellTimes, mirrored here with
// the same constants) with the noise they read. The noise hashes its lattice corners and the
// cells with the integer hashes of shared.wgsl, so particle-cells.ts computes the same values.
// Each wave of each move salts the lattice hash rather than moving where the noise is read, so
// the noise is read near its origin, where 32-bit floats keep their precision.

struct Particle {
  position: vec3f, // world, CSS px
  depart: f32,     // when it leaves its source cell (cellTimes)
  velocity: vec3f, // CSS px per progress unit
  arrive: f32,     // when it lands on its destination cell (cellTimes)
}

// What the preparation counts: the visible cells of each page, the particles, and the
// arguments of the particles' indirect draw (4 vertices, an instance per particle).
struct Counts {
  sourceCells: u32,
  destinationCells: u32,
  particles: u32,
  unused: u32,
  draw: vec4u,
}

// Links pack a cell with the primary bit (particle-cells.ts sideRank) on top.
const CELL_MASK: u32 = 0x7fffffffu;
const PRIMARY_BIT: u32 = 0x80000000u;

// The two waves that sweep the card: cells.ts DEPART_SPAN, ARRIVE_FIRST and ARRIVE_SPAN, and
// particle-cells.ts the rest.
const DEPART_SPAN: f32 = 0.34;
const ARRIVE_FIRST: f32 = 0.66;
const ARRIVE_SPAN: f32 = 0.34;
const WAVE_START: f32 = 0.06;
const WAVE_ACROSS: f32 = 0.74;
const WAVE_SLANT: f32 = 0.14;
const WAVE_RAGGED: f32 = 0.6;
const WAVE_JITTER: f32 = 0.1;
const WAVE_NOISE_SCALE: f32 = 2.4;
const DEPART_SALT: u32 = 1u;
const ARRIVE_SALT: u32 = 2u;
const WAVE_JITTER_STRIDE: u32 = 7u;
const FBM_OCTAVES: i32 = 4;
const FBM_GAIN: f32 = 0.5;

// Share of the move over which a particle blends from its flight onto its destination cell.
const LAND_BLEND: f32 = 0.24;

// ---------- Noise of the waves ----------

// The gradient at a whole lattice corner of the noise of `salt`, each component in -1..1.
fn cornerGradient(corner: vec2f, salt: u32) -> vec2f {
  let key = pcgHash(latticeHash(vec2i(corner)) ^ salt);
  return vec2f(pcgUnit(key), pcgUnit(pcgHash(key))) * 2.0 - 1.0;
}

// Gradient noise of `salt`, about -1..1.
fn noise2(p: vec2f, salt: u32) -> f32 {
  let i = floor(p);
  let f = p - i;
  let u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  let a = dot(cornerGradient(i, salt), f);
  let b = dot(cornerGradient(i + vec2f(1.0, 0.0), salt), f - vec2f(1.0, 0.0));
  let c = dot(cornerGradient(i + vec2f(0.0, 1.0), salt), f - vec2f(0.0, 1.0));
  let d = dot(cornerGradient(i + vec2f(1.0, 1.0), salt), f - vec2f(1.0, 1.0));
  let bottom = a + (b - a) * u.x;
  let top = c + (d - c) * u.x;
  return 2.0 * (bottom + (top - bottom) * u.y);
}

// Fractal noise of `salt`, about 0..1, centered on 0.5.
fn fbm2(start: vec2f, salt: u32) -> f32 {
  var p = start;
  var sum = 0.0;
  var amplitude = FBM_GAIN;
  for (var octave = 0; octave < FBM_OCTAVES; octave++) {
    sum += amplitude * noise2(p, salt);
    p = OCTAVE * p;
    amplitude *= FBM_GAIN;
  }
  return 0.5 + 0.5 * sum;
}

// ---------- The cells' times ----------

// particle-cells.ts wave: where `cell` lies on the wave of `salt` that sweeps the card, 0
// first, 1 last.
fn wave(cell: u32, salt: u32) -> f32 {
  let coord = vec2f(cellCoord(cell)) + 0.5;
  let grid = vec2f(matter.grid.xy);
  let front = WAVE_START + coord.x / grid.x * WAVE_ACROSS + coord.y / grid.y * WAVE_SLANT;
  let noise = pcgHash(matter.grid.w + salt);
  let ragged = fbm2(coord / grid.y * WAVE_NOISE_SCALE, noise) - 0.5;
  let jitter = pcgUnit(cell * WAVE_JITTER_STRIDE + salt + matter.grid.w) - 0.5;
  return clamp(front + WAVE_RAGGED * ragged + WAVE_JITTER * jitter, 0.0, 1.0);
}

// particle-cells.ts cellTimes: (depart, arrive) of `cell`.
fn cellTimes(cell: u32) -> vec2f {
  return vec2f(
    DEPART_SPAN * wave(cell, DEPART_SALT),
    min(ARRIVE_FIRST + ARRIVE_SPAN * wave(cell, ARRIVE_SALT), 1.0),
  );
}
