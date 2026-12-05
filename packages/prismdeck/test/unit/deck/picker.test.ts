import { PAGE_MOVE_IDS, type DeckSettings } from '../../../src/deck-data.ts';
import { isPageMoveId, moveForStep } from '../../../src/runtime/deck/moves.ts';
import { createPicker, initialSeed, mulberry32 } from '../../../src/runtime/deck/picker.ts';
import { makeDeck } from './decks.ts';

test('mulberry32 gives the same numbers in [0, 1) for the same seed', () => {
  const a = mulberry32(42);
  const b = mulberry32(42);
  const c = mulberry32(43);
  const first = Array.from({ length: 100 }, a);
  expect(Array.from({ length: 100 }, b)).toEqual(first);
  expect(Array.from({ length: 100 }, c)).not.toEqual(first);
  for (const value of first) {
    expect(value).toBeGreaterThanOrEqual(0);
    expect(value).toBeLessThan(1);
  }
});

test('mulberry32 takes the seed modulo 2^32', () => {
  expect(mulberry32(2 ** 32 + 5)()).toBe(mulberry32(5)());
});

test('never repeats the previous move and is reproducible with a seed', () => {
  const a = createPicker(PAGE_MOVE_IDS, mulberry32(7));
  const b = createPicker(PAGE_MOVE_IDS, mulberry32(7));
  const seen = new Set<string>();
  for (let i = 0; i < 200; i++) {
    const previous = a.last;
    const m = a.pick();
    expect(m).not.toBe(previous);
    expect(a.last).toBe(m);
    expect(b.pick()).toBe(m);
    seen.add(m);
  }
  expect([...seen].toSorted()).toEqual([...PAGE_MOVE_IDS].toSorted());
});

test('starts with no previous move', () => {
  expect(createPicker(PAGE_MOVE_IDS, mulberry32(1)).last).toBeNull();
});

test('a page move set by a slide counts as the previous move', () => {
  for (let seed = 0; seed < 50; seed++) {
    const picker = createPicker(PAGE_MOVE_IDS, mulberry32(seed));
    picker.record('particles');
    expect(picker.last).toBe('particles');
    expect(picker.pick()).not.toBe('particles');
  }
});

test('a grand-tour between two picks does not reset the exclusion', () => {
  const deck = makeDeck([{}, {}, { layout: 'end' }]);
  const tour = moveForStep(deck, { slide: 1, step: 0 }, { slide: 2, step: 0 });
  expect(tour).toBe('grand-tour');
  // The caller hands only page moves to the picker; a fixed move is not one.
  expect(isPageMoveId(tour)).toBe(false);
  for (let seed = 0; seed < 50; seed++) {
    const picker = createPicker(PAGE_MOVE_IDS, mulberry32(seed));
    const m = picker.pick();
    expect(picker.last).toBe(m);
    expect(picker.pick()).not.toBe(m);
  }
});

test('returns the only move of a one-move pool even if it repeats', () => {
  const picker = createPicker(['particles'], mulberry32(1));
  picker.record('particles');
  expect(picker.pick()).toBe('particles');
  expect(picker.pick()).toBe('particles');
});

test('picks from the whole pool when the previous move is outside it', () => {
  const picker = createPicker(['neon-burn', 'glitch-slit'], () => 0);
  picker.record('particles');
  expect(picker.pick()).toBe('neon-burn');
  expect(picker.pick()).toBe('glitch-slit');
});

test('stays in range for a random source that returns 1', () => {
  const picker = createPicker(['neon-burn', 'glitch-slit', 'page-curl'], () => 1);
  expect(picker.pick()).toBe('page-curl');
  expect(picker.pick()).toBe('glitch-slit');
});

test('rejects an empty pool', () => {
  expect(() => createPicker([], mulberry32(1))).toThrow(RangeError);
});

const SETTINGS: DeckSettings = makeDeck([{}]).settings;

test('uses the configured seed, else one random 32-bit value', () => {
  const requests: number[] = [];
  const crypto: Pick<Crypto, 'getRandomValues'> = {
    getRandomValues: <T extends ArrayBufferView | null>(array: T): T => {
      if (array instanceof Uint32Array) {
        requests.push(array.length);
        array[0] = 123_456_789;
      }
      return array;
    },
  };
  expect(initialSeed({ ...SETTINGS, seed: 7 }, crypto)).toBe(7);
  expect(initialSeed({ ...SETTINGS, seed: 0 }, crypto)).toBe(0);
  expect(requests).toEqual([]);
  expect(initialSeed({ ...SETTINGS, seed: null }, crypto)).toBe(123_456_789);
  expect(requests).toEqual([1]);
});
