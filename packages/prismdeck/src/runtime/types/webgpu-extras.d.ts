/**
 * The WebGPU names that TypeScript 7's DOM library leaves out, and the WGSL source imports.
 * The library declares the GPU* interfaces but neither the flag namespaces, which Chrome
 * exposes as globals, nor the `'webgpu'` overload of `getContext`. This file is ambient: the
 * TypeScript project includes it, and no module imports it.
 *
 * Node and happy-dom have none of the flags, so the stage reads them when it makes a GPU
 * object, never at module evaluation.
 */

interface HTMLCanvasElement {
  getContext(contextId: 'webgpu'): GPUCanvasContext | null;
}

declare const GPUTextureUsage: {
  readonly COPY_SRC: number;
  readonly COPY_DST: number;
  readonly TEXTURE_BINDING: number;
  readonly STORAGE_BINDING: number;
  readonly RENDER_ATTACHMENT: number;
};

declare const GPUBufferUsage: {
  readonly MAP_READ: number;
  readonly MAP_WRITE: number;
  readonly COPY_SRC: number;
  readonly COPY_DST: number;
  readonly INDEX: number;
  readonly VERTEX: number;
  readonly UNIFORM: number;
  readonly STORAGE: number;
  readonly INDIRECT: number;
  readonly QUERY_RESOLVE: number;
};

declare const GPUShaderStage: {
  readonly VERTEX: number;
  readonly FRAGMENT: number;
  readonly COMPUTE: number;
};

declare const GPUMapMode: {
  readonly READ: number;
  readonly WRITE: number;
};

/** A WGSL file imported as its source text (Vite, Vitest and the tsdown raw plugin). */
declare module '*.wgsl?raw' {
  const source: string;
  export default source;
}
