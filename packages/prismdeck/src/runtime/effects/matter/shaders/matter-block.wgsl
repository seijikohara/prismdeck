// The Matter block the particles effect's shaders read at binding 0 of group 0
// (effects/matter/matter-gpu.ts MatterBlock packs it): the frame's camera, the two cards, the
// stage, the grid, the steps, the timing and the depth range. particles.ts joins
// stage/webgpu/shaders/shared.wgsl, then this file, ahead of the effect's own shaders.
//
// Spaces:
// - grid: the card target, its bleed included, split into columns × rows equal cells;
//   cell = row * columns + column. A cell's uv is where it lies on the target (0..1, the
//   target's top-left at 0), as the cards' faces read the target.
// - world: CSS px of the deck, y down, z toward the viewer (stage/space/math.ts). A target's
//   uv lies on its card through Matter.fromCard or Matter.toCard.

struct Matter {
  viewProjection: mat4x4f, // world -> canvas CSS px, homogeneous: the frame's camera
  fromCard: mat4x4f,       // uv of the card target left -> world, on its card
  toCard: mat4x4f,         // uv of the card target flown to -> world, on its card
  cameraRight: vec4f,      // world direction of the screen's +x
  cameraDown: vec4f,       // world direction of the screen's +y
  lift: vec4f,             // world push of a cell lifting off, CSS px per progress unit
  wind: vec4f,             // world drift of a cell in flight, CSS px per progress unit
  stage: vec4f,            // stage width and height (CSS px), unit of the flow (CSS px), glow gain
  grid: vec4u,             // columns, rows, cells, seed bits
  steps: vec4u,            // first step to run, steps to run, particles at most, unused
  timing: vec4f,           // progress, step length, target weight, unused
  depth: vec4f,            // near w, depth scale, unused, unused
}

@group(0) @binding(0) var<uniform> matter: Matter;

fn cellCoord(cell: u32) -> vec2u {
  return vec2u(cell % matter.grid.x, cell / matter.grid.x);
}

// The uv of a cell's center on the card target.
fn cellUv(cell: u32) -> vec2f {
  return (vec2f(cellCoord(cell)) + 0.5) / vec2f(matter.grid.xy);
}

// Where a cell's center lies in the world on the card of `card` (Matter.fromCard, toCard).
fn cellWorld(card: mat4x4f, cell: u32) -> vec3f {
  return (card * vec4f(cellUv(cell), 0.0, 1.0)).xyz;
}

// World to clip space through the frame's camera (Matter.viewProjection), keeping w for the
// perspective divide: canvas CSS px (y down) to clip x and y, and a depth that runs from 0 at
// the near limit (w = near) to 1 far away (matter-gpu.ts layerDepthOf).
fn clipOf(world: vec3f) -> vec4f {
  let p = matter.viewProjection * vec4f(world, 1.0);
  let stage = matter.stage.xy;
  let depth = (p.w - matter.depth.x) * matter.depth.y;
  return vec4f(2.0 * p.x / stage.x - p.w, p.w - 2.0 * p.y / stage.y, depth, p.w);
}
