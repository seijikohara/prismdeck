// Bokeh: out-of-focus discs of light drift upward at three depths over a dim wash of the two
// accent colors. Far discs are small and crisp; near discs are large, soft and faint, and shift
// most toward the pointer (parallax). Each disc has a slightly brighter rim and a soft halo,
// like a lens highlight, and breathes in and out; a few are brighter.
//
// Motion periods: discs rise across the screen in 65-270 s (near ones faster), sway sideways
// every 16-26 s, and breathe every 12-21 s.

const LAYERS: i32 = 3;
const MAX_DISCS: i32 = 16;
// Discs per layer: this many fewer from one layer to the next nearer one.
const DISCS_FEWER_PER_LAYER: i32 = 4;
// Share of discs that glow brighter than the rest.
const BRIGHT_SHARE: f32 = 0.2;
// Distance from a disc's center, in radii, where its halo has faded out.
const HALO_REACH: f32 = 3.0;

@fragment
fn background(@builtin(position) position: vec4f) -> @location(0) vec4f {
  let frag = fragPosition(position);
  let p = (frag - 0.5 * frame.size) / frame.size.y;
  let halfWidth = 0.5 * frame.size.x / frame.size.y;
  let t = frame.time;
  let look = frame.pointer - 0.5;

  // A dim wash: color a from the upper left, color b from the lower right.
  var color = palette(0.0) * 0.12 * (1.0 - smoothstep(0.0, 1.3, length(p - vec2f(-0.7, 0.45))))
    + palette(0.5) * 0.12 * (1.0 - smoothstep(0.0, 1.3, length(p - vec2f(0.75, -0.5))));

  for (var layer = 0; layer < LAYERS; layer++) {
    let l = f32(layer);
    // 1/3 for the far layer, 1 for the near one.
    let depth = (l + 1.0) / f32(LAYERS);
    let count = MAX_DISCS - DISCS_FEWER_PER_LAYER * layer;
    let radius = mix(0.026, 0.12, depth * depth);
    let soft = radius * mix(0.12, 0.5, depth);
    let rise = mix(0.005, 0.0125, depth);
    let parallax = look * mix(0.015, 0.09, depth);
    let gain = mix(0.7, 0.5, depth);
    // Discs wrap around outside the screen, beyond the reach of the parallax.
    let margin = radius + 0.12;
    let span = 1.0 + 2.0 * margin;

    for (var k = 0; k < MAX_DISCS; k++) {
      if (k >= count) {
        break;
      }
      // Irrational steps decorrelate the hashes of neighboring discs.
      let id = vec2f(f32(k) * 12.9898 + l * 4.1414, l * 78.233 + f32(k) * 1.618) + 0.5;
      let h = vec4f(hash22(id), hash22(id.yx * 1.31 + 7.7));
      let y = fract(h.y + t * rise * (0.75 + 0.5 * h.z) / span) * span - 0.5 - margin;
      let x = (2.0 * h.x - 1.0) * (halfWidth + 0.5 * margin)
        + 0.045 * sin(TAU * (t / (16.0 + 10.0 * h.w) + h.z));
      let d = length(p - vec2f(x, y) - parallax);
      // Beyond this the halo is below 2 % of the disc: the rest of the work is skipped.
      if (d > HALO_REACH * radius) {
        continue;
      }

      let disc = 1.0 - smoothstep(radius - soft, radius, d);
      let rim = smoothstep(radius - 2.5 * soft, radius - 0.4 * soft, d) * disc;
      let halo = exp(-max(d - radius, 0.0) / (0.5 * radius)) * (1.0 - disc);
      let breathe = 0.5 + 0.5 * sin(TAU * (t / (12.0 + 9.0 * h.z) + h.x));
      let bright = select(1.0, 1.8, h.z < BRIGHT_SHARE);
      let light = disc * (0.75 + 0.25 * rim) + 0.18 * halo;
      color += palette(h.w + 0.13 * l) * light * (0.35 + 0.65 * breathe) * gain * bright;
    }
  }
  return emit(color, frag);
}
