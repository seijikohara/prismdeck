/**
 * A Rolldown plugin for the package build: it loads a module id ending in `.wgsl?raw` as the
 * WGSL file's text, default-exported as a string, as Vite and Vitest load `?raw` imports.
 */
import { readFile } from 'node:fs/promises';
import type { Rolldown } from 'tsdown';

const RAW_QUERY = '?raw';
const WGSL_RAW_SUFFIX = `.wgsl${RAW_QUERY}`;

/** The plugin that turns `*.wgsl?raw` imports into string modules. */
export function rawPlugin(): Rolldown.Plugin {
  return {
    name: 'prismdeck:wgsl-raw',
    async load(id) {
      if (!id.endsWith(WGSL_RAW_SUFFIX)) {
        return null;
      }
      const source = await readFile(id.slice(0, -RAW_QUERY.length), 'utf8');
      return `export default ${JSON.stringify(source)};`;
    },
  };
}
