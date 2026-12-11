/**
 * The hero effects of the canvas mode, drawn from the hero element's own snapshot:
 *
 * - Keynote slab: the slab's snapshot on a quad tilted in perspective as the CSS transform of
 *   `.slab-frame` tilts it, turning toward the pointer, with a neon rim in the slide gradient
 *   and a bloom.
 * - Monolith glyph: the glyph's snapshot is a filled character; a distance field built from
 *   its alpha once per upload turns its outline into a neon tube in the slide gradient that
 *   flickers when the slide enters.
 *
 * This module holds their geometry, motion and frames, free of any graphics API; the backend
 * draws them (`PassRecorder.slab` and `PassRecorder.glyph`, `webgpu/hero.ts`). Frames animate
 * uniforms alone; the snapshots change on `paint` events only.
 */
import type { Box, CssSize } from './backend.ts';
import type { PointerPosition } from './background-motion.ts';
import type { Vec3 } from './color.ts';
import { clamp01 } from './space/math.ts';

/** Radians per degree. */
const DEGREE = Math.PI / 180;

/** Extra rotation of the slab toward the pointer, in degrees, on top of its rest pose. */
export interface SlabPose {
  /** About the horizontal axis; positive turns the face up. */
  readonly x: number;
  /** About the vertical axis; positive turns the face right. */
  readonly y: number;
}

/** The two accent colors of an effect, sRGB-encoded 0..1, blended as CSS blends them. */
export interface EffectColors {
  readonly a: Vec3;
  readonly b: Vec3;
}

// ---------- Keynote slab ----------

/**
 * The rest pose of the slab, as `.slab-frame` sets it:
 * `perspective(110u) rotateX(26deg) rotateZ(-3.5deg)` about `50% 0`.
 */
const SLAB_PERSPECTIVE_U = 110;
const SLAB_REST_TILT_X_DEG = 26;
const SLAB_REST_TILT_Z_DEG = -3.5;

/** The largest extra tilt toward the pointer, per axis, in degrees. */
export const SLAB_MAX_TILT_DEG = { x: 6, y: 9 } as const;

/** Corner radius of `.slab`, in u. */
export const SLAB_RADIUS_U = 2.4;
/** Half width of the rim's hot line, in u. */
export const SLAB_RIM_WIDTH_U = 0.2;
/** Reach of the bloom, in u: the blur of the static display's `.slab-glow`. */
export const SLAB_GLOW_U = 3.4;
/** The quad grows past the slab by this many bloom reaches, where the bloom has faded. */
export const SLAB_QUAD_MARGIN_GLOWS = 3.5;

/** Floats of one column of a 4×4 matrix. */
const COLUMN_FLOATS = 4;

/**
 * Writes at `at` the column of T(origin) · P that holds the rotated axis (x, y, z): the
 * perspective turns depth z into w = 1 − z / d, and the origin (ox, oy) then moves by w.
 * `inverseDistance` is 1 / d. Scalars, not objects, so the per-frame path allocates nothing.
 */
function writeColumn(
  out: Float32Array,
  at: number,
  x: number,
  y: number,
  z: number,
  ox: number,
  oy: number,
  inverseDistance: number,
): void {
  out[at] = x - ox * z * inverseDistance;
  out[at + 1] = y - oy * z * inverseDistance;
  out[at + 2] = z;
  out[at + 3] = -z * inverseDistance;
}

/**
 * Writes into `out` from `offset` the column-major 4×4 matrix that maps slab-local CSS px
 * (origin at the top-left corner of `box`) to canvas CSS px: the rest pose plus `pose`, about
 * the top center of `box`, under `perspective(SLAB_PERSPECTIVE_U × unitPx)`. `unitPx` is the
 * frame unit u in CSS px. The matrix is T(origin) · P · Rx · Ry · Rz · T(−width / 2, 0), each
 * factor the matrix of the CSS function of the same name.
 */
export function slabTransform(
  box: Box,
  unitPx: number,
  pose: SlabPose,
  out: Float32Array,
  offset: number,
): void {
  const ax = (SLAB_REST_TILT_X_DEG + pose.x) * DEGREE;
  const ay = pose.y * DEGREE;
  const az = SLAB_REST_TILT_Z_DEG * DEGREE;
  const cx = Math.cos(ax);
  const sx = Math.sin(ax);
  const cy = Math.cos(ay);
  const sy = Math.sin(ay);
  const cz = Math.cos(az);
  const sz = Math.sin(az);
  // The origin of the transform: the top center of `box`.
  const ox = box.x + box.width / 2;
  const oy = box.y;
  const inverseDistance = 1 / (SLAB_PERSPECTIVE_U * unitPx);
  // The columns of Rx · Ry · Rz.
  writeColumn(
    out,
    offset,
    cy * cz,
    cx * sz + sx * sy * cz,
    sx * sz - cx * sy * cz,
    ox,
    oy,
    inverseDistance,
  );
  writeColumn(
    out,
    offset + COLUMN_FLOATS,
    -cy * sz,
    cx * cz - sx * sy * sz,
    sx * cz + cx * sy * sz,
    ox,
    oy,
    inverseDistance,
  );
  writeColumn(out, offset + 2 * COLUMN_FLOATS, sy, -sx * cy, cx * cy, ox, oy, inverseDistance);
  // The last column: the origin, less half the width along the first column.
  const half = box.width / 2;
  const last = offset + 3 * COLUMN_FLOATS;
  out[last] = ox - half * (out[offset] ?? 0);
  out[last + 1] = oy - half * (out[offset + 1] ?? 0);
  out[last + 2] = -half * (out[offset + 2] ?? 0);
  out[last + 3] = 1 - half * (out[offset + 3] ?? 0);
}

/** A slab pose that slabPose writes into. */
export interface MutableSlabPose {
  x: number;
  y: number;
}

/**
 * The tilt toward `pointer`: the face turns to the pointer, up to SLAB_MAX_TILT_DEG. Written
 * into `out` and returned, so a frame that keeps `out` allocates nothing; a new object without
 * it.
 */
export function slabPose(
  pointer: PointerPosition,
  out: MutableSlabPose = { x: 0, y: 0 },
): SlabPose {
  out.x = (0.5 - clamp01(pointer.y)) * 2 * SLAB_MAX_TILT_DEG.x;
  out.y = (clamp01(pointer.x) - 0.5) * 2 * SLAB_MAX_TILT_DEG.y;
  return out;
}

/** One frame of the keynote slab. */
export interface SlabFrame {
  /** The slab element (`.slab-frame`), whose snapshot the backend's store holds. */
  readonly element: Element;
  /** The slab's layout box in canvas CSS px, untransformed. */
  readonly box: Box;
  /** The frame unit u in CSS px. */
  readonly unitPx: number;
  readonly pose: SlabPose;
  /** The pointer's offset from the center of the stage, −1..1 per axis; it lights the rim. */
  readonly light: { readonly x: number; readonly y: number };
  readonly colors: EffectColors;
  /** Animation time of the rim's sweep. */
  readonly timeMs: number;
  /** The size of the pass's target in CSS px. */
  readonly canvas: CssSize;
}

// ---------- Monolith glyph ----------

/**
 * The neon tube in u: 0.48u wide with a 0.14u white-hot core. Its glow blurs by 0.44u and
 * 1.4u, near the 0.4u and 1.6u glows of the static display's glyph.
 */
export const GLYPH_TUBE_RADIUS_U = 0.24;
export const GLYPH_CORE_RADIUS_U = 0.07;
export const GLYPH_NEAR_SIGMA_U = 0.44;
export const GLYPH_WIDE_SIGMA_U = 1.4;
/** The field reaches this many wide blurs past the glyph's box, where the glow has faded. */
const GLYPH_FIELD_MARGIN_SIGMAS = 3;
/** The field's resolution in texels per u, whatever the stage's size. */
export const GLYPH_FIELD_TEXELS_PER_U = 11;
/** Glyphs whose fields stay built: a move draws the departing and the arriving glyph. */
export const GLYPH_FIELDS_KEPT = 2;

/** Neon entry flicker: [time in ms, brightness] keys, linear in between. */
const NEON_ENTRY_KEYS: readonly (readonly [number, number])[] = [
  [0, 0],
  [90, 0],
  [100, 0.9],
  [150, 0.9],
  [160, 0.12],
  [230, 0.12],
  [240, 1],
  [290, 1],
  [300, 0.3],
  [360, 0.3],
  [370, 0.85],
  [400, 0.85],
  [410, 0.5],
  [450, 0.5],
  [540, 1],
];

/** Length of the entry flicker; the tube stays fully lit afterwards. */
export const NEON_ENTRY_MS: number = NEON_ENTRY_KEYS.at(-1)?.[0] ?? 0;

/** Brightness (0..1) of the neon tube `msSinceEntry` after its slide entered. */
export function neonFlicker(msSinceEntry: number): number {
  if (msSinceEntry <= 0) {
    return 0;
  }
  if (msSinceEntry >= NEON_ENTRY_MS) {
    return 1;
  }
  // A plain search, not findIndex with a closure: a frame of the flicker allocates nothing.
  let next = 0;
  while (next < NEON_ENTRY_KEYS.length && (NEON_ENTRY_KEYS[next]?.[0] ?? 0) <= msSinceEntry) {
    next += 1;
  }
  const fromKey = NEON_ENTRY_KEYS[next - 1];
  const toKey = NEON_ENTRY_KEYS[next];
  const fromMs = fromKey?.[0] ?? 0;
  const from = fromKey?.[1] ?? 0;
  const toMs = toKey?.[0] ?? NEON_ENTRY_MS;
  const to = toKey?.[1] ?? 1;
  return from + ((to - from) * (msSinceEntry - fromMs)) / (toMs - fromMs);
}

/** The distance field of a glyph: its box in glyph-local CSS px, and its size in texels. */
export interface GlyphScale {
  readonly fieldBox: Box;
  readonly fieldWidth: number;
  readonly fieldHeight: number;
}

/** The field of a glyph `width` × `height` CSS px on a stage whose frame unit is `unitPx`. */
export function glyphScale(width: number, height: number, unitPx: number): GlyphScale {
  const margin = GLYPH_FIELD_MARGIN_SIGMAS * GLYPH_WIDE_SIGMA_U * unitPx;
  const fieldBox = {
    x: -margin,
    y: -margin,
    width: width + 2 * margin,
    height: height + 2 * margin,
  };
  const texelsPerPx = GLYPH_FIELD_TEXELS_PER_U / unitPx;
  return {
    fieldBox,
    fieldWidth: Math.max(1, Math.ceil(fieldBox.width * texelsPerPx)),
    fieldHeight: Math.max(1, Math.ceil(fieldBox.height * texelsPerPx)),
  };
}

/** One frame of the monolith glyph. */
export interface GlyphFrame {
  /** The glyph element (`.glyph`), whose snapshot the backend's store holds. */
  readonly element: Element;
  /** The glyph's layout box in canvas CSS px. */
  readonly box: Box;
  /** The frame unit u in CSS px. */
  readonly unitPx: number;
  readonly colors: EffectColors;
  /** Brightness 0..1 (`neonFlicker`). */
  readonly level: number;
  /** The size of the pass's target in CSS px. */
  readonly canvas: CssSize;
}
