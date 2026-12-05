import { MarkdownScanner, splitLines } from './scan.ts';

/** A line that holds only this comment splits a slide into steps. It never becomes a note. */
export const STEP_MARKER = '<!-- step -->';

const COMMENT_OPEN_LENGTH = '<!--'.length;
const COMMENT_CLOSE_LENGTH = '-->'.length;

/** A slide body without its speaker notes, and the notes. */
export interface ExtractedNotes {
  readonly body: string;
  /** The Markdown of the notes, trimmed; `null` when the slide has no notes. */
  readonly notes: string | null;
}

/**
 * Takes the last HTML comment of a slide body as the speaker notes when only whitespace follows
 * it. Comments inside fenced code, empty comments and the step marker are not notes.
 */
export function extractNotes(body: string): ExtractedNotes {
  const scanner = new MarkdownScanner();
  for (const line of splitLines(body)) {
    scanner.feed(line);
  }
  const last = scanner.comments.at(-1);
  if (last === undefined || last.end !== body.trimEnd().length) {
    return { body, notes: null };
  }
  const comment = body.slice(last.start, last.end);
  const notes = body
    .slice(last.start + COMMENT_OPEN_LENGTH, last.end - COMMENT_CLOSE_LENGTH)
    .trim();
  if (comment === STEP_MARKER || notes === '') {
    return { body, notes: null };
  }
  return { body: body.slice(0, last.start), notes };
}

/**
 * Splits a slide body into steps at lines that hold only {@link STEP_MARKER}, outside fenced code
 * and HTML comments. The marker lines are removed; the result has at least one step.
 */
export function splitSteps(body: string): readonly string[] {
  const steps: string[] = [];
  const scanner = new MarkdownScanner();
  let stepStart = 0;
  for (const line of splitLines(body)) {
    if (scanner.atStructure && line.text.trim() === STEP_MARKER) {
      steps.push(body.slice(stepStart, line.start));
      stepStart = line.end;
      continue;
    }
    scanner.feed(line);
  }
  steps.push(body.slice(stepStart));
  return steps;
}
