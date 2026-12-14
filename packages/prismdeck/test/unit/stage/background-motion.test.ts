import { PRESETS } from '../../../src/config/presets.ts';
import type { AccentPair } from '../../../src/deck-data.ts';
import {
  accentUniforms,
  accentUniformsBlock,
  mixAccentUniforms,
} from '../../../src/runtime/stage/accent-uniforms.ts';
import {
  BackgroundMotion,
  CENTER,
  MAX_FRAME_STEP_MS,
  accentMixProgress,
  backgroundBufferSize,
  followPointer,
} from '../../../src/runtime/stage/background-motion.ts';
import { parseBackgroundVariant } from '../../../src/runtime/stage/background-variant.ts';
import {
  BACKGROUND_ACCENT_MIX_MS,
  BACKGROUND_STILL_TIME_MS,
} from '../../../src/runtime/stage/constants.ts';

const [first = '', second = '', third = ''] = PRESETS.neon.colors.spectrum;
const ONE: AccentPair = { a: first, b: second };
const TWO: AccentPair = { a: second, b: third };

test('the buffer is half the device resolution with the ratio capped at 2', () => {
  expect(backgroundBufferSize(1920, 1080, 3)).toEqual({ width: 1920, height: 1080 });
  expect(backgroundBufferSize(1920, 1080, 1)).toEqual({ width: 960, height: 540 });
  expect(backgroundBufferSize(1512, 982, 2)).toEqual({ width: 1512, height: 982 });
  expect(backgroundBufferSize(1001, 601, 1)).toEqual({ width: 501, height: 301 });
  expect(backgroundBufferSize(0, 0, 1)).toEqual({ width: 1, height: 1 });
  const kept = { width: 0, height: 0 };
  expect(backgroundBufferSize(1920, 1080, 1, kept)).toBe(kept);
  expect(kept).toEqual({ width: 960, height: 540 });
});

test('an unknown ?bg= value falls back', () => {
  expect(parseBackgroundVariant(new URLSearchParams('bg=x'), 'aurora')).toBe('aurora');
  expect(parseBackgroundVariant(new URLSearchParams(''), 'bokeh')).toBe('bokeh');
  expect(parseBackgroundVariant(new URLSearchParams('bg=nebula'), 'aurora')).toBe('nebula');
});

test('the accent blend eases from 0 to 1 over BACKGROUND_ACCENT_MIX_MS', () => {
  expect(accentMixProgress(-50)).toBe(0);
  expect(accentMixProgress(0)).toBe(0);
  expect(accentMixProgress(BACKGROUND_ACCENT_MIX_MS / 2)).toBeCloseTo(0.5, 12);
  expect(accentMixProgress(BACKGROUND_ACCENT_MIX_MS)).toBe(1);
  expect(accentMixProgress(BACKGROUND_ACCENT_MIX_MS * 3)).toBe(1);
  const quarter = accentMixProgress(BACKGROUND_ACCENT_MIX_MS / 4);
  expect(quarter).toBeGreaterThan(0);
  expect(quarter).toBeLessThan(0.25);
  expect(accentMixProgress((BACKGROUND_ACCENT_MIX_MS * 3) / 4)).toBeCloseTo(1 - quarter, 12);
});

test('the eased pointer follows its target at the rate of its time constant', () => {
  const corner = { x: 1, y: 0 };
  expect(followPointer(CENTER, corner, 0)).toEqual(CENTER);
  const short = followPointer(CENTER, corner, 16);
  const long = followPointer(CENTER, corner, 200);
  expect(short.x).toBeGreaterThan(CENTER.x);
  expect(long.x).toBeGreaterThan(short.x);
  expect(long.x).toBeLessThan(corner.x);
  expect(long.y).toBeLessThan(short.y);
  // One time constant covers 1 - 1/e of the way.
  expect(followPointer(CENTER, corner, 100, 100).x).toBeCloseTo(
    CENTER.x + (corner.x - CENTER.x) * (1 - Math.exp(-1)),
    12,
  );
});

test('the eased pointer is written into the object a frame keeps', () => {
  const kept = { x: CENTER.x, y: CENTER.y };
  const moved = followPointer(kept, { x: 1, y: 0 }, 100, 100, kept);
  expect(moved).toBe(kept);
  expect(kept).toEqual(followPointer(CENTER, { x: 1, y: 0 }, 100, 100));
});

test('the motion moves one pointer object frame by frame', () => {
  const motion = new BackgroundMotion();
  const pointer = motion.pointer;
  motion.pointTo({ x: 1, y: 0 });
  motion.advance(1000);
  motion.advance(1016);
  expect(motion.pointer).toBe(pointer);
  expect(pointer.x).toBeGreaterThan(CENTER.x);
  motion.hold();
  expect(motion.pointer).toBe(pointer);
  expect(pointer).toEqual(CENTER);
});

test('the motion starts still: still time, centered pointer, no colors', () => {
  const motion = new BackgroundMotion();
  expect(motion.timeMs).toBe(BACKGROUND_STILL_TIME_MS);
  expect(motion.pointer).toEqual(CENTER);
  expect(motion.accentAt(0)).toBeNull();
  expect(motion.target).toBeNull();
});

test('the motion shows the first colors at once and blends later ones from the screen', () => {
  const motion = new BackgroundMotion();
  expect(motion.recolor(ONE, false, 0, true)).toBe(true);
  expect(motion.accentAt(0)).toEqual(accentUniforms(ONE, false));
  expect(motion.recolor(ONE, false, 500, true)).toBe(false);
  motion.recolor(TWO, false, 1000, true);
  const from = accentUniforms(ONE, false);
  const to = accentUniforms(TWO, false);
  expect(motion.accentAt(1000 + BACKGROUND_ACCENT_MIX_MS / 2)).toEqual(
    mixAccentUniforms(from, to, accentMixProgress(BACKGROUND_ACCENT_MIX_MS / 2)),
  );
  expect(motion.accentAt(1000 + BACKGROUND_ACCENT_MIX_MS)).toEqual(to);
  expect(motion.target).toEqual(to);
  motion.recolor(ONE, true, 3000, false);
  expect(motion.accentAt(3000)).toEqual(accentUniforms(ONE, true));
});

test('the blend writes the colors between its ends into the block a frame keeps', () => {
  const motion = new BackgroundMotion();
  const block = accentUniformsBlock();
  expect(motion.accentAt(0, block)).toBeNull();
  motion.recolor(ONE, false, 0, true);
  const from = accentUniforms(ONE, false);
  expect(motion.accentAt(0, block)).toEqual(from);
  expect(motion.accentAt(0, block)).not.toBe(block);
  motion.recolor(TWO, false, 1000, true);
  const to = accentUniforms(TWO, false);
  for (const share of [0.25, 0.5, 0.75]) {
    const now = 1000 + BACKGROUND_ACCENT_MIX_MS * share;
    expect(motion.accentAt(now, block)).toBe(block);
    expect(block).toEqual(mixAccentUniforms(from, to, accentMixProgress(now - 1000)));
  }
  const end = motion.accentAt(1000 + BACKGROUND_ACCENT_MIX_MS, block);
  expect(end).not.toBe(block);
  expect(end).toEqual(to);
});

test('a blend cut short starts from a block of its own, which no frame writes over', () => {
  const motion = new BackgroundMotion();
  const block = accentUniformsBlock();
  motion.recolor(ONE, false, 0, true);
  motion.recolor(TWO, false, 1000, true);
  const half = 1000 + BACKGROUND_ACCENT_MIX_MS / 2;
  const onScreen = mixAccentUniforms(
    accentUniforms(ONE, false),
    accentUniforms(TWO, false),
    accentMixProgress(BACKGROUND_ACCENT_MIX_MS / 2),
  );
  expect(motion.accentAt(half, block)).toBe(block);
  // The blend to ONE again starts from the colors on screen, in a block the motion keeps.
  motion.recolor(ONE, true, half, true);
  const start = motion.accentAt(half, block);
  expect(start).not.toBe(block);
  expect(start).toEqual(onScreen);
  // A later frame writes the block it keeps; the blend's start stays as it was.
  motion.accentAt(half + BACKGROUND_ACCENT_MIX_MS / 4, block);
  expect(motion.accentAt(half, block)).toEqual(onScreen);
});

test('the motion advances by the frame step, capped, and restarts after a pause', () => {
  const motion = new BackgroundMotion();
  motion.pointTo({ x: 1, y: 0 });
  expect(motion.advance(1000)).toBe(0);
  expect(motion.advance(1016)).toBe(16);
  expect(motion.timeMs).toBe(BACKGROUND_STILL_TIME_MS + 16);
  expect(motion.pointer.x).toBeGreaterThan(CENTER.x);
  expect(motion.advance(5000)).toBe(MAX_FRAME_STEP_MS);
  expect(motion.pointerTarget).toEqual({ x: 1, y: 0 });
  motion.pause();
  expect(motion.advance(5080)).toBe(0);
});

test('a still frame holds the still time, the centered pointer and the finished blend', () => {
  const motion = new BackgroundMotion();
  motion.recolor(ONE, false, 0, true);
  motion.recolor(TWO, false, 10, true);
  motion.pointTo({ x: 0, y: 1 });
  motion.advance(10);
  motion.advance(60);
  motion.hold();
  expect(motion.timeMs).toBe(BACKGROUND_STILL_TIME_MS);
  expect(motion.pointer).toEqual(CENTER);
  expect(motion.accentAt(20)).toEqual(accentUniforms(TWO, false));
});
