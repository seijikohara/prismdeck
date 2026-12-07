// @vitest-environment happy-dom
import { fakeCanvas, fakeGpu, stubGpuGlobals } from '../../fakes/gpu.ts';
import { DRAWABLE } from '../../../src/runtime/detect.ts';
import {
  GLYPH_CORE_RADIUS_U,
  GLYPH_FIELD_TEXELS_PER_U,
  GLYPH_NEAR_SIGMA_U,
  GLYPH_TUBE_RADIUS_U,
  GLYPH_WIDE_SIGMA_U,
  type GlyphFrame,
  SLAB_GLOW_U,
  SLAB_QUAD_MARGIN_GLOWS,
  SLAB_RADIUS_U,
  SLAB_RIM_WIDTH_U,
  type SlabFrame,
  glyphScale,
  slabPose,
  slabTransform,
} from '../../../src/runtime/stage/hero-effects.ts';
import {
  FIELD_UNIFORM_BYTES,
  GLYPH_FIELD_KEY,
  GLYPH_UNIFORM_BYTES,
  HeroPass,
  SLAB_UNIFORM_BYTES,
  glyphKey,
  slabKey,
} from '../../../src/runtime/stage/webgpu/hero.ts';
import { PipelineCache } from '../../../src/runtime/stage/webgpu/pipelines.ts';
import { gpuElementTextures } from '../../../src/runtime/stage/webgpu/textures.ts';
import { UniformRing } from '../../../src/runtime/stage/webgpu/uniforms.ts';

const FORMAT: GPUTextureFormat = 'bgra8unorm';
const CANVAS = { width: 1920, height: 1080 };
const COLORS = { a: [0.1, 0.2, 0.3], b: [0.4, 0.5, 0.6] } as const;
const UNIFORM_BYTES = 1 << 16;
const UNIT_PX = 10;
/** The snapshot size the fake canvas reports for every element, in canvas grid px. */
const SNAPSHOT = { width: 900.5, height: 300 };
const SLAB_BOX = { x: 500, y: 600, width: 900, height: 300 };
const GLYPH_BOX = { x: 1100, y: 400, width: 800, height: 800 };
const FLOATS = Float32Array.BYTES_PER_ELEMENT;
const FIELD_PASS = 'render prismdeck glyph field';

beforeEach(() => {
  stubGpuGlobals();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

/** A HeroPass on a fake device, its pipelines built unless `built` is false. */
async function heroOn(options: { readonly built?: boolean }) {
  const { gpu, calls } = fakeGpu();
  const { device } = gpu;
  const canvas = fakeCanvas(gpu.context, { ...SNAPSHOT });
  const retired: string[] = [];
  const store = gpuElementTextures(
    canvas,
    () => device,
    (texture) => {
      retired.push(texture.label);
    },
    () => undefined,
  );
  const pipelines = new PipelineCache(device);
  const uniforms = new UniformRing(device, UNIFORM_BYTES);
  const hero = new HeroPass(device, pipelines, uniforms, store, (texture) => {
    retired.push(texture.label);
  });
  if (options.built !== false) {
    await Promise.all(
      [slabKey(FORMAT), glyphKey(FORMAT), GLYPH_FIELD_KEY].map((key) => pipelines.build(key)),
    );
  }
  /** Records a pass into the canvas with `draw`, as a frame of the backend does. */
  const inPass = (draw: (pass: GPURenderPassEncoder) => void): void => {
    const encoder = device.createCommandEncoder({ label: 'frame' });
    const pass = encoder.beginRenderPass({
      label: 'canvas',
      colorAttachments: [
        { view: gpu.context.getCurrentTexture().createView(), loadOp: 'load', storeOp: 'store' },
      ],
    });
    draw(pass);
    pass.end();
  };
  const frameWrites = () => calls.writes.filter(({ buffer }) => buffer === 'prismdeck uniforms');
  return { hero, store, calls, retired, inPass, frameWrites };
}

/** The float whose bits are the u32 `index`, as a block that holds a u32 reads back. */
function passBits(index: number): number {
  return new Float32Array(new Uint32Array([index]).buffer)[0] ?? Number.NaN;
}

function drawable(): HTMLElement {
  const element = document.createElement('div');
  element.setAttribute(DRAWABLE, '');
  return element;
}

function slabFrame(element: Element): SlabFrame {
  return {
    element,
    box: SLAB_BOX,
    unitPx: UNIT_PX,
    pose: slabPose({ x: 0.75, y: 0.5 }),
    light: { x: 0.5, y: 0 },
    colors: COLORS,
    timeMs: 2500,
    canvas: CANVAS,
  };
}

function glyphFrame(element: Element, box = GLYPH_BOX): GlyphFrame {
  return { element, box, unitPx: UNIT_PX, colors: COLORS, level: 0.5, canvas: CANVAS };
}

test('the slab blends over its target, the glyph adds light, the field replaces', () => {
  expect(slabKey(FORMAT)).toMatchObject({ blend: 'over', format: FORMAT, depth: null });
  expect(glyphKey(FORMAT)).toMatchObject({ blend: 'additive', format: FORMAT, depth: null });
  expect(GLYPH_FIELD_KEY).toMatchObject({ blend: 'replace', format: 'rgba8unorm', depth: null });
  for (const { program } of [slabKey(FORMAT), glyphKey(FORMAT)]) {
    expect(program.code).toContain('fn quadVertex(');
    expect(program.topology).toBe('triangle-strip');
  }
  expect(GLYPH_FIELD_KEY.program.code).toContain('@vertex\nfn fullscreen(');
});

test('the slab writes its block to the ring and draws the quad with its snapshot', async () => {
  const { hero, store, calls, inPass, frameWrites } = await heroOn({});
  const slab = drawable();
  store.upload(slab, { mipmaps: false });
  const frame = slabFrame(slab);
  const start = calls.log.length;
  inPass((pass) => {
    expect(hero.slab(pass, FORMAT, frame)).toBe(true);
  });
  expect(calls.log.slice(start).filter((line) => line.startsWith('  '))).toEqual([
    '  pipeline hero slab (over|bgra8unorm|none)',
    '  draw 4',
  ]);
  const glow = SLAB_GLOW_U * UNIT_PX;
  const margin = SLAB_QUAD_MARGIN_GLOWS * glow;
  const expected = new Float32Array(SLAB_UNIFORM_BYTES / FLOATS);
  slabTransform(SLAB_BOX, UNIT_PX, frame.pose, expected, 0);
  expected.set([-margin, -margin, SLAB_BOX.width + 2 * margin, SLAB_BOX.height + 2 * margin], 16);
  expected.set([CANVAS.width, CANVAS.height, SNAPSHOT.width / 901, 1], 20);
  expected.set([0, 0, SLAB_BOX.width, SLAB_BOX.height], 24);
  expected.set([...COLORS.a, SLAB_RADIUS_U * UNIT_PX], 28);
  expected.set([...COLORS.b, SLAB_RIM_WIDTH_U * UNIT_PX], 32);
  expected.set([0.5, 0, glow, margin, 2.5], 36);
  expect(frameWrites().map(({ data }) => data)).toEqual([[...expected]]);
});

test('the slab draws nothing without a snapshot or a built pipeline', async () => {
  const empty = await heroOn({});
  empty.inPass((pass) => {
    expect(empty.hero.slab(pass, FORMAT, slabFrame(drawable()))).toBe(false);
  });
  const unbuilt = await heroOn({ built: false });
  const slab = drawable();
  unbuilt.store.upload(slab, { mipmaps: false });
  unbuilt.inPass((pass) => {
    expect(unbuilt.hero.slab(pass, FORMAT, slabFrame(slab))).toBe(false);
  });
  expect([...empty.frameWrites(), ...unbuilt.frameWrites()]).toEqual([]);
});

test('the glyph distance field runs once per upload, not per frame', async () => {
  const { hero, store, calls, inPass, retired } = await heroOn({});
  const glyph = drawable();
  store.upload(glyph, { mipmaps: false });
  const scale = glyphScale(GLYPH_BOX.width, GLYPH_BOX.height, UNIT_PX);
  const size = `${scale.fieldWidth}×${scale.fieldHeight}`;
  /** The log of one frame that draws the glyph `box`. */
  const drawFrame = (box = GLYPH_BOX): string[] => {
    const start = calls.log.length;
    inPass((pass) => {
      expect(hero.glyph(pass, FORMAT, glyphFrame(glyph, box))).toBe(true);
    });
    return calls.log.slice(start);
  };

  const first = drawFrame();
  expect(first.filter((line) => line.startsWith('render prismdeck glyph'))).toEqual([
    `${FIELD_PASS} into prismdeck glyph blur ${size} clear`,
    `${FIELD_PASS} into prismdeck glyph field ${size} clear`,
  ]);
  expect(first).toContain('submit 1');
  expect(first.filter((line) => line.startsWith('  pipeline'))).toEqual([
    '  pipeline glyph field (replace|rgba8unorm|none)',
    '  pipeline glyph field (replace|rgba8unorm|none)',
    '  pipeline hero glyph (additive|bgra8unorm|none)',
  ]);

  for (let frame = 0; frame < 3; frame += 1) {
    expect(drawFrame().filter((line) => line.startsWith(FIELD_PASS))).toEqual([]);
  }

  store.upload(glyph, { mipmaps: false });
  expect(drawFrame().filter((line) => line.startsWith(FIELD_PASS))).toHaveLength(2);
  expect(drawFrame().filter((line) => line.startsWith(FIELD_PASS))).toEqual([]);
  expect(retired).toEqual([]);

  // A new size of the glyph needs field textures of a new size.
  const half = { ...GLYPH_BOX, width: 400, height: 400 };
  const resized = drawFrame(half);
  expect(resized.filter((line) => line.startsWith(FIELD_PASS))).toHaveLength(2);
  expect(retired).toEqual([`prismdeck glyph blur ${size}`, `prismdeck glyph field ${size}`]);
});

test('the glyph field block names the glyph, its snapshot and the blur of each pass', async () => {
  const { hero, store, inPass, frameWrites } = await heroOn({});
  const glyph = drawable();
  store.upload(glyph, { mipmaps: false });
  inPass((pass) => {
    hero.glyph(pass, FORMAT, glyphFrame(glyph));
  });
  const scale = glyphScale(GLYPH_BOX.width, GLYPH_BOX.height, UNIT_PX);
  const [horizontal, vertical, tube] = frameWrites().map(({ data }) => data);
  expect(horizontal).toHaveLength(FIELD_UNIFORM_BYTES / FLOATS);
  const field = scale.fieldBox;
  const fieldTexelsPerPx = scale.fieldWidth / field.width;
  const lod = Math.log2(901 / GLYPH_BOX.width / fieldTexelsPerPx);
  expect(horizontal?.slice(0, 13)).toEqual([
    ...new Float32Array([
      field.x,
      field.y,
      field.width,
      field.height,
      scale.fieldWidth,
      scale.fieldHeight,
      GLYPH_BOX.width,
      GLYPH_BOX.height,
      SNAPSHOT.width / 901,
      1,
      Math.max(0, lod),
      GLYPH_NEAR_SIGMA_U * GLYPH_FIELD_TEXELS_PER_U,
      GLYPH_WIDE_SIGMA_U * GLYPH_FIELD_TEXELS_PER_U,
    ]),
  ]);
  // The pass index is a u32: its bits read as a float.
  expect([horizontal?.[13], vertical?.[13]]).toEqual([passBits(0), passBits(1)]);

  const expected = new Float32Array(GLYPH_UNIFORM_BYTES / FLOATS);
  expected.set([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, GLYPH_BOX.x, GLYPH_BOX.y, 0, 1], 0);
  expected.set([CANVAS.width, CANVAS.height, GLYPH_BOX.width, GLYPH_BOX.height], 16);
  expected.set([field.x, field.y, field.width, field.height], 20);
  expected.set([...COLORS.a, GLYPH_NEAR_SIGMA_U * UNIT_PX], 24);
  expected.set([...COLORS.b, GLYPH_TUBE_RADIUS_U * UNIT_PX], 28);
  expected.set([GLYPH_CORE_RADIUS_U * UNIT_PX, 0.5], 32);
  expect(tube).toEqual([...expected]);
});

test('the fields of the two glyphs drawn last are kept', async () => {
  const { hero, store, calls, inPass, retired } = await heroOn({});
  const [a, b, c] = [drawable(), drawable(), drawable()];
  for (const glyph of [a, b, c]) {
    store.upload(glyph, { mipmaps: false });
  }
  const fieldPasses = (glyph: Element): number => {
    const start = calls.log.length;
    inPass((pass) => {
      hero.glyph(pass, FORMAT, glyphFrame(glyph));
    });
    return calls.log.slice(start).filter((line) => line.startsWith(FIELD_PASS)).length;
  };
  expect([a, b, a, c].map(fieldPasses)).toEqual([2, 2, 0, 2]);
  // b was drawn longest ago: its textures went, and drawing it again builds its field anew.
  expect(retired).toHaveLength(2);
  expect([a, c, b].map(fieldPasses)).toEqual([0, 0, 2]);
});

test('the glyph draws nothing without a snapshot, a box or built pipelines', async () => {
  const empty = await heroOn({});
  empty.inPass((pass) => {
    expect(empty.hero.glyph(pass, FORMAT, glyphFrame(drawable()))).toBe(false);
  });
  const flat = await heroOn({});
  const glyph = drawable();
  flat.store.upload(glyph, { mipmaps: false });
  flat.inPass((pass) => {
    expect(flat.hero.glyph(pass, FORMAT, glyphFrame(glyph, { ...GLYPH_BOX, height: 0 }))).toBe(
      false,
    );
  });
  const unbuilt = await heroOn({ built: false });
  const other = drawable();
  unbuilt.store.upload(other, { mipmaps: false });
  unbuilt.inPass((pass) => {
    expect(unbuilt.hero.glyph(pass, FORMAT, glyphFrame(other))).toBe(false);
  });
  for (const { calls } of [empty, flat, unbuilt]) {
    expect(calls.log.filter((line) => line.startsWith(FIELD_PASS))).toEqual([]);
  }
});
