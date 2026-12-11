// @vitest-environment happy-dom
import { GPU_GLOBALS, fakeCanvas, fakeGpu, stubGpuGlobals } from '../../fakes/gpu.ts';
import { DRAWABLE } from '../../../src/runtime/detect.ts';
import {
  createTargetTexture,
  gpuElementTextures,
} from '../../../src/runtime/stage/webgpu/textures.ts';

const NO_PAINT_RECORD = 'No cached paint record for element.';
const plain = { mipmaps: false };

beforeEach(() => {
  stubGpuGlobals();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function sectionThat(drawable: boolean): Element {
  const section = document.createElement('section');
  section.toggleAttribute(DRAWABLE, drawable);
  return section;
}

/** A store on a fake device whose canvas reports every snapshot at `snapshot`. */
function storeOf(snapshot: { width: number; height: number } = { width: 2, height: 2 }) {
  const fake = fakeGpu();
  const canvas = fakeCanvas(fake.gpu.context, snapshot);
  const copied: string[] = [];
  let device: GPUDevice | null = fake.gpu.device;
  const store = gpuElementTextures(
    canvas,
    () => device,
    (texture) => {
      texture.destroy();
    },
    (texture) => {
      copied.push(`${texture.label} (${texture.mipLevelCount} levels)`);
    },
  );
  return {
    ...fake,
    canvas,
    store,
    copied,
    loseDevice: () => {
      device = null;
    },
  };
}

test('uploads with premultiplied alpha into rgba8unorm storage of the size rounded up', () => {
  const { store, calls } = storeOf({ width: 10.5, height: 4 });
  const element = sectionThat(true);
  expect(store.upload(element, plain)).toBe(true);
  expect(calls.log).toEqual([
    'texture prismdeck element 11×4',
    'copy element into prismdeck element 11×4 premultiplied',
  ]);
  const { TEXTURE_BINDING, COPY_DST, RENDER_ATTACHMENT } = GPU_GLOBALS.GPUTextureUsage;
  const snapshot = store.snapshot(element);
  expect(snapshot?.texture.usage).toBe(TEXTURE_BINDING | COPY_DST | RENDER_ATTACHMENT);
  expect(snapshot?.texture.format).toBe('rgba8unorm');
  expect(snapshot?.extent).toEqual({ width: 11, height: 4, u: 10.5 / 11, v: 1 });
});

test('hands out one snapshot object per upload, so a frame that reads it allocates nothing', () => {
  const { store } = storeOf();
  const element = sectionThat(true);
  store.upload(element, plain);
  const first = store.snapshot(element);
  expect(store.snapshot(element)).toBe(first);
  store.upload(element, plain);
  const second = store.snapshot(element);
  expect(second).not.toBe(first);
  expect(second?.version).toBeGreaterThan(first?.version ?? 0);
  expect(store.snapshot(element)).toBe(second);
});

test('shows nothing while a drawable element has no snapshot yet', () => {
  const { store, canvas } = storeOf();
  canvas.getElementImageDefaultSize = () => {
    throw new DOMException(NO_PAINT_RECORD, 'InvalidStateError');
  };
  const element = sectionThat(true);
  expect(store.upload(element, plain)).toBe(false);
  expect(store.snapshot(element)).toBeNull();
});

test('rethrows the InvalidStateError of an element without drawable, and any other error', () => {
  const { store, canvas } = storeOf();
  const notDrawable = new DOMException('not drawable', 'InvalidStateError');
  canvas.getElementImageDefaultSize = () => {
    throw notDrawable;
  };
  expect(() => store.upload(sectionThat(false), plain)).toThrow(notDrawable);
  const other = new TypeError('not a canvas');
  canvas.getElementImageDefaultSize = () => {
    throw other;
  };
  expect(() => store.upload(sectionThat(true), plain)).toThrow(other);
});

test('shows nothing once the copy finds no snapshot, and says the element changed', () => {
  const { store, gpu } = storeOf();
  const element = sectionThat(true);
  expect(store.upload(element, plain)).toBe(true);
  vi.spyOn(gpu.device.queue, 'drawElementImageToTexture').mockImplementation(() => {
    throw new DOMException(NO_PAINT_RECORD, 'InvalidStateError');
  });
  expect(store.upload(element, plain)).toBe(true);
  expect(store.snapshot(element)).toBeNull();
  expect(store.upload(element, plain)).toBe(false);
});

test('rethrows the TypeError the copy raises for an element without drawable', () => {
  const { store, gpu } = storeOf();
  const notDrawable = new TypeError('Only drawable descendants can be passed');
  vi.spyOn(gpu.device.queue, 'drawElementImageToTexture').mockImplementation(() => {
    throw notDrawable;
  });
  expect(() => store.upload(sectionThat(false), plain)).toThrow(notDrawable);
});

test('shows nothing for an element of zero size', () => {
  const { store } = storeOf({ width: 0, height: 0 });
  const element = sectionThat(true);
  expect(store.upload(element, plain)).toBe(false);
  expect(store.snapshot(element)).toBeNull();
});

test('retires the storage it replaces or releases', () => {
  const size = { width: 2, height: 2 };
  const { store, calls } = storeOf(size);
  const element = sectionThat(true);
  store.upload(element, plain);
  store.upload(element, plain);
  size.width = 3;
  store.upload(element, plain);
  store.release(element);
  expect(calls.log.filter((line) => !line.startsWith('copy'))).toEqual([
    'texture prismdeck element 2×2',
    'destroy prismdeck element 2×2',
    'texture prismdeck element 3×2',
    'destroy prismdeck element 3×2',
  ]);
  expect(store.snapshot(element)).toBeNull();
});

test('keeps a mip chain when asked to and hands every texture on right after each copy', () => {
  const { store, copied, gpu } = storeOf({ width: 300, height: 100 });
  const createTexture = vi.spyOn(gpu.device, 'createTexture');
  const glyph = sectionThat(true);
  store.upload(glyph, { mipmaps: true });
  store.upload(glyph, { mipmaps: true });
  store.upload(sectionThat(true), plain);
  expect(createTexture.mock.calls.map(([descriptor]) => descriptor.mipLevelCount)).toEqual([9, 1]);
  expect(copied).toEqual([
    'prismdeck element 300×100 (9 levels)',
    'prismdeck element 300×100 (9 levels)',
    'prismdeck element 300×100 (1 levels)',
  ]);
});

test('copies nothing while the device is lost', () => {
  const { store, calls, loseDevice } = storeOf();
  loseDevice();
  const element = sectionThat(true);
  expect(store.upload(element, plain)).toBe(false);
  expect(store.snapshot(element)).toBeNull();
  expect(calls.log).toEqual([]);
});

test('forgets every texture on a reset, and counts versions on past it', () => {
  const { store } = storeOf();
  const element = sectionThat(true);
  store.upload(element, plain);
  const before = store.snapshot(element);
  store.reset();
  expect(store.snapshot(element)).toBeNull();
  store.upload(element, plain);
  const after = store.snapshot(element);
  expect(after?.version).toBeGreaterThan(before?.version ?? Number.POSITIVE_INFINITY);
  expect(after?.texture).not.toBe(before?.texture);
});

test('makes targets that are rendered into and sampled, with a full chain when asked', () => {
  const { gpu } = fakeGpu();
  const target = createTargetTexture(
    gpu.device,
    { width: 1920, height: 1080 },
    { mipmaps: true, format: 'hdr' },
  );
  const { RENDER_ATTACHMENT, TEXTURE_BINDING } = GPU_GLOBALS.GPUTextureUsage;
  expect(target.usage).toBe(RENDER_ATTACHMENT | TEXTURE_BINDING);
  expect(target.format).toBe('rgba16float');
  expect(target.mipLevelCount).toBe(11);
});
