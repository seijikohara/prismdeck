/**
 * Chrome contracts of WebGPU that the stage relies on: an adapter and a device, the element
 * upload of HTML in Canvas with its premultiplied rounding and its error for a plain element,
 * a device destroyed inside a `paint` handler, and the stage backend's shaders compiled and
 * drawn on the device: compositing, the backgrounds under their luminance cap, the hero
 * effects, the cards of the spatial deck with a particles frame of a large deck, and the
 * screen-space transitions. The canvas mode then runs on Chrome's device, at rest, through a
 * particles move, a card flip and in the overview: tier 1's fake device cannot tell which calls
 * Chrome's WebGPU makes objects with during the frames of the whole stage, nor run its
 * pipelines, and the frames show that the stage hands on the records it keeps.
 */
import { type TestContext, onTestFinished } from 'vitest';
import { page } from 'vitest/browser';
import { makeDeck } from '../unit/deck/decks.ts';
import { BACKGROUND_IDS, type BackgroundId, type DeckData } from '../../src/deck-data.ts';
import { parseDevParams } from '../../src/runtime/deck/params.ts';
import { GpuEffectHost } from '../../src/runtime/effects/matter/host.ts';
import { MatterBlock } from '../../src/runtime/effects/matter/matter-gpu.ts';
import {
  SCREEN_TRANSITION_IDS,
  type SideColors,
  transitionUniforms,
} from '../../src/runtime/effects/transitions/transition.ts';
import { type AccentUniforms, accentUniforms } from '../../src/runtime/stage/accent-uniforms.ts';
import type { Box, StageBackend } from '../../src/runtime/stage/backend.ts';
import { CENTER } from '../../src/runtime/stage/background-motion.ts';
import { hexToSrgb, luminance, srgbToLinear } from '../../src/runtime/stage/color.ts';
import { BACKGROUND_MAX_LUMINANCE } from '../../src/runtime/stage/constants.ts';
import {
  CARD_BACK_ALPHA,
  CARD_BACK_RGB,
  type CardDraw,
  CardList,
  type CardView,
  type DrawnCard,
  cardFrame,
  deckCamera,
  viewCard,
} from '../../src/runtime/stage/space/card-pass.ts';
import {
  FlightController,
  type FlightFrame,
} from '../../src/runtime/stage/space/flight-controller.ts';
import type { Pose } from '../../src/runtime/stage/space/math.ts';
import { type ThumbnailCard, ThumbnailList } from '../../src/runtime/stage/space/thumbnails.ts';
import { BackgroundPass, backgroundKey } from '../../src/runtime/stage/webgpu/background.ts';
import { createCanvasRenderer } from '../../src/runtime/stage/canvas-renderer.ts';
import type { ViewState } from '../../src/runtime/stage/types.ts';
import { createWebgpuBackend } from '../../src/runtime/stage/webgpu/backend.ts';
import { CardsPass, effectCardKeys } from '../../src/runtime/stage/webgpu/cards.ts';
import { TRANSPARENT as TRANSPARENT_COLOR } from '../../src/runtime/stage/webgpu/common.ts';
import { PipelineCache, type PipelineKey } from '../../src/runtime/stage/webgpu/pipelines.ts';
import { LDR_FORMAT } from '../../src/runtime/stage/webgpu/textures.ts';
import { UniformRing } from '../../src/runtime/stage/webgpu/uniforms.ts';
import {
  configureCanvas,
  drawableBox,
  mountCanvas,
  nextPaint,
  readTexels,
  requireAdapter,
  requireDevice,
  snapshotTexture,
  texelAt,
} from './support.ts';

const CANVAS_SIZE = { width: 400, height: 300 };
/** Alphas of the swatch columns, in 8-bit steps. */
const ALPHAS = [255, 192, 128, 64, 1] as const;
/** Colors of the swatch rows. */
const COLORS = [
  [255, 255, 255],
  [200, 100, 50],
  [17, 128, 254],
  [1, 2, 3],
] as const;
const CHANNEL_MAX = 255;

/** The 2×2 source of the backend test, row by row from the top: red, green; blue, white. */
const QUADRANTS = [
  [255, 0, 0, 255],
  [0, 255, 0, 255],
  [0, 0, 255, 255],
  [255, 255, 255, 255],
] as const;
/** The stage canvas of the backend test, and its target, in texels and CSS px alike. */
const STAGE_SIZE = { width: 8, height: 4 };
/** Where the source lands in the target: one target texel per source texel. */
const SOURCE_BOX = { x: 4, y: 2, width: 2, height: 2 };
const OPAQUE_BLACK = [0, 0, 0, 1] as const;
const TRANSPARENT = [0, 0, 0, 0] as const;

/** The background target of the cap test, in texels. */
const BACKGROUND_SIZE = { width: 192, height: 108 };
/** Uniform bytes the cap test's draws push together, one aligned block each. */
const BACKGROUND_UNIFORM_BYTES = 4096;
/**
 * The frames of the cap test: animation times, the full spectrum and the two brightest accent
 * colors of the preset, and the pointer at the center and in a corner.
 */
const BACKGROUND_FRAMES: readonly (readonly [number, AccentUniforms, { x: number; y: number }])[] =
  [
    [6000, accentUniforms({ a: '#ff2bd6', b: '#a033ff' }, true), CENTER],
    [23_000, accentUniforms({ a: '#00f0e0', b: '#c8ff00' }, false), { x: 1, y: 0 }],
    [61_000, accentUniforms({ a: '#ffc800', b: '#3dff6e' }, false), CENTER],
  ];
/** A pixel of a background below this luminance everywhere would show the test drew nothing. */
const SOME_LIGHT = 0.002;

/** The hero test's canvas, and the boxes of its slab and glyph, in CSS px and texels alike. */
const HERO_STAGE = { width: 200, height: 100 };
const SLAB_BOX = { x: 20, y: 20, width: 60, height: 40 };
const GLYPH_BOX = { x: 120, y: 30, width: 40, height: 40 };
const HERO_UNIT_PX = 2;
const MAGENTA = hexToSrgb('#ff2bd6');
const WHITE = [255, 255, 255, 255] as const;
/** An 8-bit channel this bright or brighter reads as lit. */
const LIT = 200;

/** An rgba8unorm 2×2 texture of `device` holding QUADRANTS. */
function quadrantTexture(device: GPUDevice): GPUTexture {
  const texture = device.createTexture({
    size: [2, 2],
    format: 'rgba8unorm',
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
  });
  device.queue.writeTexture(
    { texture },
    new Uint8Array(QUADRANTS.flat()),
    { bytesPerRow: 8 },
    [2, 2],
  );
  return texture;
}

/** `texel` of a canvas texture of `format` in RGBA order. */
function rgbaOf(texel: readonly number[], format: GPUTextureFormat): number[] {
  const [first = 0, green = 0, third = 0, alpha = 0] = texel;
  return format === 'bgra8unorm' ? [third, green, first, alpha] : [first, green, third, alpha];
}

/** The cards of the deck a stage backend of the tests draws, unless a test says. */
const DECK_CARDS = 1;

/**
 * A stage backend on `canvas` that draws `background` for a deck of `cards` cards, its
 * pipelines built, with the device it draws with and the errors it reports; the test is skipped
 * without an adapter.
 */
async function stageBackend(
  context: Pick<TestContext, 'skip'>,
  canvas: HTMLCanvasElement,
  background: BackgroundId,
  cards = DECK_CARDS,
): Promise<{ backend: StageBackend; device: GPUDevice; errors: unknown[] }> {
  await requireAdapter(context);
  // The backend keeps its device to itself; the test reads back through the same device.
  const requestDevice = vi.spyOn(GPUAdapter.prototype, 'requestDevice');
  const errors: unknown[] = [];
  let backend: StageBackend | null;
  let requested: Promise<GPUDevice> | undefined;
  try {
    backend = await createWebgpuBackend(canvas, {
      background,
      cards,
      onLost: () => undefined,
      onError: (error) => {
        errors.push(error);
      },
    });
    requested = requestDevice.mock.results[0]?.value;
  } finally {
    // Also when the backend rejects, so that no later test runs with the spy.
    requestDevice.mockRestore();
  }
  if (backend === null || requested === undefined) {
    return context.skip('no WebGPU adapter is available');
  }
  onTestFinished(() => {
    backend.dispose();
  });
  const device = await requested;
  await backend.ready;
  return { backend, device, errors };
}

/** The relative luminance of an 8-bit sRGB-encoded texel. */
function texelLuminance(texel: readonly number[]): number {
  const [red = 0, green = 0, blue = 0] = texel.map((channel) =>
    srgbToLinear(channel / CHANNEL_MAX),
  );
  return luminance([red, green, blue]);
}

/** A drawable grid of 1×1 CSS px cells: row r has COLORS[r], column c has ALPHAS[c]. */
function swatches(canvas: HTMLCanvasElement): HTMLDivElement {
  const grid = drawableBox(canvas, { width: ALPHAS.length, height: COLORS.length });
  Object.assign(grid.style, {
    display: 'grid',
    gridTemplateColumns: `repeat(${ALPHAS.length}, 1px)`,
    gridAutoRows: '1px',
  });
  for (const [red, green, blue] of COLORS) {
    for (const alpha of ALPHAS) {
      const cell = document.createElement('div');
      cell.style.background = `rgb(${red} ${green} ${blue} / ${alpha / CHANNEL_MAX})`;
      grid.append(cell);
    }
  }
  return grid;
}

test('an adapter and a device are available', async (context) => {
  const adapter = await requireAdapter(context);
  const device = await adapter.requestDevice();
  expect(device.queue).toBeInstanceOf(GPUQueue);
  expect(['bgra8unorm', 'rgba8unorm']).toContain(navigator.gpu.getPreferredCanvasFormat());
  device.destroy();
});

test('GPUQueue.prototype.drawElementImageToTexture exists', () => {
  expect(typeof GPUQueue.prototype.drawElementImageToTexture).toBe('function');
});

test('drawElementImageToTexture writes round(c*a/255) with premultipliedAlpha', async (context) => {
  const device = await requireDevice(context);
  const canvas = mountCanvas(CANVAS_SIZE);
  configureCanvas(canvas, device);
  const grid = swatches(canvas);
  await nextPaint(canvas);
  const size = { width: ALPHAS.length, height: COLORS.length };
  expect(canvas.getElementImageDefaultSize(grid)).toEqual(size);
  const texture = snapshotTexture(device, size);
  device.queue.drawElementImageToTexture({ source: grid }, { texture, premultipliedAlpha: true });
  const texels = await readTexels(device, texture);
  const expected = COLORS.flatMap((color) =>
    ALPHAS.map((alpha) => [
      ...color.map((channel) => Math.round((channel * alpha) / CHANNEL_MAX)),
      alpha,
    ]),
  );
  const read = COLORS.flatMap((_, row) =>
    ALPHAS.map((__, column) => texelAt(texels, size.width, column, row)),
  );
  expect(read).toEqual(expected);
});

test('drawElementImageToTexture throws TypeError for an element without drawable', async (context) => {
  const device = await requireDevice(context);
  const canvas = mountCanvas(CANVAS_SIZE);
  configureCanvas(canvas, device);
  const holder = drawableBox(canvas, { width: 32, height: 32 });
  const plain = document.createElement('div');
  plain.style.height = '8px';
  holder.append(plain);
  await nextPaint(canvas);
  const texture = snapshotTexture(device, { width: 32, height: 32 });
  // The canvas uploads its drawable element, so the error below is the plain element's own.
  device.queue.drawElementImageToTexture({ source: holder }, { texture });
  expect(() => {
    device.queue.drawElementImageToTexture({ source: plain }, { texture });
  }).toThrow(TypeError);
});

test('device.destroy() inside paint does not crash', async (context) => {
  const device = await requireDevice(context);
  const canvas = mountCanvas(CANVAS_SIZE);
  const gpuContext = configureCanvas(canvas, device);
  drawableBox(canvas, { width: 32, height: 32 }, 'rgb(0 128 0)');
  await nextPaint(canvas);
  // Draws into the canvas, submits, then destroys the device, all inside the handler.
  canvas.addEventListener(
    'paint',
    () => {
      const encoder = device.createCommandEncoder();
      const view = gpuContext.getCurrentTexture().createView();
      encoder
        .beginRenderPass({ colorAttachments: [{ view, loadOp: 'clear', storeOp: 'store' }] })
        .end();
      device.queue.submit([encoder.finish()]);
      device.destroy();
    },
    { once: true },
  );
  canvas.requestPaint();
  expect((await device.lost).reason).toBe('destroyed');
  // The page goes on painting.
  const later = nextPaint(canvas);
  canvas.requestPaint();
  await expect(later).resolves.toBeInstanceOf(Event);
});

test('the stage backend composites a texture through a target into the canvas', async (context) => {
  const canvas = mountCanvas(STAGE_SIZE);
  const { backend, device, errors } = await stageBackend(context, canvas, 'aurora');
  const source = quadrantTexture(device);
  const target = backend.createTarget(STAGE_SIZE);
  const gpuContext = canvas.getContext('webgpu');
  if (gpuContext === null) {
    throw new Error('The backend configured no WebGPU context');
  }
  backend.frame((frame) => {
    frame.pass(target, { clear: TRANSPARENT }, (pass) => {
      pass.composite(source, SOURCE_BOX, { u: 1, v: 1 }, STAGE_SIZE);
    });
    frame.pass('canvas', { clear: OPAQUE_BLACK }, (pass) => {
      pass.composite(target, { x: 0, y: 0, ...STAGE_SIZE }, { u: 1, v: 1 }, STAGE_SIZE);
    });
  });
  // The current texture stays the frame's until the task ends; the copy is recorded before.
  const texels = await readTexels(device, gpuContext.getCurrentTexture());
  const format = navigator.gpu.getPreferredCanvasFormat();
  const read = (x: number, y: number): number[] =>
    rgbaOf(texelAt(texels, STAGE_SIZE.width, x, y), format);
  expect([read(4, 2), read(5, 2), read(4, 3), read(5, 3)]).toEqual(QUADRANTS);
  for (const [x, y] of [
    [0, 0],
    [3, 2],
    [6, 3],
    [4, 1],
  ] as const) {
    expect(read(x, y)).toEqual([0, 0, 0, 255]);
  }
  expect(errors).toEqual([]);
});

test('every background keeps every pixel at or below the luminance cap', async (context) => {
  const device = await requireDevice(context);
  const pipelines = new PipelineCache(device);
  const uniforms = new UniformRing(device, BACKGROUND_UNIFORM_BYTES);
  await Promise.all(BACKGROUND_IDS.map((id) => pipelines.build(backgroundKey(id, LDR_FORMAT))));
  const encoder = device.createCommandEncoder();
  const drawn = BACKGROUND_IDS.flatMap((id) => {
    const background = new BackgroundPass(device, pipelines, uniforms, id);
    return BACKGROUND_FRAMES.map(([timeMs, accent, pointer]) => {
      const target = snapshotTexture(device, BACKGROUND_SIZE);
      const pass = encoder.beginRenderPass({
        colorAttachments: [{ view: target.createView(), loadOp: 'clear', storeOp: 'store' }],
      });
      expect(background.draw(pass, LDR_FORMAT, BACKGROUND_SIZE, timeMs, accent, pointer)).toBe(
        true,
      );
      pass.end();
      return { name: `${id} at ${timeMs} ms`, target };
    });
  });
  device.queue.submit([encoder.finish()]);
  const read = await Promise.all(drawn.map(({ target }) => readTexels(device, target)));
  const brightest = read.map((texels) => {
    let frameBrightest = 0;
    for (let at = 0; at < texels.length; at += 4) {
      frameBrightest = Math.max(frameBrightest, texelLuminance([...texels.subarray(at, at + 3)]));
    }
    return frameBrightest;
  });
  // Named per frame, so that a failure says which background and time broke the cap.
  const levels = drawn.map(({ name }, index) => ({ name, luminance: brightest[index] ?? 0 }));
  expect(levels.filter(({ luminance: level }) => level > BACKGROUND_MAX_LUMINANCE)).toEqual([]);
  // Each frame of each background drew some light: none of them stayed black.
  expect(levels.filter(({ luminance: level }) => level <= SOME_LIGHT)).toEqual([]);
});

test('the stage backend draws the hero slab and the glyph tube into the canvas', async (context) => {
  const canvas = mountCanvas(HERO_STAGE);
  const { backend, device, errors } = await stageBackend(context, canvas, 'aurora');
  const slab = drawableBox(canvas, SLAB_BOX, 'rgb(255 255 255)');
  const glyph = drawableBox(canvas, GLYPH_BOX, 'rgb(255 255 255)');
  await nextPaint(canvas);
  expect(backend.store.upload(slab, { mipmaps: false })).toBe(true);
  expect(backend.store.upload(glyph, { mipmaps: false })).toBe(true);
  const colors = { a: MAGENTA, b: MAGENTA };
  backend.frame((frame) => {
    frame.pass('canvas', { clear: OPAQUE_BLACK }, (pass) => {
      pass.slab({
        element: slab,
        box: SLAB_BOX,
        unitPx: HERO_UNIT_PX,
        pose: { x: 0, y: 0 },
        light: { x: 0, y: 0 },
        colors,
        timeMs: 0,
        canvas: HERO_STAGE,
      });
      pass.glyph({
        element: glyph,
        box: GLYPH_BOX,
        unitPx: HERO_UNIT_PX,
        colors,
        level: 1,
        canvas: HERO_STAGE,
      });
    });
  });
  const gpuContext = canvas.getContext('webgpu');
  if (gpuContext === null) {
    throw new Error('The backend configured no WebGPU context');
  }
  const texels = await readTexels(device, gpuContext.getCurrentTexture());
  const format = navigator.gpu.getPreferredCanvasFormat();
  const read = (x: number, y: number): number[] =>
    rgbaOf(texelAt(texels, HERO_STAGE.width, x, y), format);
  // The slab's white face just below its top edge, which the tilt keeps in place.
  expect(read(SLAB_BOX.x + SLAB_BOX.width / 2, SLAB_BOX.y + 4)).toEqual(WHITE);
  // The tube runs along the glyph's edge; deep inside and far away it adds no light.
  const [edgeRed = 0] = read(GLYPH_BOX.x, GLYPH_BOX.y + GLYPH_BOX.height / 2);
  const [insideRed = 0] = read(
    GLYPH_BOX.x + GLYPH_BOX.width / 2,
    GLYPH_BOX.y + GLYPH_BOX.height / 2,
  );
  expect(edgeRed).toBeGreaterThanOrEqual(LIT);
  expect(insideRed).toBeLessThan(edgeRed / 4);
  expect(read(HERO_STAGE.width - 1, 0)).toEqual([0, 0, 0, 255]);
  expect(errors).toEqual([]);
});

/** The cards test's canvas, in CSS px and texels alike. */
const CARDS_STAGE = { width: 128, height: 64 };
/** The camera of the cards test, and a card at its center at half the stage's size. */
const CARDS_CAMERA: Pose = { position: [0, 0, 0], rotation: [0, 0, 0], scale: 1 };
const HALF_CARD: Pose = { position: [0, 0, 0], rotation: [0, 0, 0], scale: 0.5 };
/** A card at a quarter of the stage's size whose center lands on (16, 8) of the canvas. */
const QUARTER_CARD: Pose = { position: [-48, -24, 0], rotation: [0, 0, 0], scale: 0.25 };
/** An 8-bit channel of the plate may differ by this much from its premultiplied color. */
const PLATE_TOLERANCE = 2;
/** The edge glow of the half-size card: in full, red from edge to edge, so it tints the bleed. */
const RED_GLOW = { strength: 1, gradient: { a: [1, 0, 0], b: [1, 0, 0] } } as const;
/** The quarter-size card at rest: no glow. */
const NO_GLOW = { strength: 0, gradient: { a: [1, 0, 0], b: [1, 0, 0] } } as const;
/** A deck of more cards than 1,024 uniform blocks hold the draws of in a particles move. */
const LARGE_DECK_CARDS = 600;
/** Longest wait for the effects' pipelines, which build after the still frame's. */
const EFFECT_BUILD_TIMEOUT_MS = 10_000;

/** A viewport the canvas mode runs in: at least CANVAS_MODE_MIN_WIDTH × CANVAS_MODE_MIN_HEIGHT. */
const CANVAS_MODE_VIEWPORT = { width: 1280, height: 800 };
/** The stage canvas of the canvas-mode part of the cards test, in CSS px. */
const CANVAS_MODE_STAGE = { width: 480, height: 270 };
/**
 * The accent blocks the background of a state's frames draws in: a blend's two ends and the
 * block the stage writes the mix between them into.
 */
const MOVE_ACCENT_BLOCKS = 3;
/**
 * The camera poses a move's frames draw from: its two end poses, at its first and last frames,
 * and the one pose its camera is written into between them.
 */
const MOVE_CAMERA_POSES = 3;
/** The slides of the canvas-mode deck, one step card each. */
const CANVAS_MODE_SLIDES = 3;
/**
 * The card views a frame of the canvas-mode deck writes at most: one per card, and the second
 * page of a turning card.
 */
const CANVAS_MODE_VIEWS = CANVAS_MODE_SLIDES + 1;
/** Frames of each state of the canvas mode that are checked at rest. */
const FRAMES_AT_REST = 30;
/** Longest wait for the thumbnails of the canvas-mode deck. */
const THUMBNAILS_TIMEOUT_MS = 20_000;
/** The device's calls that make a GPU object; a frame makes only its encoders and views. */
const GPU_MAKERS = [
  'createBindGroup',
  'createBuffer',
  'createTexture',
  'createRenderPipeline',
  'createRenderPipelineAsync',
  'createComputePipeline',
  'createComputePipelineAsync',
  'createSampler',
  'createShaderModule',
  'createQuerySet',
] as const;

/** What an animation frame of the canvas mode did: what it made, and the state it drew. */
interface FrameRecord {
  /** GPU objects made by the frame's callback (GPU_MAKERS). */
  readonly made: number;
  /** Whether a move ran as the frame began (`data-transition`). */
  readonly moving: boolean;
  /** The draws arrays the frame handed CardsPass.draw, and the keys it looked pipelines up by. */
  readonly draws: readonly unknown[];
  readonly keys: readonly PipelineKey[];
  /** The descriptors of the frame's render passes, whose clear colors the checks read too. */
  readonly passes: readonly GPURenderPassDescriptor[];
  /** The accent blocks the frame drew its background in. */
  readonly accents: readonly AccentUniforms[];
  /** The card draws the frame handed CardsPass.draw, and the cards and thumbnails it listed. */
  readonly cardDraws: readonly CardDraw[];
  readonly cards: readonly DrawnCard[];
  readonly thumbnails: readonly ThumbnailCard[];
  /**
   * How many of `cards` turn over (DrawnCard.reverse), counted as the frame ends: later frames
   * write the records of `cards` again.
   */
  readonly turned: number;
  /** The move's frames the frame drew (FlightController.frame), and their cameras. */
  readonly samples: readonly FlightFrame[];
  readonly cameras: readonly Pose[];
  /** The camera poses of the particles effect's frames (MatterBlock.camera). */
  readonly effectCameras: readonly Pose[];
}

/**
 * Notes, frame by frame, what each animation frame of this window does (FrameRecord), until the
 * test finishes: `canvas()` is the stage canvas, read as each frame begins.
 */
function recordFrames(canvas: () => HTMLCanvasElement | null): FrameRecord[] {
  const records: FrameRecord[] = [];
  const makers = GPU_MAKERS.map((name) => vi.spyOn(GPUDevice.prototype, name));
  const made = (): number => makers.reduce((sum, spy) => sum + spy.mock.calls.length, 0);
  const draws = vi.spyOn(CardsPass.prototype, 'draw');
  const keys = vi.spyOn(PipelineCache.prototype, 'get');
  const passes = vi.spyOn(GPUCommandEncoder.prototype, 'beginRenderPass');
  const backgrounds = vi.spyOn(BackgroundPass.prototype, 'draw');
  const added = vi.spyOn(CardList.prototype, 'add');
  const turned = vi.spyOn(CardList.prototype, 'addTurned');
  const thumbnails = vi.spyOn(ThumbnailList.prototype, 'add');
  const flights = vi.spyOn(FlightController.prototype, 'frame');
  const effectCameras = vi.spyOn(MatterBlock.prototype, 'camera');
  const spies = [draws, keys, passes, backgrounds, added, turned, thumbnails, flights];
  const request = window.requestAnimationFrame.bind(window);
  const frames = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) =>
    request((time) => {
      const moving = canvas()?.hasAttribute('data-transition') ?? false;
      const before = [made(), ...spies.map((spy) => spy.mock.calls.length)];
      const effectCamerasBefore = effectCameras.mock.calls.length;
      const since = (index: number): number => before[index + 1] ?? 0;
      callback(time);
      // Read before the next frame writes the records again.
      const samples = flights.mock.results
        .slice(since(spies.indexOf(flights)))
        .flatMap(({ value }) => (value === null || value === undefined ? [] : [value]));
      const cards = [
        ...added.mock.results.slice(since(4)).map(({ value }) => value),
        ...turned.mock.results.slice(since(5)).map(({ value }) => value),
      ];
      records.push({
        made: made() - (before[0] ?? 0),
        moving,
        draws: draws.mock.calls.slice(since(0)).map((call) => call[2]),
        keys: keys.mock.calls.slice(since(1)).map(([key]) => key),
        passes: passes.mock.calls.slice(since(2)).map(([descriptor]) => descriptor),
        accents: backgrounds.mock.calls.slice(since(3)).map((call) => call[4]),
        // flatMap copies the draws out of the array the stage refills next frame.
        cardDraws: draws.mock.calls.slice(since(0)).flatMap((call) => call[2]),
        cards,
        turned: cards.filter((card) => card.reverse !== undefined).length,
        thumbnails: thumbnails.mock.results.slice(since(6)).map(({ value }) => value),
        samples,
        cameras: samples.map((sample) => sample.camera),
        effectCameras: effectCameras.mock.calls
          .slice(effectCamerasBefore)
          .map(([camera]) => camera.pose),
      });
    }),
  );
  onTestFinished(() => {
    frames.mockRestore();
    for (const spy of [...makers, ...spies, effectCameras]) {
      spy.mockRestore();
    }
  });
  return records;
}

/** Waits until `records` holds `count` more frames than it holds now. */
async function framesPass(records: readonly FrameRecord[], count: number): Promise<void> {
  const target = records.length + count;
  await vi.waitFor(() => {
    expect(records.length).toBeGreaterThanOrEqual(target);
  });
}

/** The first step of slide `slide` in the keynote variant. */
function keynoteView(slide: number): ViewState {
  return { slide, step: 0, variant: 'keynote' };
}

/** The clear color of `pass`, the first color attachment's. */
function clearOf(pass: GPURenderPassDescriptor): unknown {
  return [...pass.colorAttachments][0]?.clearValue;
}

/** The objects of `items` by `name`, each name with the distinct objects of that name. */
function byName<T>(items: readonly T[], name: (item: T) => unknown): Map<unknown, Set<T>> {
  const groups = new Map<unknown, Set<T>>();
  for (const item of items) {
    const group = groups.get(name(item)) ?? new Set<T>();
    group.add(item);
    groups.set(name(item), group);
  }
  return groups;
}

/**
 * Checks that the frames of `records` made no GPU object and drew with objects kept from frame
 * to frame: one draws array, one key object per pipeline, and the backend's two pass
 * descriptors (untimed and timed) with one clear color, besides the descriptors kept per view
 * of the mip chains and the effect layer, which clear to TRANSPARENT. A frame that made its own
 * would add as many as it used.
 */
function expectNothingMade(records: readonly FrameRecord[]): void {
  expect(records.length).toBeGreaterThan(1);
  expect(records.map(({ made }) => made)).toEqual(records.map(() => 0));
  expect(new Set(records.flatMap(({ draws }) => draws)).size).toBeLessThanOrEqual(1);
  const keys = byName(
    records.flatMap(({ keys: looked }) => looked),
    (key) =>
      `${key.program.label}|${key.blend}|${key.format}|${key.depth}|${key.depthWrite}|${key.colorWrite}`,
  );
  expect([...keys.values()].every((group) => group.size === 1)).toBe(true);
  const passes = records.flatMap(({ passes: begun }) => begun);
  const backendPasses = passes.filter((pass) => clearOf(pass) !== TRANSPARENT_COLOR);
  expect(new Set(backendPasses).size).toBeLessThanOrEqual(2);
  expect(new Set(backendPasses.map(clearOf)).size).toBeLessThanOrEqual(1);
  const kept = byName(
    passes.filter((pass) => clearOf(pass) === TRANSPARENT_COLOR),
    (pass) => [...pass.colorAttachments][0]?.view,
  );
  expect([...kept.values()].every((group) => group.size <= 2)).toBe(true);
}

/** Distinct objects in `perFrame`, each frame's objects one list. */
function distinct(perFrame: readonly (readonly unknown[])[]): number {
  return new Set(perFrame.flat()).size;
}

/** The most objects one list of `perFrame` holds. */
function most(perFrame: readonly (readonly unknown[])[]): number {
  return Math.max(0, ...perFrame.map((items) => items.length));
}

/**
 * Checks that the frames of `records` hand on the records the stage keeps: the cards they
 * list, the thumbnails, and the face and plate draws, each no more distinct objects than the
 * most one frame holds; a glow of its own per draw; at most CANVAS_MODE_VIEWS card views; one
 * move frame and at most MOVE_CAMERA_POSES camera poses, the particles effect's alike; and at
 * most MOVE_ACCENT_BLOCKS accent blocks. A frame that made its own would add as many as it
 * used.
 */
function expectRecordsKept(records: readonly FrameRecord[]): void {
  const cards = records.map((record) => record.cards);
  expect(distinct(cards)).toBeLessThanOrEqual(most(cards));
  const thumbnails = records.map((record) => record.thumbnails);
  expect(distinct(thumbnails)).toBeLessThanOrEqual(most(thumbnails));
  for (const kind of ['face', 'back'] as const) {
    const draws = records.map((record) => record.cardDraws.filter((draw) => draw.kind === kind));
    expect(distinct(draws), `${kind} draws`).toBeLessThanOrEqual(most(draws));
  }
  const draws = records.map((record) => record.cardDraws);
  expect(distinct(records.map((record) => record.cardDraws.map((draw) => draw.glow)))).toBe(
    distinct(draws),
  );
  expect(
    distinct(records.map((record) => record.cardDraws.map((draw) => draw.view))),
  ).toBeLessThanOrEqual(CANVAS_MODE_VIEWS);
  expect(distinct(records.map((record) => record.samples))).toBeLessThanOrEqual(1);
  expect(distinct(records.map((record) => record.cameras))).toBeLessThanOrEqual(MOVE_CAMERA_POSES);
  expect(distinct(records.map((record) => record.effectCameras))).toBeLessThanOrEqual(
    MOVE_CAMERA_POSES,
  );
  expect(distinct(records.map((record) => record.accents))).toBeLessThanOrEqual(MOVE_ACCENT_BLOCKS);
}

/** `card` as the cards test's camera sees it, drawn over `box`. */
function cardInView(card: Pose, box: Box): CardView {
  const view = viewCard(deckCamera(CARDS_CAMERA, CARDS_STAGE), card, box);
  if (view === null) {
    throw new Error('The card is in view');
  }
  return view;
}

test('the stage backend fades a card target across its bleed, draws faces and backs, and a particles frame of a 600-card deck; the canvas mode makes no GPU object in a frame at rest, in a move or in the overview', async (context) => {
  const canvas = mountCanvas(CARDS_STAGE);
  const { backend, device, errors } = await stageBackend(
    context,
    canvas,
    'aurora',
    LARGE_DECK_CARDS,
  );
  const format = navigator.gpu.getPreferredCanvasFormat();
  // The cards drawn among an effect layer compile on the device too.
  const pipelines = new PipelineCache(device);
  await Promise.all(effectCardKeys(format).map((key) => pipelines.build(key)));
  const card = cardFrame(CARDS_STAGE, 1);
  const target = backend.createTarget(card.target, { mipmaps: true });
  const face = cardInView(HALF_CARD, card.box);
  const back = cardInView(QUARTER_CARD, card.box);
  backend.frame((frame) => {
    frame.pass(target, { clear: [1, 1, 1, 1] }, () => undefined);
    frame.fadeBleed(target, card);
    frame.generateMips(target);
    frame.pass('canvas', { clear: OPAQUE_BLACK }, (pass) => {
      pass.cards(
        [
          { kind: 'back', view: back, box: card.box, strength: 1, glow: NO_GLOW },
          {
            kind: 'face',
            face: target.texture,
            view: face,
            box: card.box,
            opacity: 1,
            glow: RED_GLOW,
          },
        ],
        CARDS_STAGE,
      );
    });
  });
  const gpuContext = canvas.getContext('webgpu');
  if (gpuContext === null) {
    throw new Error('The backend configured no WebGPU context');
  }
  const texels = await readTexels(device, gpuContext.getCurrentTexture());
  const read = (x: number, y: number): number[] =>
    rgbaOf(texelAt(texels, CARDS_STAGE.width, x, y), format);
  // The half-size card covers 32..96 × 16..48 CSS px; its bleed fades out 4 CSS px past that,
  // over the red edge glow, which leaves the card itself untouched.
  expect(read(64, 32)).toEqual(WHITE);
  expect(read(40, 20)).toEqual(WHITE);
  const [glowRed = 0, inBleed = 0] = read(64, 14);
  expect(inBleed).toBeGreaterThan(0);
  expect(inBleed).toBeLessThan(CHANNEL_MAX);
  expect(glowRed).toBeGreaterThan(inBleed);
  expect(read(64, 8)).toEqual([0, 0, 0, 255]);
  expect(read(CARDS_STAGE.width - 1, CARDS_STAGE.height - 1)).toEqual([0, 0, 0, 255]);
  // The quarter-size card shows its plate, premultiplied over black.
  const drawn = read(16, 8);
  const off = CARD_BACK_RGB.map((channel, index) =>
    Math.abs((drawn[index] ?? 0) - channel * CARD_BACK_ALPHA * CHANNEL_MAX),
  );
  expect(Math.max(...off)).toBeLessThanOrEqual(PLATE_TOLERANCE);
  expect(errors).toEqual([]);

  // A frame of a particles move of the deck: the live cards masked, every other card from its
  // thumbnail (the target above), each drawn behind the effect layer and before it.
  await vi.waitFor(
    () => {
      expect(backend.effects.ready('particles')).toBe(true);
    },
    { timeout: EFFECT_BUILD_TIMEOUT_MS },
  );
  const to = backend.createTarget(card.target, { mipmaps: true });
  backend.frame((frame) => {
    frame.pass(to, { clear: [0, 0, 1, 1] }, () => undefined);
    frame.fadeBleed(to, card);
    frame.generateMips(to);
  });
  backend.effects.prepare({
    id: 'particles',
    from: target,
    to,
    fromPose: HALF_CARD,
    toPose: QUARTER_CARD,
    camera: () => CARDS_CAMERA,
    frame: card,
    stage: CARDS_STAGE,
    seed: 0.5,
  });
  const thumbnail = { kind: 'face', face: target.texture, view: back, box: card.box } as const;
  const draws: CardDraw[] = [
    { ...thumbnail, view: face, opacity: 1, glow: RED_GLOW, mask: 'from' },
    { ...thumbnail, face: to.texture, opacity: 1, glow: NO_GLOW, mask: 'to' },
    ...Array.from({ length: LARGE_DECK_CARDS - 2 }, () => ({
      ...thumbnail,
      opacity: 1,
      glow: NO_GLOW,
    })),
  ];
  backend.frame((frame) => {
    frame.effect(0.5);
    frame.pass('canvas', { clear: OPAQUE_BLACK }, (pass) => {
      pass.effect(0.5, draws, CARDS_STAGE);
    });
  });
  backend.effects.release();
  await device.queue.onSubmittedWorkDone();
  expect(errors).toEqual([]);
  backend.dispose();

  // The canvas mode of a deck whose first slide carries the keynote slab, frame by frame: at
  // rest, through a particles move, a card flip, into the overview and at rest there, no
  // animation frame makes a GPU object, each state's frames draw with the draws arrays, the
  // pipeline keys and the pass descriptors of its first frame, and they hand on the cards,
  // the draws, the camera poses and the accent blocks the stage keeps.
  await canvasModeFrames();
});

/**
 * Runs the canvas mode in this window at CANVAS_MODE_VIEWPORT and checks its frames
 * (expectNothingMade, expectRecordsKept) at rest, through a particles move, through a card
 * flip, through the move into the overview and at rest there, once the thumbnails are
 * captured and the effect's pipelines are built.
 *
 * The accent blocks each state draws the background in: every slide of the deck has the same
 * colors, so no background blend runs. At rest, through the move into the overview and in the
 * overview, the frames draw the block of the slide's colors. The particles move and the card
 * flip, each to another slide (the flip to another variant's), draw their two end blocks and
 * the block the stage keeps for a move's mix of them. The block the stage keeps for a
 * background blend, which a slide swapped in without a move starts, is checked by the tier 1
 * renderer test of a background blend (`test/unit/stage/canvas-renderer.test.ts`).
 */
async function canvasModeFrames(): Promise<void> {
  const viewport = { width: window.innerWidth, height: window.innerHeight };
  await page.viewport(CANVAS_MODE_VIEWPORT.width, CANVAS_MODE_VIEWPORT.height);
  onTestFinished(async () => {
    await page.viewport(viewport.width, viewport.height);
  });
  const style = document.createElement('style');
  style.textContent = `canvas.stage-canvas { display: block; width: ${CANVAS_MODE_STAGE.width}px; height: ${CANVAS_MODE_STAGE.height}px; }`;
  document.head.append(style);
  const root = document.createElement('div');
  document.body.append(root);
  onTestFinished(() => {
    root.remove();
    style.remove();
  });
  const base = makeDeck(Array.from({ length: CANVAS_MODE_SLIDES }, () => ({})));
  const [first] = base.slides;
  if (first === undefined) {
    throw new Error('the deck has a first slide');
  }
  const deck: DeckData = {
    ...base,
    slides: base.slides.with(0, { ...first, slabHtml: '<p>Slab</p>' }),
  };
  const failures: unknown[] = [];
  const effectsBuilt = vi.spyOn(GpuEffectHost.prototype, 'build');
  const records = recordFrames(() => root.querySelector('canvas'));
  const renderer = createCanvasRenderer({
    deck,
    root,
    view: window,
    params: parseDevParams(new URLSearchParams('transition=particles&seed=1')),
    fail: (error) => {
      failures.push(error);
    },
  });
  onTestFinished(() => {
    renderer.dispose();
    effectsBuilt.mockRestore();
  });
  await renderer.mount(keynoteView(0));
  const canvas = root.querySelector('canvas');
  if (canvas === null) {
    throw new Error('the canvas mode has no stage canvas');
  }
  await vi.waitFor(
    () => {
      expect(canvas.getAttribute('data-thumbnails')).toBe('3/3');
    },
    { timeout: THUMBNAILS_TIMEOUT_MS },
  );
  await Promise.all(effectsBuilt.mock.results.map(({ value }) => value));

  let start = records.length;
  await framesPass(records, FRAMES_AT_REST);
  const rest = records.slice(start);
  expectNothingMade(rest);
  expectRecordsKept(rest);

  start = records.length;
  await renderer.show(keynoteView(1), 'page');
  expect(canvas.getAttribute('data-last-transition')).toBe('particles');
  const move = records.slice(start).filter(({ moving }) => moving);
  expect(move.some(({ draws }) => draws.length > 0)).toBe(true);
  expect(move.some(({ cameras }) => cameras.length > 0)).toBe(true);
  expect(move.some(({ effectCameras: drawn }) => drawn.length > 0)).toBe(true);
  expectNothingMade(move);
  expectRecordsKept(move);
  // The background of a move between two slides mixes their accents into one block the stage
  // keeps: the frames draw in that block and the two ends, never in a block of their own.
  expect(move.flatMap(({ accents: drawn }) => drawn).length).toBeGreaterThan(MOVE_ACCENT_BLOCKS);

  start = records.length;
  await renderer.show({ ...keynoteView(1), variant: 'monolith' }, 'variant');
  expect(canvas.getAttribute('data-last-transition')).toBe('card-flip');
  const flip = records.slice(start).filter(({ moving }) => moving);
  expect(flip.some(({ turned: count }) => count > 0)).toBe(true);
  expectNothingMade(flip);
  expectRecordsKept(flip);

  start = records.length;
  await renderer.setOverview(true);
  const enter = records.slice(start).filter(({ moving }) => moving);
  expect(enter.some(({ thumbnails }) => thumbnails.length > 0)).toBe(true);
  expectNothingMade(enter);
  expectRecordsKept(enter);

  start = records.length;
  await framesPass(records, FRAMES_AT_REST);
  const overview = records.slice(start);
  expect(overview.every(({ draws }) => draws.length > 0)).toBe(true);
  expectNothingMade(overview);
  expectRecordsKept(overview);
  expect(failures).toEqual([]);
}

/** The canvas of the transition test, and its views, in CSS px and texels alike. */
const TRANSITION_STAGE = { width: 64, height: 36 };
/** The views of the transition test: the view left is red, the view moved to blue. */
const VIEW_LEFT = [1, 0, 0, 1] as const;
const VIEW_ARRIVING = [0, 0, 1, 1] as const;
const TRANSITION_COLORS: SideColors = {
  from: { a: MAGENTA, b: [0, 1, 1], spectrum: false },
  to: { a: [1, 1, 0], b: [0, 1, 0], spectrum: true },
};
/** Longest wait for the transitions' pipelines, which build after the still frame's. */
const TRANSITION_BUILD_TIMEOUT_MS = 10_000;

test('the stage backend draws every transition from the view left at 0 to the view moved to at 1', async (context) => {
  const canvas = mountCanvas(TRANSITION_STAGE);
  const { backend, device, errors } = await stageBackend(context, canvas, 'aurora');
  await vi.waitFor(
    () => {
      expect(SCREEN_TRANSITION_IDS.every((id) => backend.transitionReady(id))).toBe(true);
    },
    { timeout: TRANSITION_BUILD_TIMEOUT_MS },
  );
  const from = backend.createTarget(TRANSITION_STAGE);
  const to = backend.createTarget(TRANSITION_STAGE);
  backend.frame((frame) => {
    frame.pass(from, { clear: VIEW_LEFT }, () => undefined);
    frame.pass(to, { clear: VIEW_ARRIVING }, () => undefined);
  });
  backend.prepareTransition(from, to);
  const gpuContext = canvas.getContext('webgpu');
  if (gpuContext === null) {
    throw new Error('The backend configured no WebGPU context');
  }
  const format = navigator.gpu.getPreferredCanvasFormat();
  const center = { x: TRANSITION_STAGE.width / 2, y: TRANSITION_STAGE.height / 2 };
  const shown = new Map<string, number[][]>();
  for (const id of SCREEN_TRANSITION_IDS) {
    const reads: number[][] = [];
    shown.set(id, reads);
    for (const progress of [0, 0.5, 1]) {
      backend.frame((frame) => {
        frame.pass('canvas', { clear: OPAQUE_BLACK }, (pass) => {
          pass.transition(id, transitionUniforms(id, progress, TRANSITION_COLORS, 0.5, canvas));
        });
      });
      // oxlint-disable-next-line no-await-in-loop -- each frame is read before the next
      const texels = await readTexels(device, gpuContext.getCurrentTexture());
      reads.push(rgbaOf(texelAt(texels, TRANSITION_STAGE.width, center.x, center.y), format));
    }
  }
  // At 0 the view left, at 1 the view moved to, opaque in between.
  expect(
    SCREEN_TRANSITION_IDS.map((id) => {
      const [start, middle, end] = shown.get(id) ?? [];
      return { id, start, end, opaque: middle?.[3] === CHANNEL_MAX };
    }),
  ).toEqual(
    SCREEN_TRANSITION_IDS.map((id) => ({
      id,
      start: [255, 0, 0, 255],
      end: [0, 0, 255, 255],
      opaque: true,
    })),
  );
  expect(errors).toEqual([]);
});
