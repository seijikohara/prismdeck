/** An image source that the Vite plugin turns into an asset import. */
export interface AssetRef {
  /** The text that stands in the HTML for the imported URL. */
  readonly placeholder: string;
  /**
   * The module specifier to import, decoded: a path relative to `slides.md`, or a root-relative
   * path that names a file in the public directory, which Vite resolves as a public file.
   */
  readonly specifier: string;
}

/**
 * Tells whether a decoded image path, without its query and fragment, names a file. The
 * compiler passes one when it knows the directories of the deck.
 */
export interface ImageFileCheck {
  /** Whether `path`, relative to `slides.md`, names a file. */
  readonly relative: (path: string) => boolean;
  /** Whether the root-relative `path` names a file in the public directory. */
  readonly public: (path: string) => boolean;
}

/** The result of {@link extractAssets}. */
export interface ExtractedAssets {
  /** The HTML with a placeholder in place of each imported image source. */
  readonly html: string;
  readonly assets: readonly AssetRef[];
  /** The decoded relative image paths that name no file; empty without a file check. */
  readonly missing: readonly string[];
  /**
   * The decoded root-relative image paths that name no file in the public directory; they
   * stay as written. Empty without a file check.
   */
  readonly unresolved: readonly string[];
}

/** A local image of `slides.md` that names no file. */
export interface MissingImage {
  /** The name of the source, such as `slides.md`. */
  readonly file: string;
  /** The 1-based line of the slide that shows the image. */
  readonly line: number;
  /** The image path as the slide gives it, decoded. */
  readonly path: string;
}

/** Thrown for local images that name no file; the message lists one image per line. */
export class MissingImageError extends Error {
  readonly images: readonly MissingImage[];

  constructor(images: readonly MissingImage[]) {
    super(
      images
        .map((image) => `${image.file}:${image.line}: image not found: ${image.path}`)
        .join('\n'),
    );
    this.name = 'MissingImageError';
    this.images = images;
  }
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
/** The query and the fragment of a URL path. */
const QUERY_OR_FRAGMENT_PATTERN = /[?#].*$/s;
const ROOT = '/';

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
  return src !== '' && !SCHEME_PATTERN.test(src) && !src.startsWith(ROOT) && !src.startsWith('#');
}

/** Whether `src` is a path from the site root, such as `/logo.png`; `//host/a.png` is not. */
function isRootRelativePath(src: string): boolean {
  return src.startsWith(ROOT) && !ABSOLUTE_URL_PATTERN.test(src);
}

/**
 * `src` without its percent-encoding, which markdown-it applies to link destinations, such as
 * `%20` for a space; `src` itself when it holds an invalid escape, such as `100%.png`.
 */
function decodePath(src: string): string {
  try {
    return decodeURI(src);
  } catch {
    return src;
  }
}

/** `path` without its query and fragment: the part that names a file. */
function filePart(path: string): string {
  return path.replace(QUERY_OR_FRAGMENT_PATTERN, '');
}

/** Returns `path` as a relative module specifier: a bare path gets a leading `./`. */
function toSpecifier(path: string): string {
  return path.startsWith(CURRENT_DIRECTORY) || path.startsWith('../')
    ? path
    : `${CURRENT_DIRECTORY}${path}`;
}

/** The image paths that {@link importSpecifier} finds no file for. */
interface FileProblems {
  readonly missing: string[];
  readonly unresolved: string[];
}

/**
 * The decoded module specifier of the image source `src`, or null when the source stays as
 * written. Records a relative path that names no file in `problems.missing`, and a
 * root-relative path that names no public file in `problems.unresolved`.
 */
function importSpecifier(
  src: string,
  files: ImageFileCheck | undefined,
  problems: FileProblems,
): string | null {
  const path = decodePath(src);
  if (isRelativePath(src)) {
    if (files !== undefined && !files.relative(filePart(path))) {
      problems.missing.push(path);
    }
    return toSpecifier(path);
  }
  if (files === undefined || !isRootRelativePath(src)) {
    return null;
  }
  if (files.public(filePart(path))) {
    return path;
  }
  problems.unresolved.push(path);
  return null;
}

/**
 * Replaces the image source of each `<img>` that names a local file with a placeholder
 * `__PRISMDECK_ASSET_<n>__`, numbered from `start`, so the Vite plugin can import the image:
 * every relative path, and each root-relative path that `files` finds in the public
 * directory. Vite turns the import of a public file into a URL relative to the importing
 * chunk, which resolves from every page under any base path. The specifiers are decoded.
 * Other root-relative paths and URLs with a scheme stay as written. Without `files`, the
 * function checks no file and leaves every root-relative path as written.
 */
export function extractAssets(
  html: string,
  start: number,
  files?: ImageFileCheck,
): ExtractedAssets {
  const assets: AssetRef[] = [];
  const problems: FileProblems = { missing: [], unresolved: [] };
  const replaced = html.replace(IMG_TAG_PATTERN, (tag) => {
    const src = findSrc(tag);
    const specifier = src === null ? null : importSpecifier(src.value, files, problems);
    if (src === null || specifier === null) {
      return tag;
    }
    const placeholder = `${PLACEHOLDER_PREFIX}${start + assets.length}${PLACEHOLDER_SUFFIX}`;
    assets.push({ placeholder, specifier });
    return `${tag.slice(0, src.start)}"${placeholder}"${tag.slice(src.end)}`;
  });
  return { html: replaced, assets, ...problems };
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
