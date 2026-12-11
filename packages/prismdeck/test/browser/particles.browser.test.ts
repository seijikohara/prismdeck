/**
 * The particles effect on a real device: its shaders compile, and what its preparation writes
 * into the cell map matches the CPU references: the cell times, and whether a particle carries
 * each cell, also where the cells outnumber MAX_PARTICLES.
 */
import type { CellGrid } from '../../src/runtime/effects/matter/cells.ts';
import { layerCompositeKey } from '../../src/runtime/effects/matter/layer.ts';
import {
  MAX_PARTICLES,
  cellTimes,
  particleCount,
  particleGrid,
  rankCarried,
} from '../../src/runtime/effects/matter/particle-cells.ts';
import type { MatterEffect } from '../../src/runtime/effects/matter/effect.ts';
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
/** A stage whose visible cells outnumber MAX_PARTICLES, at a density of 1. */
const FULL_STAGE = { width: 1920, height: 1080 };
const FULL_DENSITY = 1;
/** Seeds near both ends, where the noise is read farthest from its origin. */
const SEEDS = [0.25, 0.999_999];
/** The most a GPU time may stray from its CPU reference. */
const TOLERANCE = 1e-5;
/**
 * Floats of a texel of the cell map (rgba32float): depart, arrive, carried off the card left,
 * carried onto the card flown to. Its bytes, and the row alignment of a copy.
 */
const CELL_TEXEL_FLOATS = 4;
const CELL_TEXEL_BYTES = CELL_TEXEL_FLOATS * Float32Array.BYTES_PER_ELEMENT;
const COPY_ROW_ALIGNMENT = 256;
const RGBA_BYTES = 4;
const POSE: Pose = { position: [0, 0, 0], rotation: NO_TURN, scale: 1 };

/** A card target of `device` for the stage, its first half of texels (row by row) opaque. */
function cardTarget(device: GPUDevice, width: number, height: number): GPUTexture {
  const texture = device.createTexture({
    size: [width, height],
    format: 'rgba8unorm',
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
  });
  const texels = new Uint8Array(width * height * RGBA_BYTES);
  for (let index = 0; index < texels.length / 2; index += 1) {
    texels[index] = 255;
  }
  device.queue.writeTexture({ texture }, texels, { bytesPerRow: width * RGBA_BYTES }, [
    width,
    height,
  ]);
  return texture;
}

/** The texels of `cellMap` as CELL_TEXEL_FLOATS floats each, row by row. */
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
  const rowFloats = width * CELL_TEXEL_FLOATS;
  const packed = new Float32Array(width * height * CELL_TEXEL_FLOATS);
  for (let row = 0; row < height; row += 1) {
    packed.set(rows.subarray(row * floatsPerRow, row * floatsPerRow + rowFloats), row * rowFloats);
  }
  return packed;
}

/** particles-prepare.wgsl firstTexel: the first of `size` texels that lies in cell `index`. */
function firstTexel(index: number, cells: number, size: number): number {
  return Math.floor((2 * index * size + cells - 1) / (2 * cells));
}

/**
 * Whether a particle carries each cell of `grid` (1) or none does (0), on a page of
 * `width`×`height` texels laid out as cardTarget: the visible cells ranked column by column
 * (`particle-cells.ts` rankCarried), a cell that is not visible counted as carried. Also the
 * visible cells' count.
 */
function carriedReference(
  grid: CellGrid,
  width: number,
  height: number,
): { readonly flags: Uint8Array; readonly visibleCells: number } {
  // The alpha byte of texel i is set when it lies in the first half of the bytes.
  const opaqueBytes = (width * height * RGBA_BYTES) / 2;
  const visible = (column: number, row: number): boolean => {
    const texel =
      firstTexel(row, grid.rows, height) * width + firstTexel(column, grid.columns, width);
    return texel * RGBA_BYTES + RGBA_BYTES - 1 < opaqueBytes;
  };
  let cells = 0;
  for (let column = 0; column < grid.columns; column += 1) {
    for (let row = 0; row < grid.rows; row += 1) {
      cells += visible(column, row) ? 1 : 0;
    }
  }
  const particles = particleCount(cells, cells);
  const flags = new Uint8Array(grid.columns * grid.rows).fill(1);
  let rank = 0;
  for (let column = 0; column < grid.columns; column += 1) {
    for (let row = 0; row < grid.rows; row += 1) {
      if (visible(column, row)) {
        flags[row * grid.columns + column] = rankCarried(rank, cells, particles) ? 1 : 0;
        rank += 1;
      }
    }
  }
  return { flags, visibleCells: cells };
}

/**
 * Prepares `effect` for a move of `seed` between two card targets laid out for `stage` at
 * `density`, and reads back its cell map.
 */
async function preparedCells(
  device: GPUDevice,
  effect: MatterEffect,
  stage: { readonly width: number; readonly height: number },
  density: number,
  seed: number,
) {
  const frame = cardFrame(stage, density);
  const { width, height } = frame.target;
  const grid = particleGrid(frame.target, density);
  const state: EffectState = {
    id: 'particles',
    from: { texture: cardTarget(device, width, height), width, height },
    to: { texture: cardTarget(device, width, height), width, height },
    fromPose: POSE,
    toPose: POSE,
    camera: () => POSE,
    frame,
    stage,
    seed,
  };
  effect.prepare(state);
  const cellMap = effect.cellMap();
  expect(cellMap?.width).toBe(grid.columns);
  expect(cellMap?.height).toBe(grid.rows);
  if (cellMap === null) {
    throw new Error('A prepared effect has a cell map');
  }
  const texels = await readCellMap(device, cellMap);
  return { grid, texels, carried: carriedReference(grid, width, height) };
}

/** The cells whose carried flags on either card differ from `carried`, at most the first ten. */
function flagMismatches(texels: Float32Array, carried: Uint8Array): string[] {
  // The pages hold the same texels, so both flags of a cell follow the one reference.
  const mismatches: string[] = [];
  for (let cell = 0; cell < carried.length && mismatches.length < 10; cell += 1) {
    const flags = texels.subarray(cell * CELL_TEXEL_FLOATS + 2, (cell + 1) * CELL_TEXEL_FLOATS);
    if (flags[0] !== carried[cell] || flags[1] !== carried[cell]) {
      mismatches.push(`cell ${cell}: ${[...flags].join(', ')}, expected ${carried[cell]}`);
    }
  }
  return mismatches;
}

test('GPU cell times match the CPU reference within 1e-5, and the carried flags exactly', async (context) => {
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
  for (const seed of SEEDS) {
    // oxlint-disable-next-line no-await-in-loop -- each seed reads back its own preparation
    const { grid, texels, carried } = await preparedCells(device, effect, STAGE, DENSITY, seed);
    const reference = cellTimes(grid, seed);
    let worst = 0;
    for (let cell = 0; cell < grid.columns * grid.rows; cell += 1) {
      const at = cell * CELL_TEXEL_FLOATS;
      worst = Math.max(
        worst,
        Math.abs((texels[at] ?? Number.NaN) - (reference.depart[cell] ?? 0)),
        Math.abs((texels[at + 1] ?? Number.NaN) - (reference.arrive[cell] ?? 0)),
      );
    }
    expect(worst, `seed ${seed}`).toBeLessThanOrEqual(TOLERANCE);
    // Fewer visible cells than MAX_PARTICLES: a particle carries every cell.
    expect(carried.visibleCells).toBeLessThan(MAX_PARTICLES);
    expect(flagMismatches(texels, carried.flags), `seed ${seed}`).toEqual([]);
  }
  // More visible cells than MAX_PARTICLES: the particles carry MAX_PARTICLES of a page's cells.
  const full = await preparedCells(device, effect, FULL_STAGE, FULL_DENSITY, SEEDS[0] ?? 0);
  const { flags, visibleCells } = full.carried;
  expect(visibleCells).toBeGreaterThan(MAX_PARTICLES);
  expect(flags.filter((flag) => flag === 0)).toHaveLength(visibleCells - MAX_PARTICLES);
  expect(flagMismatches(full.texels, flags)).toEqual([]);
  effect.dispose();
  expect(errors).toEqual([]);
});
