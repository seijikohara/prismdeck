/**
 * Helpers that the configuration code and the Markdown compiler share. Pure, with no import, so
 * either side imports them without loading the other.
 */

/** The line ending of the normalized `slides.md` text. */
export const LINE_FEED = '\n';

/** Whether `value` is an object that is neither `null` nor an array. */
export function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
