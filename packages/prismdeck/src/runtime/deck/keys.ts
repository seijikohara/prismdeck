/**
 * The deck's keyboard bindings. The caller decides whether a key reaches this map at all:
 * `Enter` and `Space` on a focused button, link or form control belong to that control.
 */

export type Command =
  | 'next'
  | 'prev'
  | 'first'
  | 'last'
  | 'toggleVariant'
  | 'toggleHud'
  | 'toggleHelp'
  | 'fullscreen'
  | 'toggleOverview'
  | 'leaveOverview';

/** `KeyboardEvent.key` values, single characters in lower case, mapped to commands. */
const KEY_COMMANDS: ReadonlyMap<string, Command> = new Map<string, Command>([
  ['ArrowRight', 'next'],
  [' ', 'next'],
  ['PageDown', 'next'],
  ['Enter', 'next'],
  ['ArrowLeft', 'prev'],
  ['PageUp', 'prev'],
  ['Home', 'first'],
  ['End', 'last'],
  ['l', 'toggleVariant'],
  ['t', 'toggleHud'],
  ['f', 'fullscreen'],
  ['o', 'toggleOverview'],
  ['Escape', 'leaveOverview'],
  ['?', 'toggleHelp'],
]);

const SPACE_KEY = ' ';

/** Single characters match in either case; named keys such as `Enter` match as they are. */
function normalize(key: string): string {
  return key.length === 1 ? key.toLowerCase() : key;
}

/**
 * The command bound to the key of `e`, or null. Keys held with Meta, Ctrl or Alt belong to
 * the browser. Shift changes only Space, which then goes back; `?` and `L` match with Shift
 * held.
 */
export function commandForKey(
  e: Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey'>,
): Command | null {
  if (e.metaKey || e.ctrlKey || e.altKey) {
    return null;
  }
  if (e.shiftKey && e.key === SPACE_KEY) {
    return 'prev';
  }
  return KEY_COMMANDS.get(normalize(e.key)) ?? null;
}

/** Elements that act on Enter and Space themselves; those keys are left to them. */
const SELF_ACTIVATING = 'button, a[href], input, textarea, select, summary, [contenteditable]';
const ACTIVATION_KEYS: ReadonlySet<string> = new Set(['Enter', SPACE_KEY]);

/** Whether `event` is Enter or Space on an element that acts on it, which keeps the key. */
export function leavesKeyToTarget(event: Pick<KeyboardEvent, 'key' | 'target'>): boolean {
  return (
    ACTIVATION_KEYS.has(event.key) &&
    event.target instanceof Element &&
    event.target.closest(SELF_ACTIVATING) !== null
  );
}
