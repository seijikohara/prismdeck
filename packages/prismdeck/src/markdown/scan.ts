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

const LINE_FEED = '\n';
const COMMENT_OPEN = '<!--';
const COMMENT_CLOSE = '-->';
/** A fence opens with three or more backticks or tildes, indented by three spaces or fewer. */
const FENCE_OPEN_PATTERN = /^ {0,3}(`{3,}|~{3,})(.*)$/;
const FENCE_CLOSE_PATTERN = /^ {0,3}(`{3,}|~{3,})\s*$/;
const BACKTICK = '`';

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

/**
 * Tracks fenced code blocks and HTML comments line by line, so callers can tell Markdown
 * structure (separators, step markers, notes) from text inside code or comments.
 */
export class MarkdownScanner {
  #fence: Fence | null = null;
  /** Offset of the `<!--` of the comment that is still open, or `null`. */
  #commentStart: number | null = null;
  readonly #comments: CommentSpan[] = [];

  /** Whether the next line starts outside fenced code and outside an HTML comment. */
  get atStructure(): boolean {
    return this.#fence === null && this.#commentStart === null;
  }

  /** The comments closed so far, outside fenced code, in source order. */
  get comments(): readonly CommentSpan[] {
    return this.#comments;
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

  #scanComments(line: SourceLine): void {
    let index = 0;
    while (index < line.text.length) {
      if (this.#commentStart === null) {
        const open = line.text.indexOf(COMMENT_OPEN, index);
        if (open === -1) {
          return;
        }
        this.#commentStart = line.start + open;
        index = open + COMMENT_OPEN.length;
      } else {
        const close = line.text.indexOf(COMMENT_CLOSE, index);
        if (close === -1) {
          return;
        }
        index = close + COMMENT_CLOSE.length;
        this.#comments.push({ start: this.#commentStart, end: line.start + index });
        this.#commentStart = null;
      }
    }
  }
}
