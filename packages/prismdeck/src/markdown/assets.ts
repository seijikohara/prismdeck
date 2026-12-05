/** An image source that the Vite plugin turns into an asset import. */
export interface AssetRef {
  /** The text that stands in the HTML for the imported URL. */
  readonly placeholder: string;
  /** The module specifier to import, relative to `slides.md`. */
  readonly specifier: string;
}

const PLACEHOLDER_PREFIX = '__PRISMDECK_ASSET_';
const PLACEHOLDER_SUFFIX = '__';
const CURRENT_DIRECTORY = './';

const IMG_TAG_PATTERN = /<img\b[^>]*>/gi;
const IFRAME_TAG_PATTERN = /<iframe\b[^>]*>/gi;
/** The `src` attribute of a tag, with a double-quoted, single-quoted or unquoted value. */
const SRC_ATTRIBUTE_PATTERN = /(\ssrc\s*=\s*)(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/i;
const STYLE_ATTRIBUTE_PATTERN = /\sstyle\s*=\s*(?:"([^"]*)"|'([^']*)')/gi;
const CSS_URL_PATTERN = /\burl\s*\(/i;
const SVG_REFERENCE_PATTERN = /<(use|pattern)\b/gi;
/** A URL with a scheme, such as `https:` or `data:`. */
const SCHEME_PATTERN = /^[a-z][a-z\d+.-]*:/i;
/** A URL that names another origin: a scheme followed by `//`, or a protocol-relative URL. */
const ABSOLUTE_URL_PATTERN = /^(?:[a-z][a-z\d+.-]*:)?\/\//i;

interface SrcMatch {
  readonly value: string;
  readonly start: number;
  readonly end: number;
}

function findSrc(tag: string): SrcMatch | null {
  const match = SRC_ATTRIBUTE_PATTERN.exec(tag);
  if (match === null) {
    return null;
  }
  const [whole, prefix = ''] = match;
  const value = match[2] ?? match[3] ?? match[4] ?? '';
  return { value, start: match.index + prefix.length, end: match.index + whole.length };
}

/** Whether `src` is a path relative to the document, which Vite resolves as a module. */
function isRelativePath(src: string): boolean {
  return src !== '' && !SCHEME_PATTERN.test(src) && !src.startsWith('/') && !src.startsWith('#');
}

/** Returns `path` as a relative module specifier: a bare path gets a leading `./`. */
function toSpecifier(path: string): string {
  return path.startsWith(CURRENT_DIRECTORY) || path.startsWith('../')
    ? path
    : `${CURRENT_DIRECTORY}${path}`;
}

/**
 * Replaces the relative `src` of each `<img>` with a placeholder `__PRISMDECK_ASSET_<n>__`,
 * numbered from `start`, so the Vite plugin can import the image. Root-relative paths, which name
 * files under `public/`, and URLs with a scheme stay as written.
 */
export function extractAssets(
  html: string,
  start: number,
): { readonly html: string; readonly assets: readonly AssetRef[] } {
  const assets: AssetRef[] = [];
  const replaced = html.replace(IMG_TAG_PATTERN, (tag) => {
    const src = findSrc(tag);
    if (src === null || !isRelativePath(src.value)) {
      return tag;
    }
    const placeholder = `${PLACEHOLDER_PREFIX}${start + assets.length}${PLACEHOLDER_SUFFIX}`;
    assets.push({ placeholder, specifier: toSpecifier(src.value) });
    return `${tag.slice(0, src.start)}"${placeholder}"${tag.slice(src.end)}`;
  });
  return { html: replaced, assets };
}

function absoluteSources(html: string, pattern: RegExp, element: string): string[] {
  return [...html.matchAll(pattern)].flatMap(([tag]) => {
    const src = findSrc(tag);
    return src !== null && ABSOLUTE_URL_PATTERN.test(src.value)
      ? [`an <${element}> with the absolute URL "${src.value}"`]
      : [];
  });
}

/**
 * Describes each piece of `html` that HTML in Canvas does not draw: an `<img>` or `<iframe>` with
 * an absolute URL, a CSS `url()` in an inline style, and an SVG `<use>` or `<pattern>`. Escaped
 * markup, such as highlighted code, does not count.
 */
export function findUndrawable(html: string): readonly string[] {
  const styles = [...html.matchAll(STYLE_ATTRIBUTE_PATTERN)]
    .filter((match) => CSS_URL_PATTERN.test(match[1] ?? match[2] ?? ''))
    .map(() => 'a CSS url() in an inline style');
  const svgReferences = [...html.matchAll(SVG_REFERENCE_PATTERN)].map(
    (match) => `an SVG <${match[1]?.toLowerCase() ?? ''}>`,
  );
  return [
    ...absoluteSources(html, IMG_TAG_PATTERN, 'img'),
    ...absoluteSources(html, IFRAME_TAG_PATTERN, 'iframe'),
    ...styles,
    ...svgReferences,
  ];
}
