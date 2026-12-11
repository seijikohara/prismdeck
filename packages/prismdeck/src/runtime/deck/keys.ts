/**
 * The deck's keyboard bindings. The caller decides whether a key reaches this map at all
 * (`leavesKeyToTarget`): every key typed into a text field, a list box or editable content
 * belongs to it, and `Enter` and `Space` on a focused button, link or form control belong to
 * that control.
 */
import { isElement } from '../dom/nodes.ts';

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

/** Elements that take every key typed into them; an `input` takes them by its type. */
const TEXT_ENTRY = 'textarea, select';
const INPUT_TAG = 'input';
const TYPE_ATTRIBUTE = 'type';
/** `input` types without typed text; every other type, an unknown one included, takes text. */
const NON_TEXT_INPUT_TYPES: ReadonlySet<string> = new Set([
  'button',
  'checkbox',
  'color',
  'file',
  'hidden',
  'image',
  'radio',
  'range',
  'reset',
  'submit',
]);
const CONTENTEDITABLE_ATTRIBUTE = 'contenteditable';
/** The `contenteditable` value that makes an element and its content not editable. */
const NOT_EDITABLE = 'false';

/**
 * Whether `element` takes the keys typed into it: an `input` of a type with text, a
 * `textarea`, a `select`, or content whose nearest `contenteditable` is not `false`.
 */
function takesText(element: Element): boolean {
  if (element.matches(TEXT_ENTRY)) {
    return true;
  }
  if (element.localName === INPUT_TAG) {
    const type = element.getAttribute(TYPE_ATTRIBUTE)?.toLowerCase() ?? '';
    return !NON_TEXT_INPUT_TYPES.has(type);
  }
  const editable = element.closest(`[${CONTENTEDITABLE_ATTRIBUTE}]`);
  return (
    editable !== null &&
    editable.getAttribute(CONTENTEDITABLE_ATTRIBUTE)?.toLowerCase() !== NOT_EDITABLE
  );
}

/**
 * Whether the target of `event` keeps the key: every key on an element that takes typed
 * text, and Enter and Space on an element that acts on them.
 */
export function leavesKeyToTarget(event: Pick<KeyboardEvent, 'key' | 'target'>): boolean {
  const { target } = event;
  if (!isElement(target)) {
    return false;
  }
  return (
    takesText(target) ||
    (ACTIVATION_KEYS.has(event.key) && target.closest(SELF_ACTIVATING) !== null)
  );
}
