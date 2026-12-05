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
import { createWebgpuBackend, stillFrameKeys } from '../../../src/runtime/stage/webgpu/backend.ts';
import type { Gpu } from '../../../src/runtime/stage/webgpu/device.ts';

const BOX = { x: 0, y: 0, width: 1920, height: 1080 };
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
      for (const draw of [pass.cards, pass.transition, pass.effect]) {
        try {
          draw();
        } catch (error) {
          thrown.push(String(error));
        }
      }
      expect(() => backend.createTarget({ width: 8, height: 8 })).toThrow('createTarget()');
      expect(() => {
        frame.generateMips(target);
      }).toThrow('generateMips()');
      expect(() => {
        frame.pass(target, 'keep', () => undefined);
      }).toThrow('another pass');
    });
  });
  expect(thrown).toEqual(Array.from({ length: 3 }, () => 'Error: not available'));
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
