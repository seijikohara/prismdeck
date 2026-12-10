// Draws one quad per particle into the effect layer (effects/matter/particles.ts draw;
// shared.wgsl, matter-block.wgsl, matter-common.wgsl and glow.wgsl come first), from the
// arguments the preparation wrote.
//
// A particle shows only between its departure and its arrival (cellTimes), when the cards'
// mask hides its cells: as it departs, its quad covers its source cell on the card left and
// reads the card target there through the cards' sampler, so it takes over from the card where
// the card leaves off; it then grows into a glowing sprite of its cell's mean color that faces
// the camera, its alpha going to 0, so with premultiplied blending ('over') it adds light; as
// it arrives it is pulled onto its destination cell (LAND_BLEND, schedule.ts targetWeight), in
// the plane of the card flown to, and shows that cell's texels, which the card shows from then
// on.
//
// Two fragment entry points read the same quads: fs draws their colors and writes no depth. A
// sprite at full glow has alpha 0 and adds its light whatever the order; a rising or landing
// sprite has alpha above 0 and blends with 'over', so its result depends on the instance
// order. place, drawn after fs into the layer's depth alone, writes the depth of every
// fragment whose color shows (PLACED_LEVEL), so the layer's depth holds the nearest particle
// that shows at each texel, which the cards drawn among the layer sort against
// (stage/webgpu/shaders/card-layer.wgsl).

@group(0) @binding(1) var cardSampler: sampler;
@group(0) @binding(2) var fromTexture: texture_2d<f32>;
@group(0) @binding(3) var toTexture: texture_2d<f32>;
@group(0) @binding(4) var<storage, read> cellColor: array<u32>;
@group(0) @binding(5) var<storage, read> particles: array<Particle>;
@group(0) @binding(6) var<storage, read> links: array<vec2u>;

// Progress units over which a departed particle turns into a glowing sprite.
const GLOW_IN: f32 = 0.1;
// Progress units over which a particle that shares its source cell fades in as it departs.
const FADE_IN: f32 = 0.1;
// Progress units after its departure before a particle's color turns to its destination's.
const COLOR_DELAY: f32 = 0.12;
// A sprite's half size at full glow, in cells (0.5: the cell itself), so the sprites still
// cover pixels where the camera pulls back.
const GLOW_EXTENT: f32 = 4.0;
// The half size of a quad at rest: its cell.
const CELL_EXTENT: f32 = 0.5;
// Brightness spread of the particles, so the cloud glitters instead of washing out.
const SPARKLE_MIN: f32 = 0.45;
const SPARKLE_RANGE: f32 = 1.1;
// The stride and the salt of a particle's index in the hash of its sparkle.
const SPARKLE_STRIDE: u32 = 29u;
const SPARKLE_SALT: u32 = 3u;
// Below this length two directions blended toward each other are taken as opposed.
const MIN_AXIS_LENGTH: f32 = 1e-4;
// A position past the clip volume: the vertex of a particle that does not show.
const CULLED = vec4f(2.0, 2.0, 2.0, 1.0);
// The least a channel of a fragment's color must reach for place to write its depth: a level
// of an 8-bit canvas. Below it the particle does not show there.
const PLACED_LEVEL: f32 = 1.0 / 255.0;

struct VertexOut {
  @builtin(position) position: vec4f,
  // Position in the quad, in cells: +-0.5 is the cell's edge, x along u, y along v.
  @location(0) local: vec2f,
  @location(1) @interpolate(flat) fromUv: vec2f,
  @location(2) @interpolate(flat) toUv: vec2f,
  // Color mix (source to destination), glow, weight, quad half size in cells.
  @location(3) @interpolate(flat) params: vec4f,
  // Premultiplied glow color.
  @location(4) @interpolate(flat) glow: vec3f,
}

// `rest` turned toward `facing` by `amount`, both unit directions; `facing` where they are
// opposed.
fn blendAxis(rest: vec3f, facing: vec3f, amount: f32) -> vec3f {
  let blended = mix(rest, facing, amount);
  let size = length(blended);
  return select(facing, blended / size, size > MIN_AXIS_LENGTH);
}

@vertex
fn vs(@builtin(vertex_index) vertex: u32, @builtin(instance_index) k: u32) -> VertexOut {
  var out: VertexOut;
  let particle = particles[k];
  let link = links[k];
  let source = link.x & CELL_MASK;
  let destination = link.y & CELL_MASK;
  let t = matter.timing.x;
  // On the cards outside its flight (the mask shows its cells there).
  if (t <= particle.depart || t >= particle.arrive) {
    out.position = CULLED;
    return out;
  }

  let landed = max(smoothstep(particle.arrive - LAND_BLEND, particle.arrive, t), matter.timing.z);
  let lifted = smoothstep(particle.depart, particle.depart + FADE_IN, t);
  let glow = smoothstep(particle.depart, particle.depart + GLOW_IN, t) * (1.0 - landed);
  let colorMix = smoothstep(
    particle.depart + COLOR_DELAY,
    particle.arrive - 0.5 * LAND_BLEND,
    t,
  );
  let sourceWeight = select(lifted, 1.0, (link.x & PRIMARY_BIT) != 0u);
  let destinationWeight = select(1.0 - landed, 1.0, (link.y & PRIMARY_BIT) != 0u);
  let weight = sourceWeight * destinationWeight;
  if (weight <= 0.0) {
    out.position = CULLED;
    return out;
  }

  // Its simulated place, pulled onto its destination cell, exactly there at full weight.
  let home = cellWorld(matter.toCard, destination);
  let center = select(mix(particle.position, home, landed), home, landed >= 1.0);
  // A cell's sides on each card, in world units.
  let grid = vec2f(matter.grid.xy);
  let fromU = matter.fromCard[0].xyz / grid.x;
  let fromV = matter.fromCard[1].xyz / grid.y;
  let toU = matter.toCard[0].xyz / grid.x;
  let toV = matter.toCard[1].xyz / grid.y;
  let restU = mix(fromU, toU, colorMix);
  let restV = mix(fromV, toV, colorMix);
  // In the plane of a card at rest; facing the camera as it glows.
  let axisU = blendAxis(normalize(restU), matter.cameraRight.xyz, glow) * length(restU);
  let axisV = blendAxis(normalize(restV), matter.cameraDown.xyz, glow) * length(restV);
  let extent = mix(CELL_EXTENT, GLOW_EXTENT, glow);
  let corner = quadCorner(vertex);
  let world = center + (axisU * corner.x + axisV * corner.y) * extent;
  out.position = clipOf(world);
  out.local = corner * extent;
  out.fromUv = cellUv(source);
  out.toUv = cellUv(destination);
  out.params = vec4f(colorMix, glow, weight, extent);

  let mean = mix(
    unpack4x8unorm(cellColor[source]),
    unpack4x8unorm(cellColor[matter.grid.z + destination]),
    colorMix,
  );
  let straight = mean.rgb / max(mean.a, PLACED_LEVEL);
  let sparkle = SPARKLE_MIN + SPARKLE_RANGE * pcgUnit(k * SPARKLE_STRIDE + SPARKLE_SALT);
  out.glow = straight * mean.a * matter.stage.w * sparkle;
  return out;
}

// Whether `local`, a point of the quad in cells, lies on the particle's own cell, whose texels
// it shows; past it, the quad shows its light alone.
fn insideCell(local: vec2f) -> bool {
  return all(abs(local) < vec2f(CELL_EXTENT));
}

// The particle's light at a fragment of its quad: a hot core and a wide halo (glow.wgsl).
fn particleLight(in: VertexOut) -> vec3f {
  return in.glow * glowShape(in.local, in.params.w);
}

// The color of a fragment that shows `texel` of its cell and `light`, as the particle glows
// (`glow`) at `weight`, premultiplied.
fn shaded(texel: vec4f, light: vec3f, glow: f32, weight: f32) -> vec4f {
  let rgb = mix(texel.rgb, light, glow);
  let alpha = texel.a * (1.0 - glow);
  return vec4f(rgb, alpha) * weight;
}

// Whether a fragment of `color` shows: one of its channels reaches PLACED_LEVEL.
fn shows(color: vec4f) -> bool {
  return max(max(color.r, color.g), max(color.b, color.a)) >= PLACED_LEVEL;
}

@fragment
fn fs(in: VertexOut) -> @location(0) vec4f {
  // Read before anything branches: textureSample needs uniform control flow.
  let cell = in.local / vec2f(matter.grid.xy);
  let leaving = textureSample(fromTexture, cardSampler, in.fromUv + cell);
  let landing = textureSample(toTexture, cardSampler, in.toUv + cell);
  let texel = select(vec4f(0.0), mix(leaving, landing, in.params.x), insideCell(in.local));
  return shaded(texel, particleLight(in), in.params.y, in.params.z);
}

// Writes the fragment's depth where the particle shows (fs's color, shows), and no color
// (particles.ts particlesPlaceKey). The cards are read only where the light alone does not
// decide: the color is at least the light's share on every channel (a texel's channels are not
// negative), and past the particle's cell, or at full glow, it is that share alone.
@fragment
fn place(in: VertexOut) -> @location(0) vec4f {
  let glow = in.params.y;
  let weight = in.params.z;
  // Taken before anything branches: a derivative needs uniform control flow.
  let cell = in.local / vec2f(matter.grid.xy);
  let dx = dpdx(cell);
  let dy = dpdy(cell);
  let light = particleLight(in);
  let lit = shaded(vec4f(0.0), light, glow, weight);
  if (shows(lit)) {
    return lit;
  }
  if (!insideCell(in.local) || glow >= 1.0) {
    discard;
  }
  let leaving = textureSampleGrad(fromTexture, cardSampler, in.fromUv + cell, dx, dy);
  let landing = textureSampleGrad(toTexture, cardSampler, in.toUv + cell, dx, dy);
  let color = shaded(mix(leaving, landing, in.params.x), light, glow, weight);
  if (!shows(color)) {
    discard;
  }
  return color;
}
