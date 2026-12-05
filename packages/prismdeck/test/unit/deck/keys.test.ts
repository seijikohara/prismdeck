import { commandForKey } from '../../../src/runtime/deck/keys.ts';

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
