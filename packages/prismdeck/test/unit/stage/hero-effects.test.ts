import {
  GLYPH_FIELD_TEXELS_PER_U,
  GLYPH_WIDE_SIGMA_U,
  NEON_ENTRY_MS,
  SLAB_MAX_TILT_DEG,
  type SlabPose,
  glyphScale,
  neonFlicker,
  slabPose,
  slabTransform,
} from '../../../src/runtime/stage/hero-effects.ts';

/**
 * A slab box on a 1920×1080 CSS px stage, its frame unit, and where Chrome 158 places the
 * corners of the box under the CSS transform of `.slab-frame` (`perspective(110u)
 * rotateX(26deg) rotateZ(-3.5deg)` about `50% 0`).
 */
const SLAB_BOX = { x: 384, y: 601.515_625, width: 1152, height: 652.796_875 };
const UNIT_PX = 19.2;
const CHROME_CORNERS = [
  [380.847_161_890_857_93, 633.353_176_175_274_4],
  [1530.759_939_362_512_3, 570.139_453_491_321_3],
  [335.977_086_437_987_74, 1321.365_397_446_780_7],
  [1664.975_779_844_098, 1236.831_413_752_756],
] as const;
const REST: SlabPose = { x: 0, y: 0 };
/** Corner positions agree with Chrome to this many decimals of a CSS px. */
const CORNER_DIGITS = 2;

/** Where the column-major `matrix` puts the local point (x, y), after the perspective divide. */
function project(matrix: Float32Array, x: number, y: number): [number, number] {
  const at = (index: number): number => matrix[index] ?? 0;
  const w = at(3) * x + at(7) * y + at(15);
  return [(at(0) * x + at(4) * y + at(12)) / w, (at(1) * x + at(5) * y + at(13)) / w];
}

function corners(pose: SlabPose = REST): [number, number][] {
  const matrix = new Float32Array(16);
  slabTransform(SLAB_BOX, UNIT_PX, pose, matrix, 0);
  const { width, height } = SLAB_BOX;
  return [
    [0, 0],
    [width, 0],
    [0, height],
    [width, height],
  ].map(([x = 0, y = 0]) => project(matrix, x, y));
}

test('the slab transform puts the slab where the CSS transform of .slab-frame does', () => {
  const projected = corners();
  CHROME_CORNERS.forEach(([x, y], index) => {
    expect(projected[index]?.[0]).toBeCloseTo(x, CORNER_DIGITS);
    expect(projected[index]?.[1]).toBeCloseTo(y, CORNER_DIGITS);
  });
});

test('the slab transform writes in place at the given offset', () => {
  const block = new Float32Array(20).fill(7);
  slabTransform(SLAB_BOX, UNIT_PX, REST, block, 4);
  const alone = new Float32Array(16);
  slabTransform(SLAB_BOX, UNIT_PX, REST, alone, 0);
  expect([...block.subarray(0, 4)]).toEqual([7, 7, 7, 7]);
  expect([...block.subarray(4)]).toEqual([...alone]);
});

test('the slab transform keeps its output for a known pose', () => {
  const matrix = new Float32Array(16);
  slabTransform(SLAB_BOX, UNIT_PX, { x: 3, y: -5 }, matrix, 0);
  expect([...matrix]).toEqual([
    0.973_205_208_778_381_3, -0.108_809_858_560_562_13, 0.046_489_030_122_756_96,
    -0.000_022_011_850_887_793_116, -0.161_256_030_201_911_93, 0.731_263_041_496_276_9,
    0.488_558_977_842_330_93, -0.000_231_325_262_575_410_3, -0.483_197_331_428_527_83,
    -0.731_116_056_442_260_7, 0.871_291_518_211_364_7, -0.000_412_543_333_368_375_9,
    399.433_807_373_046_9, 664.190_124_511_718_8, -26.777_681_350_708_008, 1.012_678_861_618_042,
  ]);
});

test('repeated slab transforms overwrite the same output buffer', () => {
  const reused = new Float32Array(16);
  slabTransform(SLAB_BOX, UNIT_PX, { x: 3, y: -5 }, reused, 0);
  slabTransform(SLAB_BOX, UNIT_PX, REST, reused, 0);
  const fresh = new Float32Array(16);
  slabTransform(SLAB_BOX, UNIT_PX, REST, fresh, 0);
  expect([...reused]).toEqual([...fresh]);
});

test('a pose toward the right turns the face right: the right edge recedes', () => {
  const [, topRight, , bottomRight] = corners({ x: 0, y: 8 });
  const [, restTopRight, , restBottomRight] = corners();
  const height = (bottomRight?.[1] ?? 0) - (topRight?.[1] ?? 0);
  const restHeight = (restBottomRight?.[1] ?? 0) - (restTopRight?.[1] ?? 0);
  expect(height).toBeLessThan(restHeight);
});

test('the slab turns at most 6 and 9 degrees toward the pointer', () => {
  expect(slabPose({ x: 1, y: 0 })).toEqual({ x: 6, y: 9 });
  expect(slabPose({ x: 0, y: 1 })).toEqual({ x: -SLAB_MAX_TILT_DEG.x, y: -SLAB_MAX_TILT_DEG.y });
  expect(slabPose({ x: 0.5, y: 0.5 })).toEqual({ x: 0, y: 0 });
  expect(slabPose({ x: 3, y: -2 })).toEqual(slabPose({ x: 1, y: 0 }));
});

test('the slab pose is written into the object a frame keeps', () => {
  const kept = { x: 0, y: 0 };
  expect(slabPose({ x: 1, y: 0 }, kept)).toBe(kept);
  expect(kept).toEqual({ x: 6, y: 9 });
  expect(slabPose({ x: 0.5, y: 0.5 }, kept)).toBe(kept);
  expect(kept).toEqual({ x: 0, y: 0 });
});

test('the glyph flicker runs linearly between its keys', () => {
  expect(neonFlicker(50)).toBe(0);
  expect(neonFlicker(95)).toBeCloseTo(0.45, 12);
  expect(neonFlicker(100)).toBeCloseTo(0.9, 12);
  expect(neonFlicker(155)).toBeCloseTo(0.51, 12);
  expect(neonFlicker(495)).toBeCloseTo(0.75, 12);
});

test('the glyph flicker settles to 1', () => {
  expect(neonFlicker(10_000)).toBe(1);
  expect(neonFlicker(NEON_ENTRY_MS)).toBe(1);
  expect(neonFlicker(0)).toBe(0);
  expect(neonFlicker(-5)).toBe(0);
});

test('the glyph flicker stays in 0..1 and drops at least twice after lighting', () => {
  const sampleMs = 5;
  let drops = 0;
  let lit = false;
  for (let ms = 0; ms <= NEON_ENTRY_MS; ms += sampleMs) {
    const level = neonFlicker(ms);
    expect(level).toBeGreaterThanOrEqual(0);
    expect(level).toBeLessThanOrEqual(1);
    if (level > 0.8) {
      lit = true;
    } else if (lit && level < 0.4) {
      drops += 1;
      lit = false;
    }
  }
  expect(drops).toBeGreaterThanOrEqual(2);
});

test('the glyph field covers the glyph and its glow at a fixed density per frame unit', () => {
  const scale = glyphScale(800, 600, 10);
  const margin = 3 * GLYPH_WIDE_SIGMA_U * 10;
  expect(scale.fieldBox).toEqual({
    x: -margin,
    y: -margin,
    width: 800 + 2 * margin,
    height: 600 + 2 * margin,
  });
  expect(scale.fieldWidth).toBe(Math.ceil(((800 + 2 * margin) / 10) * GLYPH_FIELD_TEXELS_PER_U));
  expect(scale.fieldHeight).toBe(Math.ceil(((600 + 2 * margin) / 10) * GLYPH_FIELD_TEXELS_PER_U));
  // Twice the unit, the same texels: the field resolution follows the frame unit.
  const double = glyphScale(1600, 1200, 20);
  expect([double.fieldWidth, double.fieldHeight]).toEqual([scale.fieldWidth, scale.fieldHeight]);
});
