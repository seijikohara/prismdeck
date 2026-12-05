// @vitest-environment happy-dom
import type { ViewState } from '../../../src/runtime/stage/types.ts';
import { formatElapsed, mountHud } from '../../../src/runtime/ui/hud.ts';

function at(slide: number, step = 0): ViewState {
  return { slide, step, variant: 'keynote' };
}

/** A HUD on a fresh header with a clock that the test sets. */
function setup() {
  const header = document.createElement('header');
  document.body.replaceChildren(header);
  let now = 0;
  const hud = mountHud(header, () => now);
  const element = (): HTMLElement => {
    const found = header.querySelector<HTMLElement>('.hud');
    if (found === null) {
      throw new Error('the HUD is missing');
    }
    return found;
  };
  return {
    hud,
    element,
    shown: () => element().textContent,
    setNow: (ms: number) => {
      now = ms;
    },
  };
}

afterEach(() => {
  vi.useRealTimers();
});

test('formats elapsed time', () => {
  expect(formatElapsed(0)).toBe('0:00');
  expect(formatElapsed(65_000)).toBe('1:05');
  expect(formatElapsed(65_999)).toBe('1:05');
  expect(formatElapsed(3_599_000)).toBe('59:59');
  expect(formatElapsed(3_600_000)).toBe('1:00:00');
  expect(formatElapsed(3_725_000)).toBe('1:02:05');
});

test('mounts hidden into the header as a timer', () => {
  const { element } = setup();
  expect(element().hidden).toBe(true);
  expect(element().getAttribute('role')).toBe('timer');
});

test('starts the clock at the first move away from slide 1 or when first shown', () => {
  vi.useFakeTimers();
  const moved = setup();
  moved.setNow(1000);
  moved.hud.startAt(at(0, 1));
  moved.setNow(2000);
  moved.hud.startAt(at(1));
  moved.setNow(5000);
  moved.hud.startAt(at(2));
  moved.setNow(12_000);
  moved.hud.toggle();
  expect(moved.element().hidden).toBe(false);
  expect(moved.shown()).toContain('0:10');

  const shown = setup();
  shown.setNow(4000);
  shown.hud.toggle();
  expect(shown.shown()).toContain('0:00');
  shown.setNow(69_000);
  shown.hud.startAt(at(1));
  vi.advanceTimersByTime(1000);
  expect(shown.shown()).toContain('1:05');
});

test('refreshes the clock while shown and stops while hidden', () => {
  vi.useFakeTimers();
  const { hud, element, shown, setNow } = setup();
  hud.startAt(at(1));
  hud.toggle();
  setNow(3000);
  vi.advanceTimersByTime(1000);
  expect(shown()).toContain('0:03');

  hud.toggle();
  expect(element().hidden).toBe(true);
  setNow(9000);
  vi.advanceTimersByTime(5000);
  expect(shown()).toContain('0:03');
  expect(vi.getTimerCount()).toBe(0);
});
