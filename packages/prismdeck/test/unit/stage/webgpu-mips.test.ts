import { fakeGpu, stubGpuGlobals, viewName } from '../../fakes/gpu.ts';
import { MIPS_PROGRAM, MipGenerator, mipsKey } from '../../../src/runtime/stage/webgpu/mips.ts';
import { PipelineCache } from '../../../src/runtime/stage/webgpu/pipelines.ts';

beforeEach(() => {
  stubGpuGlobals();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

/** A generator on a fake device, its mips pipeline for rgba8unorm built when `built`. */
async function generatorOf(built: boolean) {
  const fake = fakeGpu({ holdBuilds: !built });
  const pipelines = new PipelineCache(fake.gpu.device);
  const build = pipelines.build(mipsKey('rgba8unorm'));
  if (built) {
    await build;
  }
  const sources: string[] = [];
  const createBindGroup = fake.gpu.device.createBindGroup.bind(fake.gpu.device);
  vi.spyOn(fake.gpu.device, 'createBindGroup').mockImplementation((descriptor) => {
    const source = [...descriptor.entries].find(({ binding }) => binding === 1)?.resource;
    sources.push(viewName(source));
    return createBindGroup(descriptor);
  });
  fake.calls.log.length = 0;
  return { ...fake, generator: new MipGenerator(fake.gpu.device, pipelines), sources };
}

function textureOf(device: GPUDevice, levels: number, format: GPUTextureFormat = 'rgba8unorm') {
  return device.createTexture({
    label: 'chain',
    size: [8, 8],
    format,
    mipLevelCount: levels,
    usage: 0,
  });
}

test('draws each level from the one above it with a linear downsample, one pass per level', async () => {
  const { gpu, calls, generator, sources } = await generatorOf(true);
  const texture = textureOf(gpu.device, 4);
  calls.log.length = 0;
  generator.generate(gpu.device.createCommandEncoder(), texture);
  expect(calls.log).toEqual(
    [1, 2, 3].flatMap((level) => [
      `render prismdeck mip level into chain@${level} clear`,
      '  pipeline mips (replace|rgba8unorm|none)',
      '  draw 3',
      'end',
    ]),
  );
  expect(sources).toEqual(['chain@0', 'chain@1', 'chain@2']);
});

test('joins the fullscreen triangle and the downsampling fragment', () => {
  expect(MIPS_PROGRAM.code).toMatch(/@vertex\s+fn fullscreen\(/);
  expect(MIPS_PROGRAM.code).toMatch(/@fragment\s+fn downsample\(/);
  expect([MIPS_PROGRAM.vertexEntry, MIPS_PROGRAM.fragmentEntry]).toEqual([
    'fullscreen',
    'downsample',
  ]);
  expect(mipsKey('rgba8unorm')).toEqual({
    program: MIPS_PROGRAM,
    blend: 'replace',
    format: 'rgba8unorm',
    depth: null,
  });
});

test('keeps the views and bind groups of a texture for its next chain', async () => {
  const { gpu, calls, generator, sources } = await generatorOf(true);
  const texture = textureOf(gpu.device, 3);
  generator.generate(gpu.device.createCommandEncoder(), texture);
  generator.generate(gpu.device.createCommandEncoder(), texture);
  expect(sources).toHaveLength(2);
  expect(calls.log.filter((line) => line.startsWith('render'))).toHaveLength(4);
});

test('times each pass by the timestamps it is given', async () => {
  const { gpu, calls, generator } = await generatorOf(true);
  const texture = textureOf(gpu.device, 3);
  calls.log.length = 0;
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- a tag, handed through
  const querySet = {} as GPUQuerySet;
  generator.generate(gpu.device.createCommandEncoder(), texture, () => ({ querySet }));
  expect(calls.log.filter((line) => line.startsWith('render'))).toEqual([
    'render prismdeck mip level into chain@1 clear (timed)',
    'render prismdeck mip level into chain@2 clear (timed)',
  ]);
});

test('draws nothing for a texture of one level, or while the rgba8unorm pipeline builds', async () => {
  const built = await generatorOf(true);
  built.generator.generate(built.gpu.device.createCommandEncoder(), textureOf(built.gpu.device, 1));
  const building = await generatorOf(false);
  building.generator.generate(
    building.gpu.device.createCommandEncoder(),
    textureOf(building.gpu.device, 4),
  );
  for (const { calls } of [built, building]) {
    expect(calls.log.filter((line) => line.startsWith('render'))).toEqual([]);
  }
});

test('draws nothing, without throwing, for a chain of a format whose pipeline is not built', async () => {
  const { gpu, calls, generator } = await generatorOf(true);
  generator.generate(gpu.device.createCommandEncoder(), textureOf(gpu.device, 4, 'rgba16float'));
  expect(calls.log.filter((line) => line.startsWith('render'))).toEqual([]);
});
