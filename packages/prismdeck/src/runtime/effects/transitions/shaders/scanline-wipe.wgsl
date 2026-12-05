// scanline-wipe: a glowing scan line crosses the stage, slightly tilted, from the top (or
// from the bottom when the origin lies in the lower half). Ahead of it the page left is
// pulled toward the beam and lit in its colors; the beam is a white-hot line with sparks
// running along it in a halo of both slides' colors; behind it the page arriving is printed:
// smeared out of the beam, split into color channels and laced with CRT lines that fade as
// the line moves on.

// The line starts and ends this far outside the stage (stage heights), past its tilt.
const OVERSHOOT = 0.12;
// Share of the line's motion that is linear; the rest eases in and out.
const SWEEP_LINEAR = 0.15;
const SWEEP_EASED = 0.85;
// The effect fades in and out over this share of the progress at each end.
const FADE = 0.05;
// Tilt of the line, at most, by the seed (stage heights over the width).
const MAX_TILT = 0.08;
// Line: core and halo widths (stage heights) and gains.
const CORE_WIDTH = 0.0022;
const GLOW_WIDTH = 0.016;
const HALO_WIDTH = 0.09;
const CORE_GAIN = 1.4;
const GLOW_GAIN = 0.95;
const HALO_GAIN = 0.28;
// Share of both slides' colors in the white-hot core; the glow keeps GLOW_FLOOR without a
// spark and gains SPARK_GLOW with one.
const CORE_TINT = 0.25;
const GLOW_FLOOR = 0.7;
const SPARK_GLOW = 0.6;
// Ahead: the pull toward the beam and its reach.
const PULL = 0.018;
const PULL_REACH = 0.05;
const AHEAD_LIGHT_GAIN = 0.3;
// Behind: the smear out of the beam, the channel split and the CRT lines.
const SMEAR_REACH = 0.035;
const SMEAR = 0.7;
const SPLIT = 0.006;
const SPLIT_REACH = 0.05;
const SCAN_PX = 3.0;
const SCAN_REACH = 0.32;
const SCAN_DARKEN = 0.45;
// The CRT lines fade out from this progress on.
const SCAN_FADE_FROM = 0.7;
// Sparks along the line: cells in reference px and the share lit.
const SPARK_CELL_PX = 9.0;
const SPARK_SHARE = 0.18;
const SPARK_SPEED = 2.5;
// The line runs upward when the origin lies this far below the middle.
const UPWARD_MARGIN = 1e-3;

fn transition(uv: vec2f) -> vec4f {
  let t = u.progress;
  let upward = u.origin.y > 0.5 + UPWARD_MARGIN;
  let tilt = (u.seed - 0.5) * 2.0 * MAX_TILT;
  // Position across the sweep: 0 where the line starts, 1 where it ends.
  var across = select(uv.y, 1.0 - uv.y, upward);
  across += (uv.x - 0.5) * u.ratio * tilt;
  let sweep = SWEEP_LINEAR * t + SWEEP_EASED * easeInOutSine(t);
  let line = mix(-OVERSHOOT, 1.0 + OVERSHOOT, sweep);
  // Positive ahead of the line (not reached yet), negative behind it.
  let ahead = across - line;
  let direction = select(1.0, -1.0, upward);
  let fade = ends(FADE, FADE);
  let aheadColor = fromAccent(uv.x);
  let behindColor = toAccent(uv.x);

  var color: vec3f;
  if (ahead > 0.0) {
    // Pulled toward the beam and lit by it.
    let pull = exp(-ahead / PULL_REACH);
    let at = vec2f(uv.x, uv.y - direction * PULL * pull * fade);
    color = getFromColor(at).rgb + aheadColor * pull * AHEAD_LIGHT_GAIN * fade;
  } else {
    let behind = -ahead;
    // Smeared out of the beam: rows near it repeat the row under the line.
    let smear = SMEAR * exp(-behind / SMEAR_REACH) * fade;
    let at = vec2f(uv.x, uv.y + direction * behind * smear);
    let split = SPLIT * exp(-behind / SPLIT_REACH) * fade;
    color = vec3f(
      getToColor(at + vec2f(split, 0.0)).r,
      getToColor(at).g,
      getToColor(at - vec2f(split, 0.0)).b,
    );
    let scan = 0.5 + 0.5 * cos(TAU * uv.y * u.size.y / SCAN_PX);
    let lines = SCAN_DARKEN * exp(-behind / SCAN_REACH) * scan;
    color *= 1.0 - lines * fade * (1.0 - smoothstep(SCAN_FADE_FROM, 1.0, t));
  }

  // The beam: a white-hot core in a glow of the page it leaves and the page it brings.
  let distanceToLine = abs(ahead);
  let glowColor = select(behindColor, aheadColor, ahead > 0.0);
  let coreOffset = distanceToLine / CORE_WIDTH;
  let core = exp(-coreOffset * coreOffset);
  let glow = exp(-distanceToLine / GLOW_WIDTH);
  let halo = exp(-distanceToLine / HALO_WIDTH);
  let sparkCell = vec2f(
    floor(uv.x * u.size.x / SPARK_CELL_PX - t * SPARK_SPEED * u.size.x / SPARK_CELL_PX),
    0.0,
  );
  let spark = step(1.0 - SPARK_SHARE, hash12(sparkCell + seedOffset()));
  let beam = mix(WHITE, mix(aheadColor, behindColor, 0.5), CORE_TINT) * core * (CORE_GAIN + spark)
    + glowColor * (glow * GLOW_GAIN * (GLOW_FLOOR + SPARK_GLOW * spark) + halo * HALO_GAIN);
  color += beam * fade;
  return vec4f(color, 1.0);
}
