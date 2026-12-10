import { LINE_FEED } from '../shared.ts';

/** One line of a text and its offsets in that text. */
export interface SourceLine {
  /** The line without its line feed. */
  readonly text: string;
  /** Offset of the first character of the line. */
  readonly start: number;
  /** Offset after the line feed of the line, or the length of the text for the last line. */
  readonly end: number;
}

/** A closed HTML comment, from the start of `<!--` to the end of `-->`. */
export interface CommentSpan {
  readonly start: number;
  readonly end: number;
}

interface Fence {
  readonly marker: string;
  readonly length: number;
}

const COMMENT_OPEN = '<!--';
const COMMENT_CLOSE = '-->';
/** A fence opens with three or more backticks or tildes, indented by three spaces or fewer. */
const FENCE_OPEN_PATTERN = /^ {0,3}(`{3,}|~{3,})(.*)$/;
const FENCE_CLOSE_PATTERN = /^ {0,3}(`{3,}|~{3,})\s*$/;
const BACKTICK = '`';
/**
 * The text before a `<!--` that opens a comment running past its line: up to three spaces, as
 * for an HTML block of type 2 (CommonMark 0.31.2, 4.6 HTML blocks:
 * https://spec.commonmark.org/0.31.2/#html-blocks).
 */
const BLOCK_INDENT_PATTERN = /^ {0,3}$/;

/** Splits LF-normalized text into lines; a text that ends with a line feed ends with an empty line. */
export function splitLines(text: string): readonly SourceLine[] {
  const lines: SourceLine[] = [];
  let start = 0;
  for (const line of text.split(LINE_FEED)) {
    const end = Math.min(start + line.length + LINE_FEED.length, text.length);
    lines.push({ text: line, start, end });
    start = end;
  }
  return lines;
}

function openFence(line: string): Fence | null {
  const match = FENCE_OPEN_PATTERN.exec(line);
  const marker = match?.[1];
  if (match === null || marker === undefined) {
    return null;
  }
  const info = match[2] ?? '';
  // The info string of a backtick fence cannot contain a backtick (CommonMark 0.31.2, 4.5
  // Fenced code blocks: https://spec.commonmark.org/0.31.2/#fenced-code-blocks).
  if (marker.startsWith(BACKTICK) && info.includes(BACKTICK)) {
    return null;
  }
  return { marker: marker.charAt(0), length: marker.length };
}

function closesFence(fence: Fence, line: string): boolean {
  const marker = FENCE_CLOSE_PATTERN.exec(line)?.[1];
  return marker?.charAt(0) === fence.marker && marker.length >= fence.length;
}

/** The length of the run of backticks that starts at `index`. */
function backtickRunLength(text: string, index: number): number {
  let end = index;
  while (text.charAt(end) === BACKTICK) {
    end += 1;
  }
  return end - index;
}

/**
 * The offset after the code span whose opening backtick run of `length` starts at `index`, or
 * `null` when no run of the same length closes it on the line (CommonMark 0.31.2, 6.1 Code
 * spans: https://spec.commonmark.org/0.31.2/#code-spans).
 */
function codeSpanEnd(text: string, index: number, length: number): number | null {
  let at = text.indexOf(BACKTICK, index + length);
  while (at !== -1) {
    const run = backtickRunLength(text, at);
    if (run === length) {
      return at + run;
    }
    at = text.indexOf(BACKTICK, at + run);
  }
  return null;
}

/**
 * The offset of the first `<!--` at or after `from` that lies outside the code spans of the line,
 * or -1.
 */
function findCommentOpen(text: string, from: number): number {
  let index = from;
  while (index < text.length) {
    if (text.startsWith(COMMENT_OPEN, index)) {
      return index;
    }
    if (text.charAt(index) === BACKTICK) {
      const length = backtickRunLength(text, index);
      index = codeSpanEnd(text, index, length) ?? index + length;
    } else {
      index += 1;
    }
  }
  return -1;
}

/**
 * Tracks fenced code blocks and HTML comments line by line, so callers can tell Markdown
 * structure (separators, step markers, notes) from text inside code or comments.
 */
export class MarkdownScanner {
  #fence: Fence | null = null;
  /** Offset of the `<!--` of the comment that is still open, or `null`. */
  #commentStart: number | null = null;
  readonly #comments: CommentSpan[] = [];
  readonly #strayOpens: number[] = [];

  /** Whether the next line starts outside fenced code and outside an HTML comment. */
  get atStructure(): boolean {
    return this.#fence === null && this.#commentStart === null;
  }

  /** The comments closed so far, outside fenced code and code spans, in source order. */
  get comments(): readonly CommentSpan[] {
    return this.#comments;
  }

  /**
   * The offsets of each `<!--` so far that opens in the middle of a line, outside fenced code
   * and code spans, and does not close on its line. Such a `<!--` opens no comment that runs
   * past its line, so the scanner reads on past it and it never holds notes.
   */
  get strayCommentOpens(): readonly number[] {
    return this.#strayOpens;
  }

  /** Advances the state past one line. */
  feed(line: SourceLine): void {
    if (this.#fence !== null) {
      if (closesFence(this.#fence, line.text)) {
        this.#fence = null;
      }
      return;
    }
    if (this.#commentStart === null) {
      const fence = openFence(line.text);
      if (fence !== null) {
        this.#fence = fence;
        return;
      }
    }
    this.#scanComments(line);
  }

  /**
   * Records the comments of one line. A comment that closes on its line counts wherever it
   * starts outside a code span; a comment that runs past its line opens only where `<!--` starts
   * the line, after {@link BLOCK_INDENT_PATTERN}.
   */
  #scanComments(line: SourceLine): void {
    const { text } = line;
    let index = 0;
    if (this.#commentStart !== null) {
      const close = text.indexOf(COMMENT_CLOSE);
      if (close === -1) {
        return;
      }
      index = close + COMMENT_CLOSE.length;
      this.#comments.push({ start: this.#commentStart, end: line.start + index });
      this.#commentStart = null;
    }
    let open = findCommentOpen(text, index);
    while (open !== -1) {
      const close = text.indexOf(COMMENT_CLOSE, open + COMMENT_OPEN.length);
      if (close === -1) {
        if (BLOCK_INDENT_PATTERN.test(text.slice(0, open))) {
          this.#commentStart = line.start + open;
        } else {
          this.#strayOpens.push(line.start + open);
        }
        return;
      }
      index = close + COMMENT_CLOSE.length;
      this.#comments.push({ start: line.start + open, end: line.start + index });
      open = findCommentOpen(text, index);
    }
  }
}
