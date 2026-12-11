// @vitest-environment happy-dom
import { commandForKey, leavesKeyToTarget } from '../../../src/runtime/deck/keys.ts';

interface Modifiers {
  readonly metaKey?: boolean;
  readonly ctrlKey?: boolean;
  readonly altKey?: boolean;
  readonly shiftKey?: boolean;
}

function key(value: string, modifiers: Modifiers = {}) {
  return {
    key: value,
    metaKey: modifiers.metaKey ?? false,
    ctrlKey: modifiers.ctrlKey ?? false,
    altKey: modifiers.altKey ?? false,
    shiftKey: modifiers.shiftKey ?? false,
  };
}

test('maps the deck keys', () => {
  expect(commandForKey(key('ArrowRight'))).toBe('next');
  expect(commandForKey(key(' ', { shiftKey: true }))).toBe('prev');
  expect(commandForKey(key('L', { shiftKey: true }))).toBe('toggleVariant');
  expect(commandForKey(key('o'))).toBe('toggleOverview');
  expect(commandForKey(key('Escape'))).toBe('leaveOverview');
  expect(commandForKey(key('l', { metaKey: true }))).toBeNull();
});

test('maps every key of the key table', () => {
  const table: readonly (readonly [string, string])[] = [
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
    ['T', 'toggleHud'],
    ['f', 'fullscreen'],
    ['F', 'fullscreen'],
    ['O', 'toggleOverview'],
    ['?', 'toggleHelp'],
  ];
  expect(table.map(([value]) => [value, commandForKey(key(value))])).toEqual(table);
});

test('Shift changes only Space', () => {
  expect(commandForKey(key('?', { shiftKey: true }))).toBe('toggleHelp');
  expect(commandForKey(key('ArrowRight', { shiftKey: true }))).toBe('next');
  expect(commandForKey(key('Enter', { shiftKey: true }))).toBe('next');
});

test('leaves keys held with Meta, Ctrl or Alt and unbound keys to the browser', () => {
  expect(commandForKey(key('ArrowRight', { ctrlKey: true }))).toBeNull();
  expect(commandForKey(key('f', { altKey: true }))).toBeNull();
  expect(commandForKey(key(' ', { metaKey: true, shiftKey: true }))).toBeNull();
  expect(commandForKey(key('x'))).toBeNull();
  expect(commandForKey(key('Tab'))).toBeNull();
});

/** A keydown of `value` whose target is `target`. */
function keyOn(value: string, target: Element) {
  return { key: value, target };
}

/** An element made from `html`, in the document. */
function element(html: string): Element {
  const host = document.createElement('div');
  host.innerHTML = html;
  document.body.replaceChildren(host);
  const made = host.firstElementChild;
  if (made === null) {
    throw new Error(`no element in ${html}`);
  }
  return made;
}

/** The deck keys, letters and arrows alike. */
const DECK_KEYS = ['ArrowRight', 'ArrowLeft', 'Home', 'End', 'l', 't', 'f', 'o', '?', 'Escape'];

/**
 * For each of `htmls`, the HTML and the deck keys whose `leavesKeyToTarget` is `leaves` on
 * the element it makes, or on its `p` when it has one.
 */
function keysLeft(htmls: readonly string[], leaves: boolean): (readonly [string, string[]])[] {
  return htmls.map((html) => {
    const target = element(html);
    const inner = target.querySelector('p') ?? target;
    return [html, DECK_KEYS.filter((value) => leavesKeyToTarget(keyOn(value, inner)) === leaves)];
  });
}

test('leaves Enter and Space to a control that acts on them, and the deck keys to the deck', () => {
  for (const html of ['<button>Go</button>', '<a href="#/2">Two</a>', '<summary>More</summary>']) {
    expect(leavesKeyToTarget(keyOn('Enter', element(html)))).toBe(true);
    expect(leavesKeyToTarget(keyOn(' ', element(html)))).toBe(true);
    expect(DECK_KEYS.filter((value) => leavesKeyToTarget(keyOn(value, element(html))))).toEqual([]);
  }
  expect(leavesKeyToTarget(keyOn('ArrowRight', element('<p>Text</p>')))).toBe(false);
});

test('leaves every key to an element that takes typed text', () => {
  const htmls = [
    '<input>',
    '<input type="text">',
    '<input type="search">',
    '<input type="email">',
    '<input type="number">',
    '<input type="date">',
    '<input type="unknown-type">',
    '<textarea></textarea>',
    '<select><option>One</option></select>',
    '<div contenteditable></div>',
    '<div contenteditable="true"></div>',
    '<div contenteditable="plaintext-only"></div>',
    '<div contenteditable><p>Inside</p></div>',
  ];
  expect(keysLeft(htmls, false)).toEqual(htmls.map((html) => [html, []]));
});

test('gives the deck keys to inputs without text and to content that is not editable', () => {
  const htmls = [
    '<input type="checkbox">',
    '<input type="radio">',
    '<input type="button">',
    '<input type="range">',
    '<input type="color">',
    '<div contenteditable="false"></div>',
    '<div contenteditable><p contenteditable="false">Fixed</p></div>',
  ];
  expect(keysLeft(htmls, true)).toEqual(htmls.map((html) => [html, []]));
});
