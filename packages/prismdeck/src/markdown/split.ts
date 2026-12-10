import { parseDocument } from 'yaml';

import { isRecord, LINE_FEED } from '../shared.ts';
import { MarkdownScanner, splitLines, type SourceLine } from './scan.ts';

/** One slide of `slides.md` before rendering. */
export interface RawSlide {
  /**
   * The slide's YAML frontmatter. The slide that follows the headmatter carries the headmatter, and
   * that slide is dropped when its body is blank, so deck keys come from `SplitSlides.headmatter`.
   */
  readonly frontmatter: Readonly<Record<string, unknown>>;
  /**
   * Whether {@link frontmatter} is the headmatter: true for the slide that follows the headmatter,
   * or for the first slide of a source without a headmatter, whose frontmatter is then empty.
   * False for every other slide, and for every slide when the slide after the headmatter is
   * dropped.
   */
  readonly headmatter: boolean;
  /** The Markdown after the frontmatter, notes and step markers included. */
  readonly body: string;
  /**
   * The 1-based line where the slide's own text starts in the source file: the line after its
   * separator, which is the first frontmatter line for a slide with frontmatter and the first body
   * line otherwise. The first slide starts at the line after the opening `---` of the headmatter,
   * and at line 1 without a headmatter. Lines count after CRLF and byte order mark normalization.
   */
  readonly line: number;
  /** The slide's text as written, frontmatter, body and notes included, with LF line endings. */
  readonly source: string;
  /**
   * The 1-based source lines of the body where a `<!--` opens in the middle of the line and
   * does not close on it (`MarkdownScanner.strayCommentOpens`), in source order.
   */
  readonly strayCommentLines: readonly number[];
}

/** The headmatter and the slides of a `slides.md` source. */
export interface SplitSlides {
  readonly headmatter: Readonly<Record<string, unknown>>;
  readonly slides: readonly RawSlide[];
}

/** Thrown for a source that cannot be split into slides; the message names the file and line. */
export class SlidesSyntaxError extends Error {
  readonly file: string;
  /** The 1-based line of the problem in the source file. */
  readonly line: number;

  constructor(message: string, file: string, line: number) {
    super(message);
    this.name = 'SlidesSyntaxError';
    this.file = file;
    this.line = line;
  }
}

const BYTE_ORDER_MARK = '\uFEFF';
const CRLF_PATTERN = /\r\n/g;
/** A line of three hyphens separates slides and encloses frontmatter. */
const SEPARATOR_PATTERN = /^---\s*$/;
/** A line after a separator that matches this pattern opens the slide's YAML frontmatter. */
const KEY_LINE_PATTERN = /^[A-Za-z][\w-]*\s*:/;
const FIRST_LINE = 1;

interface Frontmatter {
  readonly value: Readonly<Record<string, unknown>>;
  /** Index of the first line after the closing separator. */
  readonly bodyIndex: number;
}

function normalizeSource(source: string): string {
  const text = source.startsWith(BYTE_ORDER_MARK) ? source.slice(BYTE_ORDER_MARK.length) : source;
  return text.replace(CRLF_PATTERN, LINE_FEED);
}

function isSeparator(line: SourceLine | undefined): boolean {
  return line !== undefined && SEPARATOR_PATTERN.test(line.text);
}

/**
 * The index of the opening `---` of the headmatter: the first line that is not blank, when it is a
 * separator; otherwise `null`.
 */
function headmatterOpening(lines: readonly SourceLine[]): number | null {
  const index = lines.findIndex((line) => line.text.trim() !== '');
  return isSeparator(lines[index]) ? index : null;
}

function lineNumber(index: number): number {
  return index + FIRST_LINE;
}

function parseFrontmatter(
  yamlText: string,
  file: string,
  firstLine: number,
): Readonly<Record<string, unknown>> {
  const document = parseDocument(yamlText, { prettyErrors: false });
  const [error] = document.errors;
  if (error !== undefined) {
    // The parser places errors found at the end of the input, such as an unclosed bracket or
    // quote, after the last line feed; clamping keeps them on the last line of the frontmatter.
    const offset = Math.min(error.pos[0], Math.max(yamlText.trimEnd().length - 1, 0));
    const line = firstLine + yamlText.slice(0, offset).split(LINE_FEED).length - FIRST_LINE;
    throw new SlidesSyntaxError(`${file}:${line}: ${error.message}`, file, line);
  }
  const value: unknown = document.toJS();
  if (value === null || value === undefined) {
    return {};
  }
  if (!isRecord(value)) {
    throw new SlidesSyntaxError(
      `${file}:${firstLine}: the frontmatter must be a YAML mapping`,
      file,
      firstLine,
    );
  }
  return value;
}

/**
 * Reads the YAML that starts at `index` and runs up to the next separator line, which may be the
 * line at `index` itself. Without a closing separator, the lines are body text.
 */
function readEnclosedYaml(
  text: string,
  lines: readonly SourceLine[],
  index: number,
  file: string,
): Frontmatter | null {
  const first = lines[index];
  if (first === undefined) {
    return null;
  }
  const closing = lines.findIndex((line, at) => at >= index && isSeparator(line));
  const closingLine = lines[closing];
  if (closingLine === undefined) {
    return null;
  }
  const yamlText = text.slice(first.start, closingLine.start);
  return { value: parseFrontmatter(yamlText, file, lineNumber(index)), bodyIndex: closing + 1 };
}

/**
 * Reads the frontmatter that starts at `index`, the line after a separator that is not the opening
 * line of the file: the line must match {@link KEY_LINE_PATTERN}, and the frontmatter runs up to the
 * next separator line. Without a closing separator, the lines are body text.
 */
function readFrontmatter(
  text: string,
  lines: readonly SourceLine[],
  index: number,
  file: string,
): Frontmatter | null {
  const first = lines[index];
  if (first === undefined || !KEY_LINE_PATTERN.test(first.text)) {
    return null;
  }
  return readEnclosedYaml(text, lines, index, file);
}

/**
 * Splits a `slides.md` source into its headmatter and slides.
 *
 * - A leading UTF-8 byte order mark is removed and CRLF line endings become LF.
 * - A `---` line separates slides, except inside fenced code or an HTML comment.
 * - When the first line that is not blank is `---`, the lines up to the next `---` are the
 *   headmatter, whatever its first line holds: blank lines and YAML comments are allowed. Without a
 *   closing `---`, the lines are body text. The blank lines before the opening `---` belong to no
 *   slide.
 * - When the line after any later separator is a YAML key, the lines up to the next `---` are the
 *   slide's frontmatter.
 * - A slide without frontmatter of its own and with a whitespace-only body is dropped; the
 *   headmatter does not count as frontmatter of its own.
 *
 * @throws {SlidesSyntaxError} for invalid frontmatter, or for a source without slides.
 */
export function splitSlides(source: string, file: string): SplitSlides {
  const text = normalizeSource(source);
  const lines = splitLines(text);
  const opening = headmatterOpening(lines);
  const lineAt = (index: number): number => lines[index]?.start ?? text.length;

  let headmatter: Readonly<Record<string, unknown>> = {};
  const slides: RawSlide[] = [];
  let sourceIndex = opening === null ? 0 : opening + 1;
  let afterSeparator = opening !== null;
  let isFirst = true;
  while (sourceIndex <= lines.length) {
    const readYaml = isFirst ? readEnclosedYaml : readFrontmatter;
    const frontmatter = afterSeparator ? readYaml(text, lines, sourceIndex, file) : null;
    const bodyIndex = frontmatter?.bodyIndex ?? sourceIndex;
    const scanner = new MarkdownScanner();
    const strayCommentLines: number[] = [];
    let endIndex = bodyIndex;
    for (; endIndex < lines.length; endIndex += 1) {
      const line = lines[endIndex];
      if (line === undefined || (scanner.atStructure && isSeparator(line))) {
        break;
      }
      const strays = scanner.strayCommentOpens.length;
      scanner.feed(line);
      if (scanner.strayCommentOpens.length > strays) {
        strayCommentLines.push(lineNumber(endIndex));
      }
    }
    const value = frontmatter?.value ?? {};
    if (isFirst) {
      headmatter = value;
    }
    const body = text.slice(lineAt(bodyIndex), lineAt(endIndex));
    const hasOwnFrontmatter = frontmatter !== null && !isFirst;
    if (hasOwnFrontmatter || body.trim() !== '') {
      slides.push({
        frontmatter: value,
        headmatter: isFirst,
        body,
        line: lineNumber(sourceIndex),
        source: text.slice(lineAt(sourceIndex), lineAt(endIndex)),
        strayCommentLines,
      });
    }
    sourceIndex = endIndex + 1;
    afterSeparator = true;
    isFirst = false;
  }
  if (slides.length === 0) {
    throw new SlidesSyntaxError(`${file} contains no slides`, file, FIRST_LINE);
  }
  return { headmatter, slides };
}
