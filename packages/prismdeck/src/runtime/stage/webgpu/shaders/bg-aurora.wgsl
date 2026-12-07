// Aurora: curtains of light in the two accent colors hang across the screen. Each curtain
// follows a curve bent by domain-warped noise, drifts sideways and breaks into fine vertical
// rays. The lower edge is crisp and one color; the glow rising from it fades into the other.
//
// Motion periods: the curves sway over 20-40 s, the curtains drift a screen width in
// 80-140 s, brighten and dim over 15-24 s, the rays change over 12-20 s, and the hue shifts
// over 75 s. The pointer moves the front curtain most (parallax).

const CURTAINS: i32 = 3;

@fragment
fn background(@builtin(position) position: vec4f) -> @location(0) vec4f {
  let frag = fragPosition(position);
  let uv = frag / frame.size;
  let aspect = frame.size.x / frame.size.y;
  let p = vec2f((uv.x - 0.5) * aspect, uv.y);
  let t = frame.time;
  var color = vec3f(0.0);

  for (var curtain = 0; curtain < CURTAINS; curtain++) {
    let c = f32(curtain);
    // 1 for the front curtain, less for the ones behind.
    let depth = 1.0 - 0.28 * c;
    let q = p + (frame.pointer - 0.5) * vec2f(0.08, 0.04) * depth;
    let flow = t * (0.012 - 0.002 * c);

    // Domain warp: the curve follows noise whose input is itself bent by noise. Two octaves
    // only, so the edge stays a smooth curve.
    let warp = fbm(vec2f(q.x * 0.55 + flow, 3.7 * c + t * 0.006));
    let bx = q.x * 0.9 + 1.8 * warp - flow;
    let bend = 0.7 * noise(vec2f(bx, 11.0 + 2.3 * c)) + 0.3 * noise(vec2f(2.1 * bx, 4.0 - c));
    let sway = sin(q.x * (1.1 + 0.3 * c) + TAU * t / (20.0 + 10.0 * c) + 1.7 * c);
    let edge = 0.62 - 0.17 * c + 0.07 * sway + 0.13 * bend;
    let d = q.y - edge;

    // The brightest line runs just above the lower edge; under it the light ends fast, above
    // it a dimmer glow rises and thins out with height. Squares are products: pow() is
    // undefined for a negative base, and d is negative below the edge.
    let lineOffset = (d - 0.008) / 0.016;
    let line = exp(-lineOffset * lineOffset);
    let fall = d / 0.02;
    var glow = exp(-d / (0.12 + 0.05 * c));
    if (d < 0.0) {
      glow = exp(-fall * fall);
    }

    // Fine vertical rays drift with the curtain and flicker slowly.
    let rx = q.x + 0.35 * warp;
    var rays = 0.55 * noise(vec2f(rx * 38.0 + 3.0 * c, t * 0.05 + 5.0 * c))
      + 0.45 * noise(vec2f(rx * 97.0 - 7.0 * c, t * 0.08 + q.y * 1.5));
    rays = 0.3 + 0.7 * smoothstep(-0.55, 0.65, rays);
    // Folds: brighter stretches where the curtain turns toward the viewer; between them the
    // curtain almost fades out.
    let fx = vec2f(rx * 2.3 - 1.5 * flow, 7.0 * c);
    let folds = smoothstep(-0.28, 0.4, 0.7 * noise(fx) + 0.3 * noise(2.0 * fx + 3.1));

    let breathe = 0.7 + 0.3 * sin(TAU * t / (15.0 + 4.5 * c) + 2.1 * c);
    let hue = 0.16 * q.x + 0.5 * warp + 0.29 * c + t / 75.0;
    let tint = mix(palette(hue), palette(hue + 0.5), smoothstep(0.0, 0.2, d));
    let light = line * (0.6 + 0.4 * rays) + 0.55 * glow * rays;
    let gain = (1.7 - 0.45 * c) * breathe * (0.12 + 0.88 * folds);
    color += tint * light * gain;
  }

  // A faint sky glow behind the curtains and light along the bottom edge.
  color += palette(t / 90.0 + 0.25) * 0.07 * exp(-abs(uv.y - 0.55) * 3.0);
  color += palette(t / 90.0 + 0.75) * 0.1 * exp(-uv.y * 6.0);
  // Calmer under the header.
  color *= 1.0 - 0.4 * smoothstep(0.82, 1.0, uv.y);
  return emit(color, frag);
}
