/**
 * Texel arithmetic of the stage, free of any GPU object. An element snapshot measures
 * `getElementImageDefaultSize()` canvas grid px, which can be fractional; Chrome writes
 * `ceil(size)` texels per side, so the stage stores that many and samples up to
 * `size / ceil(size)`.
 */

/** A size in texels. */
export interface TexelSize {
  readonly width: number;
  readonly height: number;
}

/** Texture storage for an element snapshot, and the part of it the element covers. */
export interface TextureExtent {
  /** Texels per side: the snapshot size rounded up. */
  readonly width: number;
  readonly height: number;
  /** Texture coordinates of the element's far corner: size / ceil(size), or 1 when empty. */
  readonly u: number;
  readonly v: number;
}

/** Storage for a snapshot of `size` canvas grid px. */
export function textureExtent(size: { width: number; height: number }): TextureExtent {
  const width = Math.ceil(size.width);
  const height = Math.ceil(size.height);
  return {
    width,
    height,
    u: width > 0 ? size.width / width : 1,
    v: height > 0 ? size.height / height : 1,
  };
}

/** Levels of a full mip chain of a `width` × `height` texture, down to 1×1. */
export function mipLevels(width: number, height: number): number {
  return Math.floor(Math.log2(Math.max(width, height, 1))) + 1;
}
