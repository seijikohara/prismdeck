// Nebula: clouds of gas in the accent colors, warped twice so that they curl, with brighter
// cores, dark dust lanes and open black space between them. The clouds churn slowly and the
// whole field turns. Stars at three depths twinkle, each flaring once per period.
//
// Motion periods: the field turns once in 7 minutes, the gas churns over about a minute, the
// regions that hold gas drift over 5 minutes, the hue shifts over 80 s, and each star flares
// every 12-26 s. The pointer shifts the gas and the nearer star layers (parallax).

// Share of star cells that hold a star.
const STAR_DENSITY: f32 = 0.4;

// One layer of stars: at most one per square cell, `cells` cells across the height.
fn stars(frag: vec2f, cells: f32, seed: f32, shift: vec2f, t: f32) -> vec3f {
  let cellSize = frame.size.y / cells;
  let grid = (frag + shift * frame.size.y) / cellSize;
  let cell = floor(grid);
  let h = hash22(cell * 1.37 + seed);
  if (h.x > STAR_DENSITY) {
    return vec3f(0.0);
  }
  let center = 0.15 + 0.7 * hash22(cell * 0.73 + seed + 19.19);
  let d = length(fract(grid) - center) * cellSize;
  // At least 0.9 px wide at half resolution, so that a star does not shimmer between pixels.
  let sigma = max(0.9, frame.size.y / 700.0) * (0.75 + 0.6 * h.y);
  let core = exp(-0.5 * d * d / (sigma * sigma));
  let period = 12.0 + 14.0 * h.y;
  // The sixth power as products: a sine a hair below -1 would give pow() a negative base.
  let wave = 0.5 + 0.5 * sin(TAU * (t / period + h.x * 9.7));
  let wave2 = wave * wave;
  let flare = wave2 * wave2 * wave2;
  // Half white, so that stars read as points of light; white has unit luminance as well.
  let tint = mix(palette(3.0 * h.y), vec3f(1.0), 0.5);
  return tint * core * (0.3 + 1.8 * flare);
}

@fragment
fn background(@builtin(position) position: vec4f) -> @location(0) vec4f {
  let frag = fragPosition(position);
  let p = (frag - 0.5 * frame.size) / frame.size.y;
  let t = frame.time;
  let look = frame.pointer - 0.5;

  let angle = TAU * t / 420.0;
  let turn = mat2x2f(cos(angle), sin(angle), -sin(angle), cos(angle));
  let s = turn * (p + look * 0.03) * 1.5;

  // Two rounds of domain warping (q, then r) curl the gas. The offsets are those of the
  // warped fbm in Inigo Quilez's article "domain warping",
  // https://iquilezles.org/articles/warp/ (the page states no licence).
  let q = vec2f(
    fbm(s + vec2f(0.0, 0.018 * t)),
    fbm(s + vec2f(5.2, 1.3) - vec2f(0.015 * t, 0.0)),
  );
  let r = vec2f(
    fbm(s + 1.8 * q + vec2f(1.7, 9.2) + 0.012 * t),
    fbm(s + 1.8 * q + vec2f(8.3, 2.8) - 0.01 * t),
  );
  let gas = fbm(1.3 * s + 1.6 * r);
  // Large regions hold gas; the rest stays open space.
  let region = smoothstep(0.4, 0.68, fbm(0.42 * s + vec2f(-3.1, 7.4) + 0.003 * t));
  let density = smoothstep(0.42, 0.86, gas) * region;
  // Dust lanes cut darker filaments through the gas.
  let dust = 1.0 - 0.75 * smoothstep(0.52, 0.7, fbm(3.1 * s - 1.2 * r + vec2f(11.0, -4.0)));

  let hue = 0.8 * q.x + 0.7 * r.y + t / 80.0;
  var color = palette(hue) * density * dust * 1.5;
  // Hotter cores in the other color.
  color += palette(hue + 0.4) * pow(density, 2.5) * dust * 1.2;
  // A thin haze of the gas color around the clouds.
  color += palette(hue + 0.15) * 0.1 * region * smoothstep(0.3, 0.6, gas);

  color += stars(frag, 20.0, 3.1, look * 0.012, t);
  color += stars(frag, 31.0, 7.7, look * 0.022, t) * 0.75;
  color += stars(frag, 13.0, 1.3, look * 0.036, t) * 1.1;
  return emit(color, frag);
}
