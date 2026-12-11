// Turns the two card targets of a particles move into particles, once per move
// (effects/matter/particles.ts prepare; shared.wgsl, matter-block.wgsl and matter-common.wgsl
// come first):
//
// 1. classify: per cell and page, the premultiplied mean color, packed as rgba8; a cell with
//    any texel above zero alpha keeps an alpha byte of at least 1 (visible). Per cell, also its
//    times (cellTimes), into `times`, from which the particles and the cell map take theirs,
//    so both hold the same values.
// 2. countLines, scanLines, compactLines: lists of the visible cells of each page in
//    column-major order (left to right, top to bottom), so the ranks follow the waves.
//    scanLines also counts the particles and writes the arguments of their draw. compactLines,
//    one invocation per column, also writes the column's texels of the cell map the cards' mask
//    reads: each cell's times, and whether a particle carries it off the card left and onto
//    the card flown to (rankCarried); the mask fades a cell on a card where none does.
// 3. initParticles: particle k leaves source rank k·nS/n and lands on destination rank k·nD/n
//    (sideRank), each rank's first particle its primary; it rests on its source cell on the
//    card left.

@group(0) @binding(1) var fromTexture: texture_2d<f32>;
@group(0) @binding(2) var toTexture: texture_2d<f32>;
// Per page, per cell: the packed mean color (pages one after the other).
@group(0) @binding(3) var<storage, read_write> cellColor: array<u32>;
// [0, 2 · columns): the visible cells of each page's column; [2 · columns, 4 · columns):
// where each column's list starts.
@group(0) @binding(4) var<storage, read_write> lines: array<u32>;
// Per page, the visible cells in column-major order (pages one after the other).
@group(0) @binding(5) var<storage, read_write> lists: array<u32>;
@group(0) @binding(6) var<storage, read_write> counts: Counts;
@group(0) @binding(7) var<storage, read_write> particles: array<Particle>;
@group(0) @binding(8) var<storage, read_write> links: array<vec2u>;
@group(0) @binding(9) var<storage, read_write> times: array<vec2f>;
@group(0) @binding(10) var cellMap: texture_storage_2d<rgba32float, write>;

// The vertices of a particle's quad, drawn as a triangle strip.
const QUAD_VERTICES: u32 = 4u;
// The pages a move reads: the card left and the card flown to.
const PAGES: u32 = 2u;
// The alpha byte of a packed color.
const ALPHA_SHIFT: u32 = 24u;

// The first texel of the target's `size` texels that lies in cell `index` of `cells` along an
// axis: the texels whose centers fall in it, so the cell map and the cards' faces agree.
fn firstTexel(index: u32, cells: u32, size: u32) -> u32 {
  return (2u * index * size + cells - 1u) / (2u * cells);
}

fn visible(page: u32, column: u32, row: u32) -> bool {
  return (cellColor[page * matter.grid.z + row * matter.grid.x + column] >> ALPHA_SHIFT) != 0u;
}

@compute @workgroup_size(8, 8, 1)
fn classify(@builtin(global_invocation_id) id: vec3u) {
  let columns = matter.grid.x;
  let rows = matter.grid.y;
  if (id.x >= columns || id.y >= rows) {
    return;
  }
  let page = id.z;
  let size = textureDimensions(fromTexture);
  let x0 = firstTexel(id.x, columns, size.x);
  let x1 = firstTexel(id.x + 1u, columns, size.x);
  let y0 = firstTexel(id.y, rows, size.y);
  let y1 = firstTexel(id.y + 1u, rows, size.y);
  var sum = vec4f(0.0);
  var maxAlpha = 0.0;
  for (var y = y0; y < y1; y++) {
    for (var x = x0; x < x1; x++) {
      var color: vec4f;
      if (page == 0u) {
        color = textureLoad(fromTexture, vec2u(x, y), 0);
      } else {
        color = textureLoad(toTexture, vec2u(x, y), 0);
      }
      sum += color;
      maxAlpha = max(maxAlpha, color.a);
    }
  }
  let texels = max(f32((x1 - x0) * (y1 - y0)), 1.0);
  var packed = pack4x8unorm(sum / texels);
  if (maxAlpha <= 0.0) {
    packed = 0u;
  } else if ((packed >> ALPHA_SHIFT) == 0u) {
    packed = packed | (1u << ALPHA_SHIFT);
  }
  let cell = id.y * columns + id.x;
  cellColor[page * matter.grid.z + cell] = packed;
  if (page == 0u) {
    times[cell] = cellTimes(cell);
  }
}

@compute @workgroup_size(64)
fn countLines(@builtin(global_invocation_id) id: vec3u) {
  let columns = matter.grid.x;
  if (id.x >= PAGES * columns) {
    return;
  }
  let page = id.x / columns;
  let column = id.x % columns;
  var n = 0u;
  for (var row = 0u; row < matter.grid.y; row++) {
    if (visible(page, column, row)) {
      n++;
    }
  }
  lines[id.x] = n;
}

@compute @workgroup_size(1)
fn scanLines() {
  let columns = matter.grid.x;
  var pageCells = vec2u(0u);
  for (var page = 0u; page < PAGES; page++) {
    var total = 0u;
    for (var column = 0u; column < columns; column++) {
      lines[PAGES * columns + page * columns + column] = total;
      total += lines[page * columns + column];
    }
    pageCells[page] = total;
  }
  // particle-cells.ts particleCount: one per visible cell of the fuller page, thinned past the
  // most there are room for.
  let n = min(max(pageCells.x, pageCells.y), matter.steps.z);
  counts.sourceCells = pageCells.x;
  counts.destinationCells = pageCells.y;
  counts.particles = n;
  counts.draw = vec4u(QUAD_VERTICES, n, 0u, 0u);
}

// One invocation per column, for both pages: a cell that is not visible on a page counts as
// carried there, as the mask hides and shows it at its times alone.
@compute @workgroup_size(64)
fn compactLines(@builtin(global_invocation_id) id: vec3u) {
  let columns = matter.grid.x;
  let column = id.x;
  if (column >= columns) {
    return;
  }
  let n = counts.particles;
  let pageCells = vec2u(counts.sourceCells, counts.destinationCells);
  var k = vec2u(lines[PAGES * columns + column], lines[PAGES * columns + columns + column]);
  for (var row = 0u; row < matter.grid.y; row++) {
    let cell = row * columns + column;
    var carried = vec2f(1.0);
    for (var page = 0u; page < PAGES; page++) {
      if (visible(page, column, row)) {
        lists[page * matter.grid.z + k[page]] = cell;
        carried[page] = select(0.0, 1.0, rankCarried(k[page], pageCells[page], n));
        k[page]++;
      }
    }
    textureStore(cellMap, vec2u(column, row), vec4f(times[cell], carried));
  }
}

// particle-cells.ts mulDiv: floor(k · m / n) without overflow, for k, m, n below 2^23.
fn mulDiv(k: u32, m: u32, n: u32) -> u32 {
  let high = k >> 16u;
  let middle = (k >> 8u) & 0xffu;
  let low = k & 0xffu;
  var x = high * m;
  var quotient = x / n;
  var remainder = x % n;
  x = (remainder << 8u) + middle * m;
  quotient = (quotient << 8u) + x / n;
  remainder = x % n;
  x = (remainder << 8u) + low * m;
  quotient = (quotient << 8u) + x / n;
  return quotient;
}

// particle-cells.ts rankCarried: whether a particle of n leaves or lands on rank `rank` of a
// side of `m` visible cells.
fn rankCarried(rank: u32, m: u32, n: u32) -> bool {
  if (m <= n) {
    return true;
  }
  // The first particle at or past the rank is floor(rank · n / m) or the one after it.
  let k = mulDiv(rank, n, m);
  if (mulDiv(k, m, n) == rank) {
    return true;
  }
  return k + 1u < n && mulDiv(k + 1u, m, n) == rank;
}

// particle-cells.ts sideRank: the rank on a side of `m` visible cells of particle k of n, and
// whether k is its primary (1) or not (0).
fn sideRank(k: u32, m: u32, n: u32) -> vec2u {
  if (m == n) {
    return vec2u(k, 1u);
  }
  let rank = mulDiv(k, m, n);
  let primary = k == 0u || mulDiv(k - 1u, m, n) != rank;
  return vec2u(rank, select(0u, 1u, primary));
}

@compute @workgroup_size(256)
fn initParticles(@builtin(global_invocation_id) id: vec3u) {
  let n = counts.particles;
  let k = id.x;
  if (k >= n) {
    return;
  }
  let sourceCells = counts.sourceCells;
  let destinationCells = counts.destinationCells;
  let cells = matter.grid.z;
  var source = 0u;
  var destination = 0u;
  var sourcePrimary = false;
  var destinationPrimary = false;
  if (destinationCells > 0u) {
    let d = sideRank(k, destinationCells, n);
    destination = lists[cells + d.x];
    destinationPrimary = d.y == 1u;
  }
  if (sourceCells > 0u) {
    let s = sideRank(k, sourceCells, n);
    source = lists[s.x];
    sourcePrimary = s.y == 1u;
  } else {
    // A blank page left: the particles appear where they land, on the card left.
    source = destination;
  }
  if (destinationCells == 0u) {
    destination = source;
  }
  links[k] = vec2u(
    source | select(0u, PRIMARY_BIT, sourcePrimary),
    destination | select(0u, PRIMARY_BIT, destinationPrimary),
  );
  particles[k] = Particle(
    cellWorld(matter.fromCard, source),
    times[source].x,
    vec3f(0.0),
    times[destination].y,
  );
}
