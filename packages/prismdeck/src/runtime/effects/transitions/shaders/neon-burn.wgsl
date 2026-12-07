// neon-burn: the page left burns away from u.origin. A ragged fire front spreads to the
// farthest corner. Ahead of it the page chars and buckles in the heat and flames lick outward
// in the colors of the slide left; the front itself is a white-hot line; behind it embers in
// the colors of the slide arriving glow and cool down over its page.

// Front: how ragged it is (stage heights), the scale of its noise and of the warp that makes
// the noise look like burnt edges rather than clouds.
const FRONT_NOISE = 0.3;
const FRONT_SCALE = 3.2;
const FRONT_WARP = 0.35;
// Share of the front's motion that is linear; the rest eases in and out.
const SWEEP_LINEAR = 0.25;
const SWEEP_EASED = 0.75;
// Radius of the front (stage heights) by which its edge is fully ragged.
const RAGGED_FROM = 0.12;
// Scale of the warp noise against the front's noise.
const WARP_SCALE = 0.5;
// How much the front's shape turns the hue of the flames along it.
const HUE_SWIRL = 4.0;
// The effect fades in over FADE_IN and out over FADE_OUT of the progress.
const FADE_IN = 0.05;
const FADE_OUT = 0.15;
// The front starts this far before the origin (a spark that catches) and ends this far past
// the farthest corner, where every glow behind it has faded.
const FRONT_START = -0.05;
const FRONT_END = 0.22;
// Bands around the front, in stage heights.
const CHAR_WIDTH = 0.06;
// Darkening of the page by the scorch ahead of the front and by the char at its edge.
const SCORCH_DARKEN = 0.35;
const CHAR_DARKEN = 0.9;
const SCORCH_WIDTH = 0.16;
const FLAME_WIDTH = 0.028;
const CORE_WIDTH = 0.0035;
const EMBER_WIDTH = 0.05;
// Heat haze ahead of the front: how far it bends the page, in stage heights.
const HEAT_SHIFT = 0.01;
// The haze ahead leans outward by HAZE_LEAN of the tongue noise; behind the front it is
// AFTER_HAZE as strong.
const HAZE_LEAN = 0.3;
const AFTER_HAZE = 0.5;
// Flame length in FLAME_WIDTHs: at least FLAME_REACH_MIN, up to FLAME_REACH_RANGE more with
// the tongues; flames and afterglow keep FLAME_FLOOR and AFTERGLOW_FLOOR where the tongue
// noise is lowest.
const FLAME_REACH_MIN = 0.4;
const FLAME_REACH_RANGE = 1.2;
const FLAME_FLOOR = 0.35;
const AFTERGLOW_FLOOR = 0.3;
// Share of the flame and ember colors in the white-hot core.
const CORE_TINT = 0.3;
// Flame tongues: scale and the speed they rise along the front.
const TONGUE_SCALE = 14.0;
const TONGUE_SPEED = 4.0;
// Octaves of the tongue noise.
const TONGUE_OCTAVES = 3;
// Embers: grid in reference px, the share of cells that hold one, their radius in reference
// px and how far they drift outward over the move (stage heights).
const EMBER_CELL_PX = 16.0;
const EMBER_SHARE = 0.3;
const EMBER_RADIUS_PX = 1.8;
const EMBER_DRIFT = 0.05;
// An ember sits in the middle EMBER_SPAN of its cell, EMBER_INSET from its edges, and its
// radius is EMBER_RADIUS_PX times EMBER_SIZE_MIN up to EMBER_SIZE_RANGE more.
const EMBER_INSET = 0.2;
const EMBER_SPAN = 0.6;
const EMBER_SIZE_MIN = 0.6;
const EMBER_SIZE_RANGE = 0.8;
// Twinkle: brightness kept at its dimmest, the spread of the embers' phases, and twinkles
// per move, at least TWINKLE_RATE_MIN up to TWINKLE_RATE_RANGE more.
const TWINKLE_FLOOR = 0.55;
const TWINKLE_DEPTH = 0.45;
const TWINKLE_PHASES = 7.0;
const TWINKLE_RATE_MIN = 3.0;
const TWINKLE_RATE_RANGE = 4.0;
// Embers glow out to this many EMBER_WIDTHs from the front, whitened by EMBER_WHITE.
const EMBER_REACH_WIDTHS = 2.5;
const EMBER_WHITE = 0.45;
// Beyond these distances from the front (stage heights, past its raggedness) only the
// scorch ahead and the plain page arriving behind are left, so the noise is skipped.
const FAR_AHEAD = 0.4;
const FAR_BEHIND = 0.5;

const FLAME_GAIN = 1.6;
const CHAR_GLOW_GAIN = 0.8;
const CORE_GAIN = 1.3;
const AFTERGLOW_GAIN = 0.9;
const EMBER_GAIN = 2.2;

// Round, twinkling embers on a jittered grid, drifting outward from the origin.
fn embers(uv: vec2f, outward: vec2f) -> f32 {
  let px = uv * u.size - outward * EMBER_DRIFT * u.size.y * u.progress;
  let cell = floor(px / EMBER_CELL_PX);
  let h = hash22(cell + seedOffset());
  if (h.x > EMBER_SHARE) {
    return 0.0;
  }
  let center = (cell + EMBER_INSET + EMBER_SPAN * h) * EMBER_CELL_PX;
  let radius = EMBER_RADIUS_PX * (EMBER_SIZE_MIN + EMBER_SIZE_RANGE * h.y);
  let d = length(px - center) / radius;
  let rate = TWINKLE_RATE_MIN + TWINKLE_RATE_RANGE * h.y;
  let twinkle = TWINKLE_FLOOR + TWINKLE_DEPTH * sin(TAU * (h.x * TWINKLE_PHASES + u.progress * rate));
  return exp(-d * d) * twinkle;
}

fn transition(uv: vec2f) -> vec4f {
  let t = u.progress;
  let p = uv * aspect();
  let origin = u.origin * aspect();
  let offset = p - origin;
  let distanceToOrigin = length(offset);
  let outward = select(vec2f(0.0, -1.0), offset / distanceToOrigin, distanceToOrigin > 1e-4);
  let fade = ends(FADE_IN, FADE_OUT);

  // The front catches slowly, sweeps across the page and clears the last corner at about
  // progress 0.86; the embers cool down after that.
  let sweep = SWEEP_LINEAR * t + SWEEP_EASED * easeInOutSine(t);
  let front = mix(FRONT_START, farthestCorner(origin) + FRONT_END, sweep);
  let ragged = FRONT_NOISE * smoothstep(0.0, RAGGED_FROM, front);
  // Far from the front nothing but the scorch shows: skip the noise there.
  let roughBand = distanceToOrigin - front;
  let reach = 0.5 * ragged;
  if (roughBand > reach + FAR_AHEAD) {
    let scorch = exp(-roughBand / SCORCH_WIDTH) * fade;
    return vec4f(getFromColor(uv).rgb * (1.0 - SCORCH_DARKEN * scorch), 1.0);
  }
  if (roughBand < -reach - FAR_BEHIND) {
    return vec4f(getToColor(uv).rgb, 1.0);
  }

  // Warped noise gives the front torn, burnt-paper edges; it is ragged almost at once.
  let q = p * FRONT_SCALE + seedOffset();
  let warp = vec2f(valueNoise(q * WARP_SCALE + 3.1), valueNoise(q * WARP_SCALE + 7.7)) - 0.5;
  let shape = fbm(q + FRONT_WARP * FRONT_SCALE * warp) - 0.5;
  let band = roughBand + shape * ragged;

  // Flames along the front flicker and rise as the fire spreads.
  let tongue = fbmOctaves(p * TONGUE_SCALE + seedOffset() - outward * t * TONGUE_SPEED, TONGUE_OCTAVES);
  let angle = atan2(offset.y, offset.x);
  let hue = 0.5 + 0.5 * sin(angle + HUE_SWIRL * shape + TAU * u.seed);
  let flameColor = fromAccent(hue);
  let emberColor = toAccent(hue);

  var color: vec3f;
  if (band > 0.0) {
    // Not burned yet: heat haze, a scorched ring, char at the edge, flames reaching out.
    let heat = exp(-band / CHAR_WIDTH);
    let haze = outward * HEAT_SHIFT * heat * (tongue - HAZE_LEAN) / aspect();
    let page = getFromColor(uv - haze).rgb;
    let scorch = exp(-band / SCORCH_WIDTH) * fade;
    let charred = heat * fade;
    color = page * (1.0 - SCORCH_DARKEN * scorch) * (1.0 - CHAR_DARKEN * charred);
    color += flameColor * charred * charred * CHAR_GLOW_GAIN * tongue;
    let flame = exp(-band / (FLAME_WIDTH * (FLAME_REACH_MIN + FLAME_REACH_RANGE * tongue)));
    color += flameColor * flame * FLAME_GAIN * (FLAME_FLOOR + tongue) * fade;
  } else {
    // Burned through: the page arriving under an afterglow that cools.
    let afterglow = exp(band / EMBER_WIDTH);
    let haze = outward * HEAT_SHIFT * AFTER_HAZE * afterglow * (tongue - 0.5) / aspect();
    color = getToColor(uv + haze).rgb;
    color += emberColor * afterglow * afterglow * AFTERGLOW_GAIN * (AFTERGLOW_FLOOR + tongue) * fade;
  }
  // Embers flying off the burning edge, on both sides of it, cooling with distance.
  let emberReach = exp(-abs(band) / (EMBER_REACH_WIDTHS * EMBER_WIDTH));
  let emberTint = select(emberColor, flameColor, band > 0.0);
  color += mix(emberTint, WHITE, EMBER_WHITE) * embers(uv, outward) * emberReach * EMBER_GAIN * fade;
  // The white-hot line where the page gives way, tinted where the two pages meet.
  let core = exp(-abs(band) / CORE_WIDTH);
  let coreColor = mix(WHITE, mix(flameColor, emberColor, 0.5), CORE_TINT);
  color += coreColor * core * CORE_GAIN * fade;
  return vec4f(color, 1.0);
}
