// page-curl: the page left peels off from the corner nearest u.origin and rolls over a
// cylinder toward the opposite corner, like a sheet being turned. The underside is glossy
// black with a neon light that runs along the roll in the colors of the slide left; the
// sheet's edge glows; the curl casts a shadow on the page arriving underneath, lit faintly by
// that page's colors.
//
// Geometry, in stage heights along the curl direction D (s, from the first point of the page
// the curl reaches) and across it (w): the roll's axis lies on the page at s = f with radius
// r. Paper that started at s0 < f has been lifted: an arc length a = f - s0 below PI * r lies
// on the cylinder (angle a / r from its foot), the rest lies flipped on top, face down, at
// s = f + (a - PI * r). Seen from above, the upper half of the cylinder and the flipped part
// show the underside; the lower half shows the face, curving away.

// Share of the roll's motion that is linear; the rest eases in and out.
const FOLD_LINEAR = 0.25;
const FOLD_EASED = 0.75;
// The effect fades in and out over this share of the progress at each end.
const FADE = 0.05;
const RADIUS_START = 0.05;
const RADIUS_END = 0.17;
// Turn of the curl direction away from the diagonal, at most, by the seed (radians).
const DIRECTION_JITTER = 0.22;
// Shadow of the curl on the page arriving: reach (stage heights) and depth.
const SHADOW_REACH = 0.16;
const SHADOW_DEPTH = 0.7;
// The shadow falls off over this share of SHADOW_REACH, so it is gone a reach away.
const SHADOW_FALLOFF = 0.5;
// Shadow of the flipped sheet on the face still lying flat.
const SHEET_SHADOW_REACH = 0.035;
const SHEET_SHADOW_DEPTH = 0.45;
// Underside: base level, show-through of the printed side, the highlight on the roll and the
// light running along it.
const UNDERSIDE_LEVEL = 0.018;
const SHOW_THROUGH = 0.1;
const HIGHLIGHT_ANGLE = 2.7;
const HIGHLIGHT_WIDTH = 0.2;
const HIGHLIGHT_GAIN = 1.45;
// Sheen of the underside where it faces up.
const SHEEN_GAIN = 0.25;
const RUNNER_WIDTH = 0.09;
const RUNNER_SPEED = 1.6;
const RUNNER_GAIN = 1.2;
// How white the running light and the glowing edge are.
const RUNNER_WHITE = 0.6;
const EDGE_WHITE = 0.35;
// The face curving away keeps FACE_SHADE_FLOOR of its light where it is edge-on.
const FACE_SHADE_FLOOR = 0.3;
const FACE_SHADE_RANGE = 0.7;
const REFLECTION_REACH = 0.3;
const REFLECTION_GAIN = 0.32;
// The sheet's glowing edge, in stage heights.
const EDGE_WIDTH = 0.0035;
const EDGE_GAIN = 1.3;
// Light the roll throws on the page arriving.
const BOUNCE_REACH = 0.06;
const BOUNCE_GAIN = 0.28;
// Start values of the page's extent, beyond any stage.
const FAR = 1e6;

fn turn(v: vec2f, angle: f32) -> vec2f {
  let c = cos(angle);
  let s = sin(angle);
  return vec2f(c * v.x - s * v.y, s * v.x + c * v.y);
}

// How far `uv` lies outside the stage, in stage heights (0 inside).
fn outsideStage(uv: vec2f) -> f32 {
  let over = max(-uv, uv - 1.0) * aspect();
  return max(max(over.x, over.y), 0.0);
}

// Distance from the sheet's edge, in stage heights, of the point at `s0` and `uv0`.
fn edgeDistance(s0: f32, uv0: vec2f, extent: vec2f) -> f32 {
  return min(s0, min(min(uv0.x, 1.0 - uv0.x) * extent.x, min(uv0.y, 1.0 - uv0.y)));
}

// exp(-x * x), written as a product: pow() is undefined for a negative base.
fn gaussian(x: f32) -> f32 {
  return exp(-x * x);
}

fn transition(uv: vec2f) -> vec4f {
  let t = u.progress;
  let extent = aspect();
  let corner = vec2f(select(extent.x, 0.0, u.origin.x < 0.5), select(1.0, 0.0, u.origin.y < 0.5));
  let direction = turn(normalize(extent - 2.0 * corner), (u.seed - 0.5) * 2.0 * DIRECTION_JITTER);
  let across = vec2f(-direction.y, direction.x);

  // The page's extent along and across the curl, from its four corners.
  var sMin = FAR;
  var sMax = -FAR;
  var wMin = FAR;
  var wMax = -FAR;
  for (var i = 0; i < 4; i++) {
    let c = vec2f(f32(i & 1), f32(i >> 1u)) * extent - corner;
    sMin = min(sMin, dot(c, direction));
    sMax = max(sMax, dot(c, direction));
    wMin = min(wMin, dot(c, across));
    wMax = max(wMax, dot(c, across));
  }
  let radius = mix(RADIUS_START, RADIUS_END, t);
  let finish = sMax - sMin + RADIUS_END + SHADOW_REACH;
  // The corner lifts slowly, the roll crosses the page and leaves it at about 0.85.
  let fold = finish * (FOLD_LINEAR * t + FOLD_EASED * easeInOutSine(t));

  let rel = uv * extent - corner;
  let s = dot(rel, direction) - sMin;
  let w = dot(rel, across);
  let hue = (w - wMin) / (wMax - wMin);
  let light = fromAccent(hue);
  let runner = mix(wMin, wMax, fract(t * RUNNER_SPEED + u.seed));
  let running = gaussian((w - runner) / RUNNER_WIDTH);
  let fade = ends(FADE, FADE);

  // Upper half of the roll: the underside.
  if (s >= fold - radius && s <= fold) {
    let lean = asin(clamp((fold - s) / radius, 0.0, 1.0));
    let angle = PI - lean;
    let s0 = fold - radius * angle;
    let uv0 = (corner + direction * (s0 + sMin) + across * w) / extent;
    if (s0 >= 0.0 && insideStage(uv0)) {
      let facing = -cos(angle);
      let highlight = gaussian((angle - HIGHLIGHT_ANGLE) / HIGHLIGHT_WIDTH);
      var color = vec3f(UNDERSIDE_LEVEL) + getFromColor(uv0).rgb * SHOW_THROUGH * facing;
      color += light * (SHEEN_GAIN * facing * facing + HIGHLIGHT_GAIN * highlight) * fade;
      color += mix(light, WHITE, RUNNER_WHITE) * highlight * running * RUNNER_GAIN * fade;
      let edge = edgeDistance(s0, uv0, extent);
      color += mix(light, WHITE, EDGE_WHITE) * exp(-edge / EDGE_WIDTH) * EDGE_GAIN * fade;
      return vec4f(color, 1.0);
    }
    // Lower half: the face, curving away from the viewer.
    let s1 = fold - radius * lean;
    let uv1 = (corner + direction * (s1 + sMin) + across * w) / extent;
    if (s1 >= 0.0 && insideStage(uv1)) {
      let shade = FACE_SHADE_FLOOR + FACE_SHADE_RANGE * cos(lean);
      var color = getFromColor(uv1).rgb * shade;
      let edge = edgeDistance(s1, uv1, extent);
      color += mix(light, WHITE, EDGE_WHITE) * exp(-edge / EDGE_WIDTH) * EDGE_GAIN * fade;
      return vec4f(color, 1.0);
    }
  }

  // The flipped part, lying face down past the fold.
  if (s > fold) {
    let s0 = 2.0 * fold - s - PI * radius;
    let uv0 = (corner + direction * (s0 + sMin) + across * w) / extent;
    if (s0 >= 0.0 && insideStage(uv0)) {
      var color = vec3f(UNDERSIDE_LEVEL) + getFromColor(uv0).rgb * SHOW_THROUGH;
      let reflection = exp(-(s - fold) / REFLECTION_REACH);
      color += light * reflection * REFLECTION_GAIN * fade;
      let edge = edgeDistance(s0, uv0, extent);
      color += mix(light, WHITE, EDGE_WHITE) * exp(-edge / EDGE_WIDTH) * EDGE_GAIN * fade;
      return vec4f(color, 1.0);
    }
    // The face still lying flat, under the flipped sheet's shadow.
    let gap = max(-s0, outsideStage(uv0));
    let shadow = select(0.0, SHEET_SHADOW_DEPTH * exp(-gap / SHEET_SHADOW_REACH), fold > PI * radius);
    return vec4f(getFromColor(uv).rgb * (1.0 - shadow * fade), 1.0);
  }

  // Uncovered: the page arriving in the curl's shadow and its bounced light.
  let behind = max(fold - radius - s, 0.0);
  let shadow = SHADOW_DEPTH * exp(-behind / (SHADOW_FALLOFF * SHADOW_REACH));
  var color = getToColor(uv).rgb * (1.0 - shadow * fade);
  color += toAccent(hue) * exp(-behind / BOUNCE_REACH) * BOUNCE_GAIN * fade;
  return vec4f(color, 1.0);
}
