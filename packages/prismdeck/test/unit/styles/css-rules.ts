import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/*
 * The runtime style sheets. Resolved from the module's directory rather than with
 * `new URL(..., import.meta.url)`, which Vite rewrites in the happy-dom environment.
 */
const STYLES_DIRECTORY = join(import.meta.dirname, '../../../src/runtime/styles');

/** One `selector { declarations }` block of a style sheet. */
export interface CssRule {
  readonly selector: string;
  readonly declarations: string;
}

/** The source of the runtime style sheet `name` (for example `layouts.css`). */
export function readStyle(name: string): string {
  return readFileSync(join(STYLES_DIRECTORY, name), 'utf8');
}

/** The innermost `selector { declarations }` blocks of `css`, comments removed. */
export function cssRules(css: string): CssRule[] {
  const source = css.replaceAll(/\/\*[\s\S]*?\*\//g, '');
  return [...source.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((match) => ({
    selector: (match[1] ?? '').trim(),
    declarations: match[2] ?? '',
  }));
}

/** The custom properties that `declarations` sets, by name, with whitespace collapsed. */
export function customProperties(declarations: string): Map<string, string> {
  return new Map(
    [...declarations.matchAll(/(--[\w-]+)\s*:\s*([^;]+)/g)].map((match) => [
      match[1] ?? '',
      (match[2] ?? '').replaceAll(/\s+/g, ' ').trim(),
    ]),
  );
}
