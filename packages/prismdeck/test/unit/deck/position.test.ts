import {
  clampPosition,
  followSlide,
  next,
  overviewTarget,
  parseHash,
  prev,
  toHash,
} from '../../../src/runtime/deck/position.ts';
import { deckOf, makeDeck } from './decks.ts';

const deck = makeDeck([{ steps: 1 }, { steps: 3 }, { steps: 1 }]);

test('walks steps then slides, and opens a previous slide at its last step', () => {
  expect(next({ slide: 0, step: 0 }, deck)).toEqual({ slide: 1, step: 0 });
  expect(next({ slide: 1, step: 0 }, deck)).toEqual({ slide: 1, step: 1 });
  expect(next({ slide: 1, step: 2 }, deck)).toEqual({ slide: 2, step: 0 });
  expect(prev({ slide: 2, step: 0 }, deck)).toEqual({ slide: 1, step: 2 });
  expect(prev({ slide: 1, step: 1 }, deck)).toEqual({ slide: 1, step: 0 });
  expect(next({ slide: 2, step: 0 }, deck)).toBeNull();
  expect(prev({ slide: 0, step: 0 }, deck)).toBeNull();
});

test('formats and parses 1-based hashes', () => {
  expect(toHash({ slide: 0, step: 0 })).toBe('#/1');
  expect(toHash({ slide: 1, step: 0 })).toBe('#/2');
  expect(toHash({ slide: 1, step: 2 })).toBe('#/2/3');
  expect(parseHash('#/2', deck)).toEqual({ slide: 1, step: 0 });
  expect(parseHash('#/2/3', deck)).toEqual({ slide: 1, step: 2 });
  expect(parseHash('#/2/9', deck)).toEqual({ slide: 1, step: 0 });
  expect(parseHash('#/2/0', deck)).toEqual({ slide: 1, step: 0 });
  expect(parseHash('#/x', deck)).toEqual({ slide: 0, step: 0 });
});

test('maps an unknown or malformed hash to the first slide', () => {
  const hashes = ['', '#', '#/', '#/0', '#/4', '#/2/x', '#/2/3/1', '#2', '#/-1', '#/1.5'];
  expect(hashes.map((hash) => [hash, parseHash(hash, deck)])).toEqual(
    hashes.map((hash) => [hash, { slide: 0, step: 0 }]),
  );
});

test('reads back every position it formats', () => {
  for (const pos of [
    { slide: 0, step: 0 },
    { slide: 1, step: 1 },
    { slide: 1, step: 2 },
    { slide: 2, step: 0 },
  ]) {
    expect(parseHash(toHash(pos), deck)).toEqual(pos);
  }
});

test('clamps a position to a smaller deck', () => {
  expect(clampPosition({ slide: 5, step: 2 }, deck)).toEqual({ slide: 2, step: 0 });
  expect(clampPosition({ slide: 1, step: 7 }, deck)).toEqual({ slide: 1, step: 2 });
  expect(clampPosition({ slide: -1, step: -1 }, deck)).toEqual({ slide: 0, step: 0 });
  expect(clampPosition({ slide: 1, step: 1 }, deck)).toEqual({ slide: 1, step: 1 });
});

test('rejects a deck without slides', () => {
  expect(() => clampPosition({ slide: 0, step: 0 }, makeDeck([]))).toThrow(RangeError);
});

test('follows the current slide by id after a deck update', () => {
  const before = deckOf(['a', 'b', 'c', 'd']);
  expect(followSlide({ slide: 1, step: 0 }, before, deckOf(['a', 'x', 'b', 'c', 'd']))).toEqual({
    slide: 2,
    step: 0,
  });
  expect(followSlide({ slide: 2, step: 0 }, before, deckOf(['b', 'c', 'd']))).toEqual({
    slide: 1,
    step: 0,
  });
});

test('follows the occurrence nearest the old index when several slides share the id', () => {
  const before = deckOf(['a', 'b', 'c', 'b', 'e']);
  const after = deckOf(['b', 'a', 'c', 'x', 'b', 'e']);
  expect(followSlide({ slide: 3, step: 0 }, before, after)).toEqual({ slide: 4, step: 0 });
  expect(followSlide({ slide: 1, step: 0 }, before, after)).toEqual({ slide: 0, step: 0 });
});

test('clamps the step of the followed slide to its new step count', () => {
  const before = makeDeck([{ id: 'a' }, { id: 'b', steps: 3 }]);
  const after = makeDeck([{ id: 'x' }, { id: 'a' }, { id: 'b', steps: 2 }]);
  expect(followSlide({ slide: 1, step: 2 }, before, after)).toEqual({ slide: 2, step: 1 });
});

test('keeps the index, clamped, when the current slide changed', () => {
  const before = deckOf(['a', 'b', 'c']);
  expect(followSlide({ slide: 1, step: 0 }, before, deckOf(['a', 'b2', 'c']))).toEqual({
    slide: 1,
    step: 0,
  });
  expect(followSlide({ slide: 2, step: 0 }, before, deckOf(['a', 'b']))).toEqual({
    slide: 1,
    step: 0,
  });
});

test('the overview moves to the neighbor slide of the slide it was entered from', () => {
  expect(overviewTarget('next', { slide: 0, step: 0 }, deck)).toEqual({ slide: 1, step: 0 });
  expect(overviewTarget('next', { slide: 1, step: 2 }, deck)).toEqual({ slide: 2, step: 0 });
  expect(overviewTarget('prev', { slide: 2, step: 0 }, deck)).toEqual({ slide: 1, step: 2 });
  expect(overviewTarget('prev', { slide: 1, step: 1 }, deck)).toEqual({ slide: 0, step: 0 });
  expect(overviewTarget('prev', { slide: 0, step: 0 }, deck)).toBeNull();
  expect(overviewTarget('next', { slide: 2, step: 0 }, deck)).toBeNull();
});
