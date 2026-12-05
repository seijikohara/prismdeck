/**
 * The particles effect on a real device: its shaders compile, and the cell times its
 * preparation writes into the cell map match their CPU reference.
 */
import { layerCompositeKey } from '../../src/runtime/effects/matter/layer.ts';
import { cellTimes, particleGrid } from '../../src/runtime/effects/matter/particle-cells.ts';
import { createParticles } from '../../src/runtime/effects/matter/particles.ts';
import type { EffectState } from '../../src/runtime/stage/backend.ts';
import { cardFrame } from '../../src/runtime/stage/space/card-pass.ts';
import { NO_TURN, type Pose } from '../../src/runtime/stage/space/math.ts';
import type { Gpu } from '../../src/runtime/stage/webgpu/device.ts';
import { PipelineCache } from '../../src/runtime/stage/webgpu/pipelines.ts';
import { requireDevice } from './support.ts';

/** A stage small enough for the CPU reference, at the density of a device pixel ratio of 2. */
const STAGE = { width: 320, height: 180 };
const DENSITY = 1.5;
/** Seeds near both ends, where the noise is read farthest from its origin. */
const SEEDS = [0.25, 0.999_999];
/** The most a GPU time may stray from its CPU reference. */
const TOLERANCE = 1e-5;
/** Bytes of a texel of the cell map (rg32float), and the row alignment of a copy. */
const CELL_TEXEL_BYTES = 8;
const COPY_ROW_ALIGNMENT = 256;
const POSE: Pose = { position: [0, 0, 0], rotation: NO_TURN, scale: 1 };

/** A card target of `device` for the stage, half of it opaque. */
function cardTarget(device: GPUDevice, width: number, height: number): GPUTexture {
  const texture = device.createTexture({
    size: [width, height],
    format: 'rgba8unorm',
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
  });
  const texels = new Uint8Array(width * height * 4);
  for (let index = 0; index < texels.length / 2; index += 1) {
    texels[index] = 255;
  }
  device.queue.writeTexture({ texture }, texels, { bytesPerRow: width * 4 }, [width, height]);
  return texture;
}

/** The texels of `cellMap` as (depart, arrive) pairs, row by row. */
async function readCellMap(device: GPUDevice, cellMap: GPUTexture): Promise<Float32Array> {
  const { width, height } = cellMap;
  const bytesPerRow =
    Math.ceil((width * CELL_TEXEL_BYTES) / COPY_ROW_ALIGNMENT) * COPY_ROW_ALIGNMENT;
  const buffer = device.createBuffer({
    size: bytesPerRow * height,
    usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
  });
  const encoder = device.createCommandEncoder();
  encoder.copyTextureToBuffer({ texture: cellMap }, { buffer, bytesPerRow }, [width, height]);
  device.queue.submit([encoder.finish()]);
  await buffer.mapAsync(GPUMapMode.READ);
  const rows = new Float32Array(buffer.getMappedRange().slice(0));
  buffer.unmap();
  buffer.destroy();
  const floatsPerRow = bytesPerRow / Float32Array.BYTES_PER_ELEMENT;
  const packed = new Float32Array(width * height * 2);
  for (let row = 0; row < height; row += 1) {
    packed.set(rows.subarray(row * floatsPerRow, row * floatsPerRow + width * 2), row * width * 2);
  }
  return packed;
}

test('GPU cell times match the CPU reference within 1e-5', async (context) => {
  const device = await requireDevice(context);
  const errors: string[] = [];
  device.addEventListener('uncapturederror', (event) => {
    errors.push(event.error.message);
  });
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the effect reads the device alone
  const gpu = { device } as Gpu;
  const pipelines = new PipelineCache(device);
  const effect = createParticles(gpu, pipelines);
  await Promise.all([
    effect.built,
    pipelines.build(layerCompositeKey(navigator.gpu.getPreferredCanvasFormat())),
  ]);
  const frame = cardFrame(STAGE, DENSITY);
  const { width, height } = frame.target;
  const grid = particleGrid(frame.target, DENSITY);
  for (const seed of SEEDS) {
    const state: EffectState = {
      id: 'particles',
      from: { texture: cardTarget(device, width, height), width, height },
      to: { texture: cardTarget(device, width, height), width, height },
      fromPose: POSE,
      toPose: POSE,
      camera: () => POSE,
      frame,
      stage: STAGE,
      seed,
    };
    effect.prepare(state);
    const cellMap = effect.cellMap();
    expect(cellMap?.width).toBe(grid.columns);
    expect(cellMap?.height).toBe(grid.rows);
    if (cellMap === null) {
      return;
    }
    // oxlint-disable-next-line no-await-in-loop -- each seed reads back its own preparation
    const gpuTimes = await readCellMap(device, cellMap);
    const reference = cellTimes(grid, seed);
    let worst = 0;
    for (let cell = 0; cell < grid.columns * grid.rows; cell += 1) {
      worst = Math.max(
        worst,
        Math.abs((gpuTimes[2 * cell] ?? Number.NaN) - (reference.depart[cell] ?? 0)),
        Math.abs((gpuTimes[2 * cell + 1] ?? Number.NaN) - (reference.arrive[cell] ?? 0)),
      );
    }
    expect(worst, `seed ${seed}`).toBeLessThanOrEqual(TOLERANCE);
  }
  effect.dispose();
  expect(errors).toEqual([]);
});
