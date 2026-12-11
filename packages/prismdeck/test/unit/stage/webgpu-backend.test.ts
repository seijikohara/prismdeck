import {
  FAKE_CANVAS_FORMAT,
  type FakeCalls,
  fakeCanvas,
  fakeGpu,
  stubGpuGlobals,
  stubNavigatorGpu,
} from '../../fakes/gpu.ts';
import type { BackgroundId } from '../../../src/deck-data.ts';
import {
  type FrameRecorder,
  type PassRecorder,
  SelfCompositeError,
  type StageBackend,
  type Target,
} from '../../../src/runtime/stage/backend.ts';
import type { AccentUniforms } from '../../../src/runtime/stage/accent-uniforms.ts';
import { CENTER } from '../../../src/runtime/stage/background-motion.ts';
import {
  type CardDraw,
  type CardFrame,
  type CardMaskSide,
  type CardTargetPair,
  cardFrame,
} from '../../../src/runtime/stage/space/card-pass.ts';
import { effectLayerSize } from '../../../src/runtime/effects/matter/layer.ts';
import { studioOf } from '../../../src/runtime/stage/space/studio.ts';
import { thumbnailFrame } from '../../../src/runtime/stage/space/thumbnails.ts';
import {
  SCREEN_TRANSITION_IDS,
  transitionUniforms,
} from '../../../src/runtime/effects/transitions/transition.ts';
import { createWebgpuBackend, stillFrameKeys } from '../../../src/runtime/stage/webgpu/backend.ts';
import type { Gpu } from '../../../src/runtime/stage/webgpu/device.ts';

const BOX = { x: 0, y: 0, width: 1920, height: 1080 };
const UNIT_BOX = { x: 0, y: 0, width: 1, height: 1 };
const CSS = { width: 1920, height: 1080 };
const WHOLE = { u: 1, v: 1 };
const BLACK = [0, 0, 0, 1] as const;
const ACCENT: AccentUniforms = { colorA: [1, 1, 1], colorB: [1, 1, 1], spectrumMix: 0 };
/** Pipelines of the still frame of an aurora deck on the fake canvas. */
const STILL_FRAME_PIPELINES = stillFrameKeys(FAKE_CANVAS_FORMAT, 'aurora').length;

beforeEach(() => {
  stubGpuGlobals();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** The cards of the decks the backends below draw, thumbnails included, unless a test says. */
const DECK_CARDS = 3;
/** A deck of more cards than 1,024 uniform blocks hold the draws of in a particles move. */
const LARGE_DECK_CARDS = 600;

/** A backend of an aurora deck on `gpus` (the first, then one per restore). */
async function backendOn(...gpus: readonly (Gpu | null)[]) {
  return backendDrawing('aurora', ...gpus);
}

/**
 * A backend drawing `background` on `gpus` (the first, then one per restore) with spies as its
 * callbacks.
 */
async function backendDrawing(background: BackgroundId, ...gpus: readonly (Gpu | null)[]) {
  return backendOfDeck({ background, cards: DECK_CARDS }, gpus);
}

/**
 * A backend of a deck of `deck.cards` cards drawing `deck.background` on `gpus` (the first,
 * then one per restore) with spies as its callbacks.
 */
async function backendOfDeck(
  deck: { readonly background: BackgroundId; readonly cards: number },
  gpus: readonly (Gpu | null)[],
) {
  stubNavigatorGpu(...gpus);
  const context = gpus[0]?.context;
  if (context === undefined) {
    throw new Error('the first GPU makes the canvas context');
  }
  const onLost = vi.fn<() => void>();
  const onError = vi.fn<(error: unknown) => void>();
  const backend = await createWebgpuBackend(fakeCanvas(context), {
    background: deck.background,
    cards: deck.cards,
    onLost,
    onError,
  });
  if (backend === null) {
    throw new Error('a backend on a fake adapter exists');
  }
  return { backend, onLost, onError };
}

/** Draws one frame that composites `source` over the whole canvas. */
function drawFrame(backend: StageBackend, source: GPUTexture): void {
  backend.frame((frame) => {
    frame.pass('canvas', { clear: BLACK }, (pass) => {
      pass.composite(source, BOX, WHOLE, CSS);
    });
  });
}

function texture(gpu: Gpu, label = 'snapshot'): GPUTexture {
  return gpu.device.createTexture({ label, size: [4, 4], format: 'rgba8unorm', usage: 0 });
}

function drawLines(calls: FakeCalls, from: number): string[] {
  return calls.log.slice(from);
}

/** The cards' pipelines, which build after the still frame's. */
const CARD_PIPELINES = [
  `card face (over|${FAKE_CANVAS_FORMAT}|none)`,
  `card back (over|${FAKE_CANVAS_FORMAT}|none)`,
  'card bleed (multiply|rgba8unorm|none)',
];

test('builds the still-frame pipelines before ready resolves, and the cards’ after it', async () => {
  const { gpu, calls } = fakeGpu({ holdBuilds: true });
  const { backend } = await backendOn(gpu);
  let ready = false;
  void backend.ready.then(() => {
    ready = true;
  });
  await Promise.resolve();
  expect(ready).toBe(false);
  const labels = (): (string | undefined)[] =>
    calls.builds.map(({ descriptor }) => descriptor.label);
  expect(labels()).toEqual([
    'composite (over|bgra8unorm|none)',
    'composite (over|rgba8unorm|none)',
    'mips (replace|rgba8unorm|none)',
    'background aurora (replace|rgba8unorm|none)',
    'hero slab (over|bgra8unorm|none)',
    'hero glyph (additive|bgra8unorm|none)',
    'hero slab (over|rgba8unorm|none)',
    'hero glyph (additive|rgba8unorm|none)',
    'glyph field (replace|rgba8unorm|none)',
  ]);
  calls.finishBuilds();
  await backend.ready;
  expect(ready).toBe(true);
  // The first slide waits for none of the cards' pipelines: they build after `ready`.
  await vi.waitFor(() => {
    expect(labels().slice(STILL_FRAME_PIPELINES, STILL_FRAME_PIPELINES + 3)).toEqual(
      CARD_PIPELINES,
    );
  });
  expect(backend.cardsReady()).toBe(false);
  let built = false;
  void backend.cardsBuilt().then(() => {
    built = true;
  });
  await Promise.resolve();
  expect(built).toBe(false);
  calls.finishBuilds();
  await backend.cardsBuilt();
  expect(built).toBe(true);
  expect(backend.cardsReady()).toBe(true);
});

test('resolves null without an adapter', async () => {
  stubNavigatorGpu(null);
  const { gpu } = fakeGpu();
  const backend = await createWebgpuBackend(fakeCanvas(gpu.context), {
    background: 'aurora',
    cards: DECK_CARDS,
    onLost: () => undefined,
    onError: () => undefined,
  });
  expect(backend).toBeNull();
});

test('configures the canvas opaque in the preferred format, with timestamps when offered', async () => {
  const { gpu, calls } = fakeGpu({ timestamps: true });
  await backendOn(gpu);
  expect(calls.log.slice(0, 2)).toEqual([
    'request device with timestamp-query',
    'configure device',
  ]);
  expect(calls.configurations[0]).toMatchObject({ format: 'bgra8unorm', alphaMode: 'opaque' });
});

test('records a frame into one command encoder and submits it once', async () => {
  const { gpu, calls } = fakeGpu();
  const { backend } = await backendOn(gpu);
  await backend.ready;
  const source = texture(gpu);
  const start = calls.log.length;
  drawFrame(backend, source);
  expect(drawLines(calls, start)).toEqual([
    'texture canvas',
    'render prismdeck canvas into canvas clear',
    '  pipeline composite (over|bgra8unorm|none)',
    '  draw 4',
    'end',
    'submit 1',
  ]);
});

test('times the passes of a frame where the device has timestamps', async () => {
  const { gpu, calls } = fakeGpu({ timestamps: true });
  const { backend } = await backendOn(gpu);
  await backend.ready;
  const start = calls.log.length;
  drawFrame(backend, texture(gpu));
  expect(drawLines(calls, start)).toContain('render prismdeck canvas into canvas clear (timed)');
  expect(drawLines(calls, start)).toContain('resolve timestamps');
});

test('composites a target into another target, and fills a target’s mip chain', async () => {
  const { gpu, calls } = fakeGpu();
  const { backend } = await backendOn(gpu);
  await backend.ready;
  const source = backend.createTarget({ width: 64, height: 32 });
  const chained = backend.createTarget({ width: 64, height: 32 }, { mipmaps: true });
  const start = calls.log.length;
  backend.frame((frame) => {
    frame.pass(chained, 'keep', (pass) => {
      pass.composite(source, BOX, WHOLE, CSS);
    });
    frame.generateMips(chained);
  });
  expect(drawLines(calls, start).slice(0, 4)).toEqual([
    'render prismdeck target into prismdeck target 64×32@0 load',
    '  pipeline composite (over|rgba8unorm|none)',
    '  draw 4',
    'end',
  ]);
  expect(
    drawLines(calls, start)
      .filter((line) => line.startsWith('render'))
      .slice(1),
  ).toEqual(
    [1, 2, 3, 4, 5, 6].map(
      (level) => `render prismdeck mip level into prismdeck target 64×32@${level} clear`,
    ),
  );
});

test('a pass that composites the target it renders into throws SelfCompositeError and submits nothing', async () => {
  const { gpu, calls } = fakeGpu();
  const { backend, onError } = await backendOn(gpu);
  await backend.ready;
  const target = backend.createTarget({ width: 64, height: 32 });
  const other = backend.createTarget({ width: 64, height: 32 });
  for (const source of [target, target.texture]) {
    const start = calls.log.length;
    expect(() => {
      backend.frame((frame) => {
        frame.pass(target, 'keep', (pass) => {
          pass.composite(source, BOX, WHOLE, CSS);
        });
      });
    }).toThrow(SelfCompositeError);
    expect(drawLines(calls, start).filter((line) => line.startsWith('submit'))).toEqual([]);
  }
  // Another target, and the target into the canvas, composite as before.
  const start = calls.log.length;
  backend.frame((frame) => {
    frame.pass(target, 'keep', (pass) => {
      pass.composite(other, BOX, WHOLE, CSS);
    });
    frame.pass('canvas', { clear: BLACK }, (pass) => {
      pass.composite(target, BOX, WHOLE, CSS);
    });
  });
  expect(drawLines(calls, start).filter((line) => line === '  draw 4')).toHaveLength(2);
  expect(drawLines(calls, start)).toContain('submit 1');
  expect(onError).not.toHaveBeenCalled();
});

test('leaves out the draws into an hdr target until its pipelines are built', async () => {
  const { gpu, calls } = fakeGpu({ holdBuilds: true });
  const { backend, onError } = await backendOn(gpu);
  calls.finishBuilds();
  await backend.ready;
  const source = texture(gpu);
  const hdr = backend.createTarget({ width: 64, height: 32 }, { format: 'hdr', mipmaps: true });
  /** One frame that composites `source` into `hdr` and fills its chain. */
  const drawIntoHdr = (): void => {
    backend.frame((frame) => {
      frame.pass(hdr, { clear: BLACK }, (pass) => {
        pass.composite(source, BOX, WHOLE, CSS);
      });
      frame.generateMips(hdr);
    });
  };

  const building = calls.log.length;
  expect(drawIntoHdr).not.toThrow();
  expect(drawLines(calls, building)).toEqual([
    'render prismdeck target into prismdeck target 64×32@0 clear',
    'end',
    'submit 1',
  ]);

  calls.finishBuilds();
  await vi.waitFor(() => {
    const built = calls.log.length;
    drawIntoHdr();
    expect(drawLines(calls, built)).toContain('  pipeline composite (over|rgba16float|none)');
  });
  const start = calls.log.length;
  drawIntoHdr();
  expect(drawLines(calls, start).slice(0, 4)).toEqual([
    'render prismdeck target into prismdeck target 64×32@0 clear',
    '  pipeline composite (over|rgba16float|none)',
    '  draw 4',
    'end',
  ]);
  expect(drawLines(calls, start)).toContain('  pipeline mips (replace|rgba16float|none)');
  expect(onError).not.toHaveBeenCalled();
});

test('draws the deck background into an ldr target only, at the target size', async () => {
  const { gpu, calls } = fakeGpu();
  const { backend } = await backendOn(gpu);
  await backend.ready;
  const target = backend.createTarget({ width: 960, height: 540 });
  const start = calls.log.length;
  backend.frame((frame) => {
    frame.pass(target, 'keep', (pass) => {
      pass.background(1000, ACCENT, CENTER);
    });
    frame.pass('canvas', 'keep', (pass) => {
      expect(() => {
        pass.background(1000, ACCENT, CENTER);
      }).toThrow(FAKE_CANVAS_FORMAT);
    });
  });
  expect(drawLines(calls, start).slice(0, 4)).toEqual([
    'render prismdeck target into prismdeck target 960×540@0 load',
    '  pipeline background aurora (replace|rgba8unorm|none)',
    '  draw 3',
    'end',
  ]);
  const frameBlock = calls.writes.findLast(({ buffer }) => buffer === 'prismdeck uniforms');
  expect(frameBlock?.data.slice(0, 2)).toEqual([960, 540]);
});

test('throws from the draws of later passes, and from outside-only calls inside a pass', async () => {
  const { gpu } = fakeGpu();
  const { backend } = await backendOn(gpu);
  await backend.ready;
  const target = backend.createTarget({ width: 8, height: 8 });
  const thrown: string[] = [];
  backend.frame((frame) => {
    frame.pass('canvas', 'keep', (pass) => {
      try {
        pass.effect(0, [], CSS);
      } catch (error) {
        thrown.push(String(error));
      }
      expect(() => {
        frame.effect(0.5);
      }).toThrow('effect()');
      expect(() => backend.createTarget({ width: 8, height: 8 })).toThrow('createTarget()');
      expect(() => {
        backend.prepareTransition(target, target);
      }).toThrow('prepareTransition()');
      expect(() => {
        frame.generateMips(target);
      }).toThrow('generateMips()');
      expect(() => {
        frame.fadeBleed(target, cardFrame({ width: 8, height: 8 }, 1));
      }).toThrow('fadeBleed()');
      expect(() => {
        frame.pass(target, 'keep', () => undefined);
      }).toThrow('another pass');
    });
  });
  expect(thrown).toEqual([
    'Error: PassRecorder.effect() needs FrameRecorder.effect() earlier in the frame',
  ]);
});

test('builds the transitions after the still frame and draws one from the prepared views', async () => {
  const { gpu, calls } = fakeGpu({ holdBuilds: true });
  const { backend } = await backendOn(gpu);
  calls.finishBuilds();
  await backend.ready;
  await vi.waitFor(() => {
    expect(calls.builds.length).toBeGreaterThan(STILL_FRAME_PIPELINES);
  });
  const later = calls.builds
    .slice(STILL_FRAME_PIPELINES + CARD_PIPELINES.length)
    .map(({ descriptor }) => descriptor.label);
  // The cards', the transitions', then the effects' render pipelines, all after the still
  // frame's.
  expect(
    calls.builds
      .slice(STILL_FRAME_PIPELINES, STILL_FRAME_PIPELINES + CARD_PIPELINES.length)
      .map(({ descriptor }) => descriptor.label),
  ).toEqual(CARD_PIPELINES);
  expect(later.slice(0, SCREEN_TRANSITION_IDS.length)).toEqual(
    SCREEN_TRANSITION_IDS.map((id) => `transition ${id} (replace|${FAKE_CANVAS_FORMAT}|none)`),
  );
  expect(later.slice(SCREEN_TRANSITION_IDS.length)).toEqual([
    'particles draw (over|rgba16float|depth24plus|no-depth-write)',
    'particles place (over|rgba16float|depth24plus|no-color-write)',
    `effect layer composite (over|${FAKE_CANVAS_FORMAT}|none)`,
    `card masked face (over|${FAKE_CANVAS_FORMAT}|none)`,
    `card split face (over|${FAKE_CANVAS_FORMAT}|none)`,
    `card split back (over|${FAKE_CANVAS_FORMAT}|none)`,
  ]);
  expect(calls.computeBuilds).toHaveLength(6);
  expect(backend.effects.ready('particles')).toBe(false);
  expect(backend.transitionReady('neon-burn')).toBe(false);
  calls.finishBuilds();
  await vi.waitFor(() => {
    expect(SCREEN_TRANSITION_IDS.every((id) => backend.transitionReady(id))).toBe(true);
  });

  const from = backend.createTarget({ width: 16, height: 9 });
  const to = backend.createTarget({ width: 16, height: 9 });
  backend.prepareTransition(from, to);
  const colors = {
    from: { a: [1, 0, 0], b: [0, 1, 0], spectrum: false },
    to: { a: [0, 0, 1], b: [1, 1, 1], spectrum: false },
  } as const;
  const uniforms = transitionUniforms('scanline-wipe', 0.5, colors, 0.25, CSS);
  const start = calls.log.length;
  backend.frame((frame) => {
    frame.pass('canvas', { clear: BLACK }, (pass) => {
      pass.transition('scanline-wipe', uniforms);
    });
    frame.pass(from, 'keep', (pass) => {
      expect(() => {
        pass.transition('scanline-wipe', uniforms);
      }).toThrow('into the canvas only');
    });
  });
  expect(drawLines(calls, start)).toEqual([
    'texture canvas',
    'render prismdeck canvas into canvas clear',
    `  pipeline transition scanline-wipe (replace|${FAKE_CANVAS_FORMAT}|none)`,
    '  draw 3',
    'end',
    'render prismdeck target into prismdeck target 16×9@0 load',
    'end',
    'submit 1',
  ]);
  const pushed = calls.writes.findLast(({ buffer }) => buffer === 'prismdeck uniforms');
  expect(pushed?.data).toEqual([...uniforms]);
});

/** Whether a shader module of `label` is a transition's. */
function isTransition(label: string): boolean {
  return label.startsWith('transition ');
}

test('compiles no transition shader before the still frame’s pipelines are built', async () => {
  const { gpu, calls } = fakeGpu({ holdBuilds: true });
  const modules = vi.spyOn(gpu.device, 'createShaderModule');
  const { backend } = await backendOn(gpu);
  const compiled = (): string[] => modules.mock.calls.map(([{ label }]) => label ?? '');
  await Promise.resolve();
  expect(compiled().filter(isTransition)).toEqual([]);
  calls.finishBuilds();
  await backend.ready;
  const transitions = compiled().filter(isTransition);
  expect(transitions).toEqual(SCREEN_TRANSITION_IDS.map((id) => `transition ${id}`));
  // The transitions and the effects compile after every program of the still frame.
  const later = compiled().slice(compiled().indexOf(transitions[0] ?? ''));
  expect(later.filter(isTransition)).toEqual(transitions);
  expect(later.filter((label) => label.startsWith('particles '))).toHaveLength(4);
});

test('prepares the particles effect, records its layer and draws the cards among it on the canvas', async () => {
  const { gpu, calls } = fakeGpu();
  const { backend } = await backendOn(gpu);
  await backend.ready;
  await vi.waitFor(() => {
    expect(backend.effects.ready('particles')).toBe(true);
  });
  const card = cardFrame({ width: 64, height: 36 }, 1);
  const from = backend.createTarget(card.target, { mipmaps: true });
  const to = backend.createTarget(card.target, { mipmaps: true });
  const pose = { position: [0, 0, 0], rotation: [0, 0, 0], scale: 1 } as const;
  const state = {
    id: 'particles',
    from,
    to,
    fromPose: pose,
    toPose: pose,
    camera: () => pose,
    frame: card,
    stage: { width: 64, height: 36 },
    seed: 0.5,
  } as const;
  const stranger = { texture: texture(gpu, 'stranger'), ...card.target };
  expect(() => {
    backend.effects.prepare({ ...state, from: stranger });
  }).toThrow('not made by this backend');
  backend.effects.prepare(state);
  const start = calls.log.length;
  backend.frame((frame) => {
    frame.effect(0.5);
    frame.pass('canvas', { clear: BLACK }, (pass) => {
      pass.effect(0.25, [], CSS);
    });
  });
  const frame = drawLines(calls, start);
  const layer = frame.findIndex((line) => line.startsWith('render prismdeck effect layer'));
  const canvas = frame.findIndex((line) => line.startsWith('render prismdeck canvas'));
  expect(frame).toContain('compute particles simulate');
  expect(layer).toBeGreaterThan(frame.indexOf('compute particles simulate'));
  expect(canvas).toBeGreaterThan(layer);
  expect(frame.slice(canvas)).toContain(
    `  pipeline effect layer composite (over|${FAKE_CANVAS_FORMAT}|none)`,
  );
  backend.effects.release();
  expect(() => {
    backend.frame((recorder) => {
      recorder.effect(0.6);
    });
  }).toThrow('without being prepared');
});

test('no transition is ready while the device is lost', async () => {
  const { gpu, calls } = fakeGpu();
  const { backend, onLost } = await backendOn(gpu, null);
  await backend.ready;
  await vi.waitFor(() => {
    expect(backend.transitionReady('glitch-slit')).toBe(true);
  });
  calls.lose();
  await vi.waitFor(() => {
    expect(onLost).toHaveBeenCalledTimes(1);
  });
  expect(backend.transitionReady('glitch-slit')).toBe(false);
});

test('draws the cards into the canvas in the order given', async () => {
  const { gpu, calls } = fakeGpu();
  const { backend } = await backendOn(gpu);
  await backend.ready;
  const view = {
    transform: new Float32Array([1920, 0, 0, 0, 0, 1080, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]),
    front: true,
    depth: 1,
    nearest: 1,
  };
  const glow = { strength: 0.5, gradient: { a: [1, 0, 0], b: [0, 0, 1] } } as const;
  const draws: CardDraw[] = [
    { kind: 'back', view, box: UNIT_BOX, strength: 0.5, glow },
    { kind: 'face', face: texture(gpu, 'thumbnail'), view, box: UNIT_BOX, opacity: 1, glow },
  ];
  const start = calls.log.length;
  backend.frame((frame) => {
    frame.pass('canvas', 'keep', (pass) => {
      pass.cards(draws, CSS);
    });
  });
  expect(drawLines(calls, start)).toEqual([
    'texture canvas',
    'render prismdeck canvas into canvas load',
    '  pipeline card back (over|bgra8unorm|none)',
    '  draw 4',
    '  pipeline card face (over|bgra8unorm|none)',
    '  draw 4',
    'end',
    'submit 1',
  ]);
});

test('fades a card target across its bleed in a pass of its own that keeps the target', async () => {
  const { gpu, calls } = fakeGpu();
  const { backend } = await backendOn(gpu);
  await backend.ready;
  const card = cardFrame(CSS, 0.5);
  const target = backend.createTarget(card.target, { mipmaps: true });
  const start = calls.log.length;
  backend.frame((frame) => {
    frame.fadeBleed(target, card);
  });
  const name = `prismdeck target ${card.target.width}×${card.target.height}`;
  expect(drawLines(calls, start)).toEqual([
    `render prismdeck card bleed into ${name}@0 load`,
    '  pipeline card bleed (multiply|rgba8unorm|none)',
    '  draw 3',
    'end',
    'submit 1',
  ]);
});

test('deleteTarget destroys the texture once no frame being recorded uses it', async () => {
  const { gpu, calls } = fakeGpu();
  const { backend } = await backendOn(gpu);
  await backend.ready;
  const kept = backend.createTarget({ width: 8, height: 8 });
  const dropped = backend.createTarget({ width: 4, height: 4 });
  backend.deleteTarget(dropped);
  expect(calls.log.at(-1)).toBe('destroy prismdeck target 4×4');
  const start = calls.log.length;
  backend.frame((frame) => {
    frame.pass(kept, 'keep', () => undefined);
    backend.deleteTarget(kept);
    expect(drawLines(calls, start)).not.toContain('destroy prismdeck target 8×8');
  });
  expect(drawLines(calls, start).slice(-2)).toEqual(['submit 1', 'destroy prismdeck target 8×8']);
  // A deleted target is no longer the backend's to draw into.
  expect(() => {
    backend.frame((frame) => {
      frame.pass(kept, 'keep', () => undefined);
    });
  }).toThrow('not made by this backend');
});

test('deleteTarget forgets a target of a lost device without destroying anything', async () => {
  const { gpu, calls } = fakeGpu();
  const { backend, onLost } = await backendOn(gpu);
  await backend.ready;
  const target = backend.createTarget({ width: 8, height: 8 });
  calls.lose();
  await vi.waitFor(() => {
    expect(onLost).toHaveBeenCalledTimes(1);
  });
  const start = calls.log.length;
  backend.deleteTarget(target);
  expect(drawLines(calls, start)).toEqual([]);
});

test('a lost device stops drawing, calls onLost, and restore() configures a new device', async () => {
  const first = fakeGpu({ name: 'first' });
  const second = fakeGpu({ name: 'second' });
  const { backend, onLost } = await backendOn(first.gpu, second.gpu);
  await backend.ready;
  first.calls.lose();
  await vi.waitFor(() => {
    expect(onLost).toHaveBeenCalledTimes(1);
  });
  const start = first.calls.log.length;
  drawFrame(backend, texture(first.gpu));
  expect(drawLines(first.calls, start).filter((line) => line !== 'texture snapshot')).toEqual([]);
  expect(() => backend.createTarget({ width: 8, height: 8 })).toThrow('no WebGPU device');

  await expect(backend.restore()).resolves.toBe(true);
  expect(first.calls.configurations.map(({ device }) => device)).toEqual([
    first.gpu.device,
    second.gpu.device,
  ]);
  drawFrame(backend, texture(second.gpu));
  expect(second.calls.log.at(-1)).toBe('submit 1');
  expect(onLost).toHaveBeenCalledTimes(1);
});

test('a restored device rebuilds the still frame with the background the backend was made with', async () => {
  const first = fakeGpu({ name: 'first' });
  const second = fakeGpu({ name: 'second' });
  const { backend, onLost } = await backendDrawing('nebula', first.gpu, second.gpu);
  await backend.ready;
  first.calls.lose();
  await vi.waitFor(() => {
    expect(onLost).toHaveBeenCalledTimes(1);
  });

  await expect(backend.restore()).resolves.toBe(true);
  expect(
    second.calls.builds
      .map(({ descriptor }) => descriptor.label)
      .filter((label) => label?.startsWith('background ')),
  ).toEqual(['background nebula (replace|rgba8unorm|none)']);
  const target = backend.createTarget({ width: 960, height: 540 });
  const start = second.calls.log.length;
  backend.frame((frame) => {
    frame.pass(target, 'keep', (pass) => {
      pass.background(1000, ACCENT, CENTER);
    });
  });
  expect(drawLines(second.calls, start)).toContain(
    '  pipeline background nebula (replace|rgba8unorm|none)',
  );
});

/** The pipeline lines of a frame that draws the background into a new ldr target. */
function backgroundLines(backend: StageBackend, calls: FakeCalls): string[] {
  const target = backend.createTarget({ width: 960, height: 540 });
  const start = calls.log.length;
  backend.frame((frame) => {
    frame.pass(target, 'keep', (pass) => {
      pass.background(1000, ACCENT, CENTER);
    });
  });
  return drawLines(calls, start).filter((line) => line.startsWith('  pipeline '));
}

test('setBackground draws the new background once its pipeline is built, the old one until then', async () => {
  const { gpu, calls } = fakeGpu({ holdBuilds: true });
  const { backend, onError } = await backendOn(gpu);
  calls.finishBuilds();
  await backend.ready;

  backend.setBackground('bokeh');
  expect(calls.builds.at(-1)?.descriptor.label).toBe('background bokeh (replace|rgba8unorm|none)');
  expect(backgroundLines(backend, calls)).toEqual([
    '  pipeline background aurora (replace|rgba8unorm|none)',
  ]);
  calls.finishBuilds();
  await vi.waitFor(() => {
    expect(backgroundLines(backend, calls)).toEqual([
      '  pipeline background bokeh (replace|rgba8unorm|none)',
    ]);
  });
  expect(onError).not.toHaveBeenCalled();
});

test('a restored device builds and draws the background that setBackground set last', async () => {
  const first = fakeGpu({ name: 'first' });
  const second = fakeGpu({ name: 'second' });
  const { backend, onLost } = await backendDrawing('nebula', first.gpu, second.gpu);
  await backend.ready;
  first.calls.lose();
  await vi.waitFor(() => {
    expect(onLost).toHaveBeenCalledTimes(1);
  });
  backend.setBackground('bokeh');

  await expect(backend.restore()).resolves.toBe(true);
  expect(
    second.calls.builds
      .map(({ descriptor }) => descriptor.label)
      .filter((label) => label?.startsWith('background ')),
  ).toEqual(['background bokeh (replace|rgba8unorm|none)']);
  expect(backgroundLines(backend, second.calls)).toEqual([
    '  pipeline background bokeh (replace|rgba8unorm|none)',
  ]);
});

test('a restore draws the background that setBackground set while its still frame was built', async () => {
  const first = fakeGpu({ name: 'first' });
  const second = fakeGpu({ name: 'second', holdBuilds: true });
  const { backend, onLost } = await backendDrawing('nebula', first.gpu, second.gpu);
  await backend.ready;
  first.calls.lose();
  await vi.waitFor(() => {
    expect(onLost).toHaveBeenCalledTimes(1);
  });
  const restoring = backend.restore();
  await vi.waitFor(() => {
    expect(second.calls.builds).not.toHaveLength(0);
  });
  backend.setBackground('bokeh');
  second.calls.finishBuilds();
  await expect(restoring).resolves.toBe(true);

  second.calls.finishBuilds();
  await vi.waitFor(() => {
    expect(backgroundLines(backend, second.calls)).toEqual([
      '  pipeline background bokeh (replace|rgba8unorm|none)',
    ]);
  });
});

test('a restore holds the uniforms of the card count that setCardCount set while its still frame was built', async () => {
  const first = fakeGpu({ name: 'first' });
  const second = fakeGpu({ name: 'second', holdBuilds: true });
  const { backend, onLost, onError } = await backendOn(first.gpu, second.gpu);
  await backend.ready;
  first.calls.lose();
  await vi.waitFor(() => {
    expect(onLost).toHaveBeenCalledTimes(1);
  });
  const restoring = backend.restore();
  await vi.waitUntil(() => second.calls.builds.length === STILL_FRAME_PIPELINES);
  backend.setCardCount(LARGE_DECK_CARDS);
  second.calls.finishBuilds();
  await expect(restoring).resolves.toBe(true);

  // One composite per card of the larger deck: more uniform blocks than a ring of the
  // smaller deck holds.
  const snapshot = texture(second.gpu);
  expect(() => {
    backend.frame((frame) => {
      frame.pass('canvas', { clear: BLACK }, (pass) => {
        for (let card = 0; card < LARGE_DECK_CARDS; card += 1) {
          pass.composite(snapshot, BOX, WHOLE, CSS);
        }
      });
    });
  }).not.toThrow();
  expect(second.calls.log.at(-1)).toBe('submit 1');
  expect(onError).not.toHaveBeenCalled();
});

test('restore() resolves false without an adapter and true while the device draws', async () => {
  const { gpu, calls } = fakeGpu();
  const { backend } = await backendOn(gpu, null);
  await backend.ready;
  await expect(backend.restore()).resolves.toBe(true);
  calls.lose();
  await vi.waitFor(async () => {
    await expect(backend.restore()).resolves.toBe(false);
  });
});

test('reports an error the device raises later to onError', async () => {
  const { gpu, calls } = fakeGpu();
  const { backend, onError } = await backendOn(gpu);
  await backend.ready;
  calls.raise('a validation error');
  expect(onError).toHaveBeenCalledTimes(1);
  expect(String(onError.mock.calls[0]?.[0])).toContain('a validation error');
});

/** A backend on `first` whose device is lost, with `restores` as the GPUs of its restores. */
async function backendLost(first: ReturnType<typeof fakeGpu>, ...restores: readonly Gpu[]) {
  const made = await backendOn(first.gpu, ...restores);
  await made.backend.ready;
  first.calls.lose();
  await vi.waitFor(() => {
    expect(made.onLost).toHaveBeenCalledTimes(1);
  });
  return made;
}

test('restore() called again while a restore runs returns the same restore, which asks for one device', async () => {
  const first = fakeGpu({ name: 'first' });
  const second = fakeGpu({ name: 'second', holdBuilds: true });
  const third = fakeGpu({ name: 'third' });
  const { backend, onError } = await backendLost(first, second.gpu, third.gpu);
  const restoring = backend.restore();
  expect(backend.restore()).toBe(restoring);
  await vi.waitUntil(() => second.calls.builds.length === STILL_FRAME_PIPELINES);
  expect(backend.restore()).toBe(restoring);
  second.calls.finishBuilds();
  await expect(restoring).resolves.toBe(true);
  expect(third.calls.log).toEqual([]);
  expect(first.calls.configurations.map(({ device }) => device)).toEqual([
    first.gpu.device,
    second.gpu.device,
  ]);
  drawFrame(backend, texture(second.gpu));
  expect(second.calls.log.at(-1)).toBe('submit 1');
  expect(onError).not.toHaveBeenCalled();
});

test('restore() resolves false when its new device is lost while its pipelines build', async () => {
  const first = fakeGpu({ name: 'first' });
  const second = fakeGpu({ name: 'second', holdBuilds: true });
  const third = fakeGpu({ name: 'third' });
  const { backend, onLost, onError } = await backendLost(first, second.gpu, third.gpu);
  const restoring = backend.restore();
  await vi.waitUntil(() => second.calls.builds.length === STILL_FRAME_PIPELINES);
  second.calls.lose();
  second.calls.finishBuilds();
  await expect(restoring).resolves.toBe(false);
  // The new device never drew: its loss is not a second loss of the stage's device.
  expect(onLost).toHaveBeenCalledTimes(1);
  expect(onError).not.toHaveBeenCalled();
  const start = second.calls.log.length;
  drawFrame(backend, texture(second.gpu));
  expect(drawLines(second.calls, start)).toEqual(['texture snapshot']);
  expect(() => backend.createTarget({ width: 8, height: 8 })).toThrow('no WebGPU device');

  // A later restore asks for a device again.
  await expect(backend.restore()).resolves.toBe(true);
  drawFrame(backend, texture(third.gpu));
  expect(third.calls.log.at(-1)).toBe('submit 1');
});

test('reports nothing a device reports after the backend destroyed it', async () => {
  // A restore whose still-frame pipeline fails destroys its new device.
  const first = fakeGpu({ name: 'first' });
  const second = fakeGpu({ name: 'second', holdBuilds: true });
  const { backend, onError } = await backendLost(first, second.gpu);
  const restoring = backend.restore();
  await vi.waitUntil(() => second.calls.builds.length === STILL_FRAME_PIPELINES);
  const failure = new Error('the shader failed');
  second.calls.finishBuilds(failure);
  await expect(restoring).rejects.toBe(failure);
  expect(second.calls.log.at(-1)).toBe('destroy second');
  second.calls.raise('a validation error');
  expect(onError).not.toHaveBeenCalled();

  // `dispose()` destroys the device drawn with; an allocation that failed before reports late.
  const third = fakeGpu({ name: 'third' });
  const disposed = await backendOn(third.gpu);
  await disposed.backend.ready;
  third.calls.runOutOfMemory('out of memory');
  disposed.backend.createTarget({ width: 8, height: 8 });
  disposed.backend.dispose();
  await nextTask();
  expect(third.calls.log.at(-1)).toBe('destroy third');
  third.calls.raise('a validation error');
  await Promise.resolve();
  expect(disposed.onError).not.toHaveBeenCalled();
});

test('reports a target the device could not allocate to onError', async () => {
  const { gpu, calls } = fakeGpu();
  const { backend, onError } = await backendOn(gpu);
  await backend.ready;
  backend.createTarget({ width: 8, height: 8 });
  calls.runOutOfMemory('out of video memory');
  const target = backend.createTarget({ width: 8192, height: 8192 });
  await vi.waitFor(() => {
    expect(onError).toHaveBeenCalledTimes(1);
  });
  const [error] = onError.mock.calls[0] ?? [];
  expect(error).toBeInstanceOf(Error);
  expect(String(error)).toContain(
    'The stage could not allocate a 8192×8192 target: out of video memory',
  );
  expect(Reflect.get(Object(error), 'cause')).toMatchObject({
    name: 'GPUOutOfMemoryError',
    message: 'out of video memory',
  });
  // The target is given out still: its texture is invalid, and the stage stops on onError.
  expect(target).toMatchObject({ width: 8192, height: 8192 });
  expect(calls.log.filter((line) => line === 'push error scope out-of-memory')).toHaveLength(2);
});

test('rejects ready and destroys the device when a still-frame pipeline fails', async () => {
  const { gpu, calls } = fakeGpu({ holdBuilds: true });
  const { backend, onLost } = await backendOn(gpu);
  const failure = new Error('the shader failed');
  calls.finishBuilds(failure);
  await expect(backend.ready).rejects.toBe(failure);
  expect(calls.log).toContain('destroy device');
  await Promise.resolve();
  expect(onLost).not.toHaveBeenCalled();
});

test('dispose destroys the device in a separate task', async () => {
  vi.useFakeTimers();
  const { gpu, calls } = fakeGpu();
  const { backend, onLost } = await backendOn(gpu);
  await backend.ready;
  const setTimeoutSpy = vi.spyOn(globalThis, 'setTimeout');
  backend.dispose();
  expect(setTimeoutSpy).toHaveBeenCalledWith(expect.any(Function), 0);
  expect(calls.log).not.toContain('destroy device');
  vi.runAllTimers();
  expect(calls.log.slice(-2)).toEqual(['unconfigure', 'destroy device']);
  await Promise.resolve();
  expect(onLost).not.toHaveBeenCalled();
  const start = calls.log.length;
  drawFrame(backend, texture(gpu));
  expect(drawLines(calls, start)).toEqual(['texture snapshot']);
});

test('dispose after a lost device unconfigures the canvas in a separate task', async () => {
  const { gpu, calls } = fakeGpu();
  const { backend, onLost } = await backendOn(gpu);
  await backend.ready;
  calls.lose();
  await vi.waitFor(() => {
    expect(onLost).toHaveBeenCalledTimes(1);
  });
  vi.useFakeTimers();
  const start = calls.log.length;
  backend.dispose();
  expect(drawLines(calls, start)).toEqual([]);
  vi.runAllTimers();
  expect(drawLines(calls, start)).toEqual(['unconfigure']);
});

/** Lets the task that `dispose()` leaves run. */
async function nextTask(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0));
}

test.each([
  ['asks for a device', false],
  ['builds the pipelines', true],
])('dispose while a restore %s leaves the canvas unconfigured', async (_, holdBuilds) => {
  const first = fakeGpu({ name: 'first' });
  const second = fakeGpu({ name: 'second', holdBuilds });
  const { backend, onLost } = await backendOn(first.gpu);
  await backend.ready;
  first.calls.lose();
  await vi.waitFor(() => {
    expect(onLost).toHaveBeenCalledTimes(1);
  });
  // The restore's adapter arrives when the test hands it over.
  const adapter = Promise.withResolvers<GPUAdapter>();
  vi.stubGlobal('navigator', {
    gpu: {
      requestAdapter: () => adapter.promise,
      getPreferredCanvasFormat: () => FAKE_CANVAS_FORMAT,
    },
  });
  const restored = backend.restore();
  if (holdBuilds) {
    adapter.resolve(second.gpu.adapter);
    await vi.waitUntil(() => second.calls.builds.length === STILL_FRAME_PIPELINES);
    backend.dispose();
    await nextTask();
    second.calls.finishBuilds();
  } else {
    backend.dispose();
    await nextTask();
    adapter.resolve(second.gpu.adapter);
  }
  await expect(restored).resolves.toBe(false);
  // The canvas context is the first GPU's fake, so its log holds every configuration.
  const { log } = first.calls;
  expect(log).toContain('configure second');
  expect(log.lastIndexOf('unconfigure')).toBeGreaterThan(log.lastIndexOf('configure second'));
  expect(second.calls.log.at(-1)).toBe('destroy second');
});

// ---------- No GPU object in a move's frames ----------

/** The device's calls that make a GPU object; a frame makes only its command encoder. */
const MAKERS = [
  'createTexture',
  'createBuffer',
  'createSampler',
  'createBindGroup',
  'createBindGroupLayout',
  'createPipelineLayout',
  'createShaderModule',
  'createQuerySet',
  'createRenderPipelineAsync',
  'createComputePipelineAsync',
] as const;

/** The label of a descriptor a fake was called with. */
function descriptorLabel(descriptor: unknown): string {
  const label: unknown = Reflect.get(Object(descriptor), 'label');
  return typeof label === 'string' ? label : '?';
}

/**
 * Watches what the device of `gpu` makes: each call of MAKERS, and each view of a texture it
 * made (the canvas's texture of a frame, which the frame acquires and views, is the context's).
 * `during(run)` lists, by call and label, what `run` made.
 */
function watchMakers(gpu: Gpu) {
  const { device } = gpu;
  const spies = MAKERS.map((name) => ({ name, spy: vi.spyOn(device, name) }));
  const textures = vi.spyOn(device, 'createTexture');
  const views = new Map<GPUTexture, { readonly mock: { readonly calls: readonly unknown[] } }>();
  return {
    during(run: () => void): string[] {
      for (const result of textures.mock.results) {
        if (result.type === 'return' && !views.has(result.value)) {
          views.set(result.value, vi.spyOn(result.value, 'createView'));
        }
      }
      const calls = spies.map(({ spy }) => spy.mock.calls.length);
      const viewed = [...views].map(([made, spy]) => [made, spy.mock.calls.length] as const);
      run();
      return [
        ...spies.flatMap(({ name, spy }, index) =>
          spy.mock.calls
            .slice(calls[index])
            .map(([descriptor]) => `${name} ${descriptorLabel(descriptor)}`),
        ),
        ...viewed.flatMap(([made, count]) =>
          Array.from(
            { length: (views.get(made)?.mock.calls.length ?? count) - count },
            () => `createView ${made.label}`,
          ),
        ),
      ];
    },
  };
}

const TRANSPARENT = [0, 0, 0, 0] as const;
/** A small stage, so the effect's grid stays small. */
const MOVE_CSS = { width: 64, height: 36 };
const MOVE_POSE = { position: [0, 0, 0], rotation: [0, 0, 0], scale: 1 } as const;
const MOVE_VIEW = {
  transform: new Float32Array([64, 0, 0, 0, 0, 36, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]),
  front: true,
  depth: 1,
  nearest: 1,
};
const MOVE_GLOW = { strength: 0.5, gradient: { a: [1, 0, 0], b: [0, 0, 1] } } as const;

/** A drawable element: the fake canvas snapshots any object. */
function drawable(name: string): Element {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- a key of the store only
  return { name } as unknown as Element;
}

/** Uploads `element` as a paint does, outside any frame; returns its snapshot's texture. */
function uploaded(backend: StageBackend, element: Element): GPUTexture {
  backend.store.upload(element, { mipmaps: false });
  const snapshot = backend.store.snapshot(element);
  if (snapshot === null) {
    throw new Error('an uploaded element has a snapshot');
  }
  return snapshot.texture;
}

/** Composes `snapshot` into the card target `target` laid out as `card`, as a move does. */
function compose(
  frame: FrameRecorder,
  target: Target,
  card: CardFrame,
  snapshot: GPUTexture,
): void {
  frame.pass(target, { clear: TRANSPARENT }, (pass) => {
    pass.composite(snapshot, { ...card.bleedPx, ...MOVE_CSS }, WHOLE, card.css);
  });
  frame.fadeBleed(target, card);
  frame.generateMips(target);
}

/** The draw of the face `face` over the stage, masked with `mask` when given. */
function faceOf(face: GPUTexture, mask?: CardMaskSide): CardDraw {
  const draw = { face, view: MOVE_VIEW, box: UNIT_BOX, opacity: 1, glow: MOVE_GLOW };
  return mask === undefined ? { ...draw, kind: 'face' } : { ...draw, kind: 'face', mask };
}

/** The card targets of a move, laid out as `card`, as the stage makes them. */
function cardTargets(backend: StageBackend, card: CardFrame): CardTargetPair {
  return {
    from: backend.createTarget(card.target, { mipmaps: true }),
    to: backend.createTarget(card.target, { mipmaps: true }),
  };
}

/**
 * A backend of a deck of `cards` cards on a fake GPU, watched, with every transition and
 * effect built, showing the snapshot of `shown` at rest; `next` is uploaded, never drawn yet.
 */
async function stageAtRest(cards = DECK_CARDS) {
  const { gpu, calls } = fakeGpu();
  const watch = watchMakers(gpu);
  const { backend } = await backendOfDeck({ background: 'aurora', cards }, [gpu]);
  await backend.ready;
  await vi.waitFor(() => {
    expect(backend.effects.ready('particles')).toBe(true);
    expect(SCREEN_TRANSITION_IDS.every((id) => backend.transitionReady(id))).toBe(true);
  });
  const shown = uploaded(backend, drawable('shown'));
  const next = uploaded(backend, drawable('next'));
  drawFrame(backend, shown);
  return { backend, watch, shown, next, gpu, calls };
}

type MovingStage = Awaited<ReturnType<typeof stageAtRest>>;

/**
 * The particles move from `shown` to `next` on `targets`, as the stage records it: both cards
 * composed in a frame of their own, the effect prepared, then three frames that compose the
 * card flown to and draw the cards among the layer, with `others` (thumbnails) unmasked. Lists
 * what each frame made.
 */
function particlesMove(
  stage: MovingStage,
  targets: CardTargetPair,
  card: CardFrame,
  others: readonly GPUTexture[] = [],
): string[][] {
  const { backend, watch, shown, next } = stage;
  const { from, to } = targets;
  const made = [
    watch.during(() => {
      backend.frame((frame) => {
        compose(frame, from, card, shown);
        compose(frame, to, card, next);
      });
    }),
  ];
  backend.effects.prepare({
    id: 'particles',
    from,
    to,
    fromPose: MOVE_POSE,
    toPose: MOVE_POSE,
    camera: () => MOVE_POSE,
    frame: card,
    stage: MOVE_CSS,
    seed: 0.5,
  });
  const draws = [
    faceOf(from.texture, 'from'),
    faceOf(to.texture, 'to'),
    ...others.map((face) => faceOf(face)),
  ];
  for (const t of [0.1, 0.5, 0.9]) {
    made.push(
      watch.during(() => {
        backend.frame((frame) => {
          compose(frame, to, card, next);
          frame.effect(t);
          frame.pass('canvas', { clear: BLACK }, (pass) => {
            pass.effect(0.5, draws, MOVE_CSS);
          });
        });
      }),
    );
  }
  backend.effects.release();
  return made;
}

/**
 * A camera move from `shown` to `next` on `targets`, readied as the stage readies it, then
 * recorded as the stage records it: both cards composed in its first frame, the card flown to
 * in every later one, and the cards drawn with `others` (thumbnails). Lists what each frame
 * made.
 */
function swoopMove(
  stage: MovingStage,
  targets: CardTargetPair,
  card: CardFrame,
  others: readonly GPUTexture[] = [],
): string[][] {
  const { backend, watch, shown, next } = stage;
  const { from, to } = targets;
  backend.prepareCards([from, to]);
  const draws = [faceOf(from.texture), faceOf(to.texture), ...others.map((face) => faceOf(face))];
  return [0, 0.5, 1].map((t) =>
    watch.during(() => {
      backend.frame((frame) => {
        if (t === 0) {
          compose(frame, from, card, shown);
        }
        compose(frame, to, card, next);
        frame.pass('canvas', { clear: BLACK }, (pass) => {
          pass.cards(draws, MOVE_CSS);
        });
      });
    }),
  );
}

/** What the preparing frame and the three frames of a particles move make: nothing. */
const NOTHING_IN_PARTICLES = [[], [], [], []];
/** What the three frames of a camera move make: nothing. */
const NOTHING_IN_SWOOP = [[], [], []];

test('a first particles move makes no GPU object in its frames, the one composing its cards included', async () => {
  const stage = await stageAtRest();
  const card = cardFrame(MOVE_CSS, 1);
  expect(particlesMove(stage, cardTargets(stage.backend, card), card)).toEqual(
    NOTHING_IN_PARTICLES,
  );
});

test.each([
  ['particles', particlesMove, NOTHING_IN_PARTICLES],
  ['swoop', swoopMove, NOTHING_IN_SWOOP],
])(
  'a %s move on card targets made anew makes no GPU object in its frames',
  async (_, move, nothing) => {
    const stage = await stageAtRest();
    const { backend } = stage;
    const card = cardFrame(MOVE_CSS, 1);
    const first = cardTargets(backend, card);
    move(stage, first, card);
    // A new backing store makes the card targets anew, as a restored device does.
    backend.deleteTarget(first.from);
    backend.deleteTarget(first.to);
    const larger = cardFrame(MOVE_CSS, 2);
    expect(move(stage, cardTargets(backend, larger), larger)).toEqual(nothing);
  },
);

test('a particles move after the effect’s storage was freed makes it anew outside its frames', async () => {
  const stage = await stageAtRest();
  const { backend } = stage;
  const card = cardFrame(MOVE_CSS, 1);
  const targets = cardTargets(backend, card);
  particlesMove(stage, targets, card);
  const { calls } = stage;
  const start = calls.log.length;
  backend.effects.free();
  expect(drawLines(calls, start)).toContain('destroy particles counts');
  expect(drawLines(calls, start)).toContain('destroy particles links');
  expect(backend.effects.ready('particles')).toBe(true);
  expect(particlesMove(stage, targets, card)).toEqual(NOTHING_IN_PARTICLES);
});

test('dispose frees the effect’s storage and its layer, then destroys the device', async () => {
  const stage = await stageAtRest();
  const { backend, calls } = stage;
  const card = cardFrame(MOVE_CSS, 1);
  const layer = effectLayerSize(card);
  particlesMove(stage, cardTargets(backend, card), card);
  vi.useFakeTimers();
  const start = calls.log.length;
  backend.dispose();
  vi.runAllTimers();
  const disposed = drawLines(calls, start);
  const device = disposed.indexOf('destroy device');
  expect(device).toBeGreaterThanOrEqual(0);
  const freed = [
    'destroy particles counts',
    'destroy particles links',
    `destroy prismdeck effect layer ${layer.width}×${layer.height}`,
    `destroy prismdeck effect layer ${layer.width}×${layer.height} depth`,
  ];
  // Each is freed, before the device goes.
  expect(freed.filter((line) => !disposed.slice(0, device).includes(line))).toEqual([]);
});

test('a move that shows a thumbnail for the first time makes no GPU object in its frames', async () => {
  const stage = await stageAtRest();
  const { backend } = stage;
  // The thumbnail is captured at rest, from a slide on the shelf.
  const studio = studioOf(backend);
  const shelf = uploaded(backend, drawable('shelf'));
  const thumbnailCard = thumbnailFrame(MOVE_CSS, 4);
  const thumbnail = studio.createTarget(thumbnailCard.target);
  studio.compose(thumbnail, thumbnailCard, (pass) => {
    pass.composite(shelf, { ...thumbnailCard.bleedPx, ...MOVE_CSS }, WHOLE, thumbnailCard.css);
  });
  const card = cardFrame(MOVE_CSS, 1);
  const targets = cardTargets(backend, card);
  expect(swoopMove(stage, targets, card, [thumbnail.texture])).toEqual(NOTHING_IN_SWOOP);
  const another = studio.createTarget(thumbnailCard.target);
  studio.compose(another, thumbnailCard, (pass) => {
    pass.composite(shelf, { ...thumbnailCard.bleedPx, ...MOVE_CSS }, WHOLE, thumbnailCard.css);
  });
  expect(particlesMove(stage, targets, card, [another.texture])).toEqual(NOTHING_IN_PARTICLES);
});

/**
 * The texture of a thumbnail captured at rest from a slide on the shelf, readied as a card's
 * face, as the stage captures one.
 */
function capturedThumbnail(stage: MovingStage): GPUTexture {
  const { backend } = stage;
  const studio = studioOf(backend);
  const shelf = uploaded(backend, drawable('shelf'));
  const card = thumbnailFrame(MOVE_CSS, 4);
  const thumbnail = studio.createTarget(card.target);
  studio.compose(thumbnail, card, (pass) => {
    pass.composite(shelf, { ...card.bleedPx, ...MOVE_CSS }, WHOLE, card.css);
  });
  return thumbnail.texture;
}

/** The draws of split faces (thumbnails among an effect layer) logged from `start` on. */
function splitFaceDraws(stage: MovingStage, start: number): number {
  return drawLines(stage.calls, start).filter((line) =>
    line.startsWith('  pipeline card split face'),
  ).length;
}

test('a particles move of a deck of 600 cards draws every thumbnail behind its layer and before it', async () => {
  const stage = await stageAtRest(LARGE_DECK_CARDS);
  const thumbnail = capturedThumbnail(stage);
  const card = cardFrame(MOVE_CSS, 1);
  const others = Array.from({ length: LARGE_DECK_CARDS - 2 }, () => thumbnail);
  const start = stage.calls.log.length;
  expect(particlesMove(stage, cardTargets(stage.backend, card), card, others)).toEqual(
    NOTHING_IN_PARTICLES,
  );
  // Three frames, each drawing every other card twice.
  expect(splitFaceDraws(stage, start)).toBe(3 * 2 * others.length);
});

test('a deck update that adds cards grows the uniform ring and remakes its bind groups outside the frames', async () => {
  const stage = await stageAtRest();
  const { backend, gpu, watch, shown, next } = stage;
  const card = cardFrame(MOVE_CSS, 1);
  const targets = cardTargets(backend, card);
  const thumbnail = capturedThumbnail(stage);
  backend.frame((frame) => {
    compose(frame, targets.from, card, shown);
    compose(frame, targets.to, card, next);
  });
  backend.effects.prepare({
    id: 'particles',
    ...targets,
    fromPose: MOVE_POSE,
    toPose: MOVE_POSE,
    camera: () => MOVE_POSE,
    frame: card,
    stage: MOVE_CSS,
    seed: 0.5,
  });
  // The deck grows while a move runs, between two of its frames.
  const buffers = vi.spyOn(gpu.device, 'createBuffer');
  const groups = vi.spyOn(gpu.device, 'createBindGroup');
  const groupsBefore = groups.mock.calls.length;
  const made = watch.during(() => {
    backend.setCardCount(LARGE_DECK_CARDS);
  });
  expect(made.filter((line) => line.startsWith('createBuffer'))).toEqual([
    'createBuffer prismdeck uniforms',
  ]);
  expect(made.filter((line) => line.startsWith('createBindGroup')).toSorted()).toEqual(
    [
      'prismdeck composite frame',
      'prismdeck background aurora',
      'prismdeck hero slab',
      'prismdeck hero glyph',
      'prismdeck glyph field',
      'card face frame',
      'card back frame',
      'card bleed frame',
      // The cards among the layer of the move that runs.
      'card masked face frame',
      'card split face frame',
      'card split back frame',
      'prismdeck transition frame',
      'effect layer composite frame',
    ]
      .map((label) => `createBindGroup ${label}`)
      .toSorted(),
  );
  // Each group it made binds the new ring at binding 0.
  const ring: unknown = buffers.mock.results.at(-1)?.value;
  const elsewhere = groups.mock.calls.slice(groupsBefore).filter(([descriptor]) => {
    const block = [...descriptor.entries].find(({ binding }) => binding === 0)?.resource;
    return Reflect.get(Object(block), 'buffer') !== ring;
  });
  expect(elsewhere.map(([descriptor]) => descriptor.label)).toEqual([]);
  const others = Array.from({ length: LARGE_DECK_CARDS - 2 }, () => thumbnail);
  const draws = [
    faceOf(targets.from.texture, 'from'),
    faceOf(targets.to.texture, 'to'),
    ...others.map((face) => faceOf(face)),
  ];
  const start = stage.calls.log.length;
  expect(
    watch.during(() => {
      backend.frame((frame) => {
        frame.effect(0.5);
        frame.pass('canvas', { clear: BLACK }, (pass) => {
          pass.effect(0.5, draws, MOVE_CSS);
        });
      });
    }),
  ).toEqual([]);
  expect(splitFaceDraws(stage, start)).toBe(2 * others.length);
  backend.effects.release();
  // A smaller deck keeps the ring; a later move prepares its groups of the new ring.
  expect(
    watch.during(() => {
      backend.setCardCount(DECK_CARDS);
    }),
  ).toEqual([]);
  const later = stage.calls.log.length;
  expect(particlesMove(stage, targets, card, others)).toEqual(NOTHING_IN_PARTICLES);
  expect(splitFaceDraws(stage, later)).toBe(3 * 2 * others.length);
});

test('a screen-space move makes no GPU object in its frames', async () => {
  const stage = await stageAtRest();
  const { backend, watch, shown, next } = stage;
  // The background's target, drawn and composited at rest as the still frame does.
  const background = backend.createTarget({ width: 32, height: 18 });
  const drawBackground = (frame: FrameRecorder): void => {
    frame.pass(background, { clear: BLACK }, (pass) => {
      pass.background(0, ACCENT, CENTER);
    });
  };
  backend.frame((frame) => {
    drawBackground(frame);
    frame.pass('canvas', { clear: BLACK }, (pass) => {
      pass.composite(background, BOX, WHOLE, CSS);
      pass.composite(shown, BOX, WHOLE, CSS);
    });
  });
  const views = {
    from: backend.createTarget({ width: 64, height: 36 }),
    to: backend.createTarget({ width: 64, height: 36 }),
  };
  backend.prepareTransition(views.from, views.to);
  const colors = {
    from: { a: [1, 0, 0], b: [0, 1, 0], spectrum: false },
    to: { a: [0, 0, 1], b: [1, 1, 1], spectrum: false },
  } as const;
  const made = [0.1, 0.5, 0.9].map((t) =>
    watch.during(() => {
      backend.frame((frame) => {
        for (const [view, snapshot] of [
          [views.from, shown],
          [views.to, next],
        ] as const) {
          drawBackground(frame);
          frame.pass(view, { clear: BLACK }, (pass) => {
            pass.composite(background, BOX, WHOLE, CSS);
            pass.composite(snapshot, BOX, WHOLE, CSS);
          });
        }
        frame.pass('canvas', { clear: BLACK }, (pass) => {
          pass.transition('glitch-slit', transitionUniforms('glitch-slit', t, colors, 0.5, CSS));
        });
      });
    }),
  );
  expect(made).toEqual(NOTHING_IN_SWOOP);
});

test('a frame at rest that draws the slab and the glyph makes no GPU object, its first included', async () => {
  const stage = await stageAtRest();
  const { backend, watch } = stage;
  const slab = drawable('slab');
  const glyph = drawable('glyph');
  // Copied as a paint copies them: their groups are made then, outside the frames.
  uploaded(backend, slab);
  uploaded(backend, glyph);
  const colors = { a: [1, 0, 0], b: [0, 0, 1] } as const;
  const frameAt = (timeMs: number): string[] =>
    watch.during(() => {
      backend.frame((frame) => {
        frame.pass('canvas', { clear: BLACK }, (pass) => {
          pass.slab({
            element: slab,
            box: BOX,
            unitPx: 1,
            pose: { x: 0, y: 0 },
            light: { x: 0, y: 0 },
            colors,
            timeMs,
            canvas: CSS,
          });
        });
      });
    });
  expect([0, 16, 32].map(frameAt)).toEqual([[], [], []]);
  // The glyph builds its distance field once per upload, in a command buffer of its own.
  const glyphAt = (): string[] =>
    watch.during(() => {
      backend.frame((frame) => {
        frame.pass('canvas', { clear: BLACK }, (pass) => {
          pass.glyph({ element: glyph, box: BOX, unitPx: 1, colors, level: 1, canvas: CSS });
        });
      });
    });
  glyphAt();
  expect([glyphAt(), glyphAt()]).toEqual([[], []]);
});

test('hands the same recorder to every frame and the same recorder to every pass', async () => {
  const { gpu } = fakeGpu();
  const { backend } = await backendOn(gpu);
  await backend.ready;
  const target = backend.createTarget({ width: 4, height: 4 });
  const frames = new Set<FrameRecorder>();
  const passes = new Set<PassRecorder>();
  let kept: PassRecorder | null = null;
  for (let index = 0; index < 3; index += 1) {
    backend.frame((frame) => {
      frames.add(frame);
      frame.pass(target, { clear: BLACK }, (pass) => {
        passes.add(pass);
        kept = pass;
      });
      frame.pass('canvas', 'keep', (pass) => {
        passes.add(pass);
      });
    });
  }
  expect(frames.size).toBe(1);
  expect(passes.size).toBe(1);
  // It records only while it is handed out.
  expect(() => {
    kept?.composite(texture(gpu), BOX, WHOLE, CSS);
  }).toThrow(/outside the pass/);
  const [frame] = frames;
  expect(() => {
    frame?.generateMips(target);
  }).toThrow(/outside the frame/);
});

test('prepareCards throws inside a pass and for a target the backend did not make', async () => {
  const { gpu } = fakeGpu();
  const { backend } = await backendOn(gpu);
  await backend.ready;
  const target = backend.createTarget({ width: 16, height: 9 }, { mipmaps: true });
  const stranger = { texture: texture(gpu, 'stranger'), width: 4, height: 4 };
  expect(() => {
    backend.prepareCards([stranger]);
  }).toThrow('not made by this backend');
  backend.frame((frame) => {
    frame.pass('canvas', 'keep', () => {
      expect(() => {
        backend.prepareCards([target]);
      }).toThrow('prepareCards()');
    });
  });
});
