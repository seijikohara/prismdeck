/**
 * What the WebGPU passes share: the vertex counts of the two shapes they draw without vertex
 * buffers (the fullscreen triangle of `shaders/fullscreen.wgsl` and the stage quad of
 * `shaders/quad.wgsl`), the color a pass that draws its whole target clears to, the identity
 * transform of the stage quad, and the linear sampler that clamps to the edge.
 */

/** Vertices of the fullscreen triangle, drawn as a triangle list. */
export const FULLSCREEN_VERTICES = 3;
/** Vertices of the stage quad, drawn as a triangle strip. */
export const QUAD_VERTICES = 4;
/** What a texture is cleared to before a pass draws it whole. */
export const TRANSPARENT: GPUColor = [0, 0, 0, 0];

/** The matrix that leaves local CSS px where they are (column-major 4×4). */
export const IDENTITY_MATRIX: Float32Array = new Float32Array([
  1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1,
]);

/**
 * A sampler that filters linearly and clamps to the edge, labeled `label`. `mipmapFilter`
 * 'linear' also blends between mip levels; levels are not blended when it is omitted.
 */
export function linearClampSampler(
  device: GPUDevice,
  label: string,
  mipmapFilter?: GPUMipmapFilterMode,
): GPUSampler {
  return device.createSampler({
    label,
    magFilter: 'linear',
    minFilter: 'linear',
    addressModeU: 'clamp-to-edge',
    addressModeV: 'clamp-to-edge',
    ...(mipmapFilter === undefined ? {} : { mipmapFilter }),
  });
}
