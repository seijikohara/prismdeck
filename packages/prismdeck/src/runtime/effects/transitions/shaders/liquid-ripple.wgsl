// liquid-ripple: a drop falls at u.origin. A swell of water runs out from it in a ring and
// bends the page left like a lens, its crest lit in both slides' colors with the channels
// split like light through water. Behind the swell the page arriving shows through ripples
// that settle before the end.
//
// The surface height at distance d from the origin is a function of the phase d - front: a
// Gaussian swell at the front, small ripples running ahead of it, and decaying ripples behind
// it. The page is displaced along the slope of that surface (refraction).

// The front starts this far before the origin and ends this far past the farthest corner, at
// progress SWEEP_END.
const FRONT_START = -0.08;
const SWEEP_END = 0.95;
// Exponent of the ring's slowing down as it spreads.
const SWEEP_EASE_OUT = 1.6;
// The waves fade in over FADE_IN and out over FADE_OUT of the progress, and calm down from
// CALM_FROM on.
const FADE_IN = 0.08;
const FADE_OUT = 0.2;
const CALM_FROM = 0.55;
const FRONT_END = 0.3;
// The swell: width and height (stage heights).
const SWELL_WIDTH = 0.075;
const SWELL_HEIGHT = 1.0;
// Ripples behind the swell: wavenumber, decay length and height; ahead: the same.
const TRAIL_WAVENUMBER = 52.0;
const TRAIL_DECAY = 0.5;
const TRAIL_HEIGHT = 0.26;
const LEAD_WAVENUMBER = 70.0;
const LEAD_DECAY = 0.05;
const LEAD_HEIGHT = 0.1;
// Displacement per unit of slope (stage heights), and the extra for green and blue.
const REFRACTION = 0.0016;
const DISPERSION = vec3f(1.0, 1.18, 1.36);
// Where the page left gives way to the page arriving, around the swell's top.
const HANDOVER_WIDTH = 0.02;
// The pages swap this many swell widths behind the swell's top.
const HANDOVER_LAG = 0.35;
const CREST_GAIN = 0.95;
// Shine on the flank that faces the light: the slope where it is full, how narrowly it faces
// the light, its gain, and where the light comes from (up and to the left).
const SHINE_SLOPE = 30.0;
const SHINE_SHARPNESS = 6.0;
const SHINE_GAIN = 0.85;
const SHINE_WHITE = 0.6;
const LIGHT_DIRECTION = vec2f(-0.5432, -0.8396);
const CHANNELS = 3;

// Surface height and its slope at `phase`, scaled by how much the water still moves.
fn surface(phase: f32, calm: f32) -> vec2f {
  let swellOffset = phase / SWELL_WIDTH;
  let swell = SWELL_HEIGHT * exp(-swellOffset * swellOffset);
  let swellSlope = swell * -2.0 * swellOffset / SWELL_WIDTH;
  var height = swell;
  var slope = swellSlope;
  if (phase < 0.0) {
    let decay = exp(phase / TRAIL_DECAY) * calm;
    let wave = sin(TRAIL_WAVENUMBER * phase);
    height += TRAIL_HEIGHT * wave * decay;
    slope += TRAIL_HEIGHT * decay
      * (TRAIL_WAVENUMBER * cos(TRAIL_WAVENUMBER * phase) + wave / TRAIL_DECAY);
  } else {
    let decay = exp(-phase / LEAD_DECAY);
    let wave = sin(LEAD_WAVENUMBER * phase);
    height += LEAD_HEIGHT * wave * decay;
    slope += LEAD_HEIGHT * decay
      * (LEAD_WAVENUMBER * cos(LEAD_WAVENUMBER * phase) - wave / LEAD_DECAY);
  }
  return vec2f(height, slope);
}

fn transition(uv: vec2f) -> vec4f {
  let t = u.progress;
  let p = uv * aspect();
  let origin = u.origin * aspect();
  let offset = p - origin;
  let distanceToOrigin = length(offset);
  let outward = select(vec2f(0.0, 1.0), offset / distanceToOrigin, distanceToOrigin > 1e-4);

  // The ring runs out fast from the impact and slows as it spreads, clearing the last corner
  // at about 0.8; the water behind it settles until the end.
  let sweep = 1.0 - pow(1.0 - min(t / SWEEP_END, 1.0), SWEEP_EASE_OUT);
  let front = mix(FRONT_START, farthestCorner(origin) + FRONT_END, sweep);
  let phase = distanceToOrigin - front;
  // The water calms toward the end; nothing moves on the last frame.
  let strength = ends(FADE_IN, FADE_OUT);
  let calm = 1.0 - smoothstep(CALM_FROM, 1.0, t);
  let wave = surface(phase, calm) * strength;

  // Refraction: each channel bends a little more, so the crest splits the light.
  let bend = -outward * wave.y * REFRACTION / aspect();
  let handover = smoothstep(-HANDOVER_WIDTH, HANDOVER_WIDTH, phase + HANDOVER_LAG * SWELL_WIDTH);
  let dispersion = DISPERSION;
  var color: vec3f;
  for (var channel = 0; channel < CHANNELS; channel++) {
    let at = uv + bend * dispersion[channel];
    let outgoing = getFromColor(at)[channel];
    let incoming = getToColor(at)[channel];
    color[channel] = mix(incoming, outgoing, handover);
  }

  // The crest glows in both slides' colors around the ring; the lit flank shines white.
  let angle = atan2(offset.y, offset.x);
  let hue = 0.5 + 0.5 * sin(angle + TAU * u.seed);
  let crestColor = mix(toAccent(hue), fromAccent(1.0 - hue), handover);
  let crest = max(wave.x, 0.0);
  color += crestColor * crest * crest * CREST_GAIN;
  let facing = max(dot(-outward * sign(wave.y), LIGHT_DIRECTION), 0.0);
  let steep = clamp(abs(wave.y) / SHINE_SLOPE, 0.0, 1.0);
  let shine = steep * steep * pow(facing, SHINE_SHARPNESS);
  color += mix(crestColor, WHITE, SHINE_WHITE) * shine * SHINE_GAIN;
  return vec4f(color, 1.0);
}
