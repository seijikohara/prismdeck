// glitch-slit: the stage tears into horizontal slits that jump sideways with the red, green
// and blue channels pulled apart. The glitch steps like a broken signal (GLITCH_FRAMES new
// patterns per move), peaks in the middle, and each band of the stage flips to the page
// arriving at its own moment, flickering back and forth around it. Neon bars in the slides'
// colors flash across the torn bands.

// New glitch patterns over the whole move.
const GLITCH_FRAMES = 26.0;
// Exponent of the glitch's strength over time (sin(PI * t) ^ PEAK_SHAPE): below 1, the
// strength rises fast and holds near its peak.
const PEAK_SHAPE = 0.8;
// Coarse slits: bands per stage height, chosen per glitch frame between these.
const MIN_BANDS = 7.0;
const MAX_BANDS = 34.0;
// Share of the coarse slits torn at the peak.
const TORN_SHARE = 0.75;
// Fine slits: thin lines per stage height and the share of them torn.
const FINE_BANDS = 150.0;
const FINE_SHARE = 0.12;
// Largest sideways jump of a band, as a share of the width.
const MAX_SHIFT = 0.24;
// A fine slit jumps at most this share of MAX_SHIFT.
const FINE_SHIFT = 0.6;
// The whole picture jolts by at most this share of the width, in the glitch frames whose
// hash exceeds JOLT_THRESHOLD (3 in 10).
const JOLT = 0.03;
const JOLT_THRESHOLD = 0.7;
// Channel split: the base and the largest extra, as a share of the width.
const SPLIT_BASE = 0.004;
const SPLIT_EXTRA = 0.028;
// The flip from the page left to the page arriving: bands for it, when, and the flicker
// around each band's moment.
const SWITCH_BANDS = 22.0;
const SWITCH_SPREAD = 0.42;
const SWITCH_FLICKER = 0.09;
// Neon bars and corrupted blocks: the share of bands and blocks they take at the peak.
const BAR_SHARE = 0.07;
const BLOCKS = vec2f(28.0, 14.0);
const BLOCK_SHARE = 0.035;
// Levels per channel a corrupted block is crushed to.
const CRUSH_LEVELS = 4.0;
// Opacity of a neon bar: at least BAR_OPACITY_MIN, up to BAR_OPACITY_RANGE more. Its grain,
// in cells of GRAIN_PX reference px, keeps at least GRAIN_FLOOR of its brightness.
const BAR_OPACITY_MIN = 0.55;
const BAR_OPACITY_RANGE = 0.35;
const GRAIN_PX = 2.0;
const GRAIN_FLOOR = 0.75;
const GRAIN_RANGE = 0.25;
// CRT lines every SCAN_PX reference px, and their darkening at the peak.
const SCAN_PX = 3.0;
const SCAN_DARKEN = 0.22;
// Flicker of the whole frame, at most FLASH; its hash is centered below 0.5 by FLASH_CENTER,
// so the frame brightens more often than it darkens.
const FLASH = 0.35;
const FLASH_CENTER = 0.4;
// Per glitch frame, the offsets that make its seed.
const FRAME_SEED_STEP = vec2f(7.13, 3.71);

fn splitSample(uv: vec2f, shift: f32, split: f32, incoming: bool) -> vec3f {
  let r = vec2f(uv.x + shift + split, uv.y);
  let g = vec2f(uv.x + shift, uv.y);
  let b = vec2f(uv.x + shift - split, uv.y);
  if (incoming) {
    return vec3f(getToColor(fract(r)).r, getToColor(fract(g)).g, getToColor(fract(b)).b);
  }
  return vec3f(getFromColor(fract(r)).r, getFromColor(fract(g)).g, getFromColor(fract(b)).b);
}

fn transition(uv: vec2f) -> vec4f {
  let t = u.progress;
  // max() guards pow() against a sine a rounding error below 0.
  let peak = pow(max(sin(PI * t), 0.0), PEAK_SHAPE);
  let frame = floor(t * GLITCH_FRAMES);
  let frameSeed = seedOffset() + frame * FRAME_SEED_STEP;

  // Which page this band shows: each switch band flips near the middle, at its moment.
  let switchBand = floor(uv.y * SWITCH_BANDS);
  let moment = 0.5 + (hash12(vec2f(switchBand, 11.0) + seedOffset()) - 0.5) * SWITCH_SPREAD;
  var incoming = t > moment;
  if (abs(t - moment) < SWITCH_FLICKER && hash12(vec2f(switchBand, frame) + frameSeed) > 0.5) {
    incoming = !incoming;
  }

  // Coarse slits jump sideways; more of them tear as the glitch peaks.
  let bands = mix(MIN_BANDS, MAX_BANDS, hash12(frameSeed));
  let band = floor(uv.y * bands + hash12(frameSeed + 1.0));
  let bandHash = hash12(vec2f(band, 3.0) + frameSeed);
  let torn = step(1.0 - TORN_SHARE * peak, hash12(vec2f(band, 5.0) + frameSeed));
  var shift = (bandHash - 0.5) * 2.0 * MAX_SHIFT * peak * torn;
  // Fine slits add thin, sharper tears.
  let fine = floor(uv.y * FINE_BANDS);
  let fineTorn = step(1.0 - FINE_SHARE * peak, hash12(vec2f(fine, 9.0) + frameSeed));
  shift += (hash12(vec2f(fine, 13.0) + frameSeed) - 0.5) * MAX_SHIFT * FINE_SHIFT * fineTorn * peak;
  // Now and then the whole picture jolts.
  let jolts = step(JOLT_THRESHOLD, hash12(frameSeed + 19.0));
  shift += (hash12(frameSeed + 17.0) - 0.5) * JOLT * peak * jolts;

  let split = (SPLIT_BASE + SPLIT_EXTRA * bandHash * torn) * peak;
  var color = splitSample(uv, shift, split, incoming);

  // Corrupted blocks: a piece of the other page, color-crushed.
  let block = floor(uv * BLOCKS);
  if (hash12(block + frameSeed + 23.0) > 1.0 - BLOCK_SHARE * peak) {
    let elsewhere = fract(uv + hash22(block + frameSeed) - 0.5);
    let other = select(getToColor(elsewhere).rgb, getFromColor(elsewhere).rgb, incoming);
    color = floor(other * CRUSH_LEVELS + 0.5) / CRUSH_LEVELS;
  }

  // Neon bars in the colors of the page the band is turning into.
  if (bandHash > 1.0 - BAR_SHARE * peak) {
    let along = fract(uv.x + shift);
    let bar = select(fromAccent(along), toAccent(along), incoming);
    let grain = GRAIN_FLOOR + GRAIN_RANGE * hash12(floor(uv * u.size / GRAIN_PX) + frameSeed);
    let opacity = BAR_OPACITY_MIN + BAR_OPACITY_RANGE * hash12(vec2f(band, 29.0) + frameSeed);
    color = mix(color, bar * grain, opacity);
  }

  // CRT lines and a flicker of the whole frame.
  let scan = 0.5 + 0.5 * cos(TAU * uv.y * u.size.y / SCAN_PX);
  color *= 1.0 - SCAN_DARKEN * peak * scan;
  color *= 1.0 + (hash12(frameSeed + 31.0) - FLASH_CENTER) * FLASH * peak;
  return vec4f(color, 1.0);
}
