import {
  FAKE_CANVAS_FORMAT,
  type FakeCalls,
  fakeCanvas,
  fakeGpu,
  stubGpuGlobals,
  stubNavigatorGpu,
} from '../../fakes/gpu.ts';
import type { StageBackend } from '../../../src/runtime/stage/backend.ts';
import type { AccentUniforms } from '../../../src/runtime/stage/accent-uniforms.ts';
import { CENTER } from '../../../src/runtime/stage/background-motion.ts';
import { type CardDraw, cardFrame } from '../../../src/runtime/stage/space/card-pass.ts';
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

/** A backend on `gpus` (the first, then one per restore) with spies as its callbacks. */
async function backendOn(...gpus: readonly (Gpu | null)[]) {
  stubNavigatorGpu(...gpus);
  const context = gpus[0]?.context;
  if (context === undefined) {
    throw new Error('the first GPU makes the canvas context');
  }
  const onLost = vi.fn<() => void>();
  const onError = vi.fn<(error: unknown) => void>();
  const backend = await createWebgpuBackend(fakeCanvas(context), {
    background: 'aurora',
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

test('builds the still-frame pipelines before ready resolves', async () => {
  const { gpu, calls } = fakeGpu({ holdBuilds: true });
  const { backend } = await backendOn(gpu);
  let ready = false;
  void backend.ready.then(() => {
    ready = true;
  });
  await Promise.resolve();
  expect(ready).toBe(false);
  expect(calls.builds.map(({ descriptor }) => descriptor.label)).toEqual([
    'composite (over|bgra8unorm|none)',
    'composite (over|rgba8unorm|none)',
    'mips (replace|rgba8unorm|none)',
    'background aurora (replace|rgba8unorm|none)',
    'hero slab (over|bgra8unorm|none)',
    'hero glyph (additive|bgra8unorm|none)',
    'hero slab (over|rgba8unorm|none)',
    'hero glyph (additive|rgba8unorm|none)',
    'glyph field (replace|rgba8unorm|none)',
    'card face (over|bgra8unorm|none)',
    'card back (over|bgra8unorm|none)',
    'card bleed (multiply|rgba8unorm|none)',
  ]);
  calls.finishBuilds();
  await backend.ready;
  expect(ready).toBe(true);
});

test('resolves null without an adapter', async () => {
  stubNavigatorGpu(null);
  const { gpu } = fakeGpu();
  const backend = await createWebgpuBackend(fakeCanvas(gpu.context), {
    background: 'aurora',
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
  const later = calls.builds.slice(STILL_FRAME_PIPELINES).map(({ descriptor }) => descriptor.label);
  // The transitions, then the effects' render pipelines, all after the still frame's.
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
