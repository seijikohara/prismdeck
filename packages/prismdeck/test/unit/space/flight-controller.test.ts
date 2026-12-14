import { PAGE_MOVE_IDS, type PageMoveId } from '../../../src/deck-data.ts';
import {
  FIXED_MOVE_DURATION_MS,
  FIXED_MOVE_IDS,
  type FixedMoveId,
  PAGE_MOVE_DURATION_MS,
} from '../../../src/runtime/deck/moves.ts';
import { type Picker, createPicker, mulberry32 } from '../../../src/runtime/deck/picker.ts';
import { TRANSITION_MAX_PIXEL_RATIO } from '../../../src/runtime/stage/constants.ts';
import {
  FlightController,
  type FlightControllerOptions,
  transitionFrameSize,
} from '../../../src/runtime/stage/space/flight-controller.ts';
import { cameraAt, moveEnergy } from '../../../src/runtime/stage/space/flights.ts';
import type { Pose } from '../../../src/runtime/stage/space/math.ts';

type MoveId = PageMoveId | FixedMoveId;

const ALL_MOVES: readonly MoveId[] = [...PAGE_MOVE_IDS, ...FIXED_MOVE_IDS];
const START_MS = 1000;
const SEED = 7;
const FROM: Pose = { position: [-1700, -1300, 600], rotation: [0.07, 0.2, -0.05], scale: 1 };
const TO: Pose = { position: [0, -1500, -600], rotation: [-0.09, -0.2, 0.07], scale: 1 };
const OVERVIEW: Pose = { position: [-850, -1400, 9000], rotation: [0, 0, 0], scale: 1 };

function durationOf(move: MoveId): number {
  switch (move) {
    case 'step-descend':
    case 'card-flip':
    case 'grand-tour':
    case 'overview-enter':
    case 'overview-leave':
      return FIXED_MOVE_DURATION_MS[move];
    default:
      return PAGE_MOVE_DURATION_MS[move];
  }
}

/** A picker that notes its calls, over every page move, seeded with SEED. */
function recordingPicker(): { picker: Picker; calls: string[] } {
  const inner = createPicker(PAGE_MOVE_IDS, mulberry32(SEED));
  const calls: string[] = [];
  const picker: Picker = {
    pick() {
      const move = inner.pick();
      calls.push(`pick ${move}`);
      return move;
    },
    record(move) {
      calls.push(`record ${move}`);
      inner.record(move);
    },
    get last() {
      return inner.last;
    },
  };
  return { picker, calls };
}

function controllerOf(params: Partial<FlightControllerOptions['params']> = {}): {
  controller: FlightController;
  calls: string[];
} {
  const { picker, calls } = recordingPicker();
  const controller = new FlightController({
    picker,
    random: mulberry32(SEED + 1),
    params: { transition: null, freeze: null, ...params },
    overview: () => OVERVIEW,
  });
  return { controller, calls };
}

/** The moves and seeds of twenty random page moves in a row of a fresh controller. */
function randomPicks(): string[] {
  const { controller } = controllerOf();
  return Array.from({ length: 20 }, () => {
    const { move, seed } = controller.pickPage('random');
    return `${move} ${seed}`;
  });
}

describe('FlightController', () => {
  test('rests without a move', () => {
    const { controller } = controllerOf();
    expect(controller.running).toBe(false);
    expect(controller.move).toBeNull();
    expect(controller.frame(START_MS)).toBeNull();
  });

  test.each(ALL_MOVES)(
    'flies %s over its duration from its first frame, and lands on its destination',
    (move) => {
      const { controller } = controllerOf();
      const ends = vi.fn<() => void>();
      controller.onEnd(ends);
      const page = PAGE_MOVE_IDS.find((id) => id === move);
      const seed = page === undefined ? 0 : 0.25;
      if (page === undefined) {
        controller.start(move, FROM, TO);
      } else {
        controller.start(page, FROM, TO, { move: page, seed });
      }
      expect(controller.running).toBe(true);
      expect(controller.move).toBe(move);
      expect(controller.frame(START_MS)).toEqual({ camera: FROM, energy: 0, t: 0 });
      const half = START_MS + durationOf(move) / 2;
      expect(controller.frame(half)).toEqual({
        camera: cameraAt(move, FROM, TO, 0.5, seed, OVERVIEW),
        energy: moveEnergy(move, 0.5),
        t: 0.5,
      });
      expect(ends).not.toHaveBeenCalled();
      expect(controller.frame(START_MS + durationOf(move))).toEqual({
        camera: TO,
        energy: 0,
        t: 1,
      });
      expect(ends).toHaveBeenCalledTimes(1);
      expect(controller.running).toBe(false);
      expect(controller.frame(START_MS + durationOf(move) + 1)).toBeNull();
    },
  );

  test('writes every frame of every move into one frame and one camera pose', () => {
    const { controller } = controllerOf();
    controller.start('particles', FROM, TO, { move: 'particles', seed: 0.25 });
    const first = controller.frame(START_MS);
    const camera = controller.frame(START_MS + durationOf('particles') / 4)?.camera;
    for (const share of [0.3, 0.5, 0.8]) {
      const now = START_MS + durationOf('particles') * share;
      const sample = controller.frame(now);
      expect(sample).toBe(first);
      expect(sample?.camera).toBe(camera);
      expect(sample?.camera).toEqual(cameraAt('particles', FROM, TO, share, 0.25, OVERVIEW));
    }
    controller.start('step-descend', FROM, TO);
    controller.frame(START_MS);
    const descent = controller.frame(START_MS + durationOf('step-descend') / 2);
    expect(descent).toBe(first);
    expect(descent?.camera).toBe(camera);
    expect(descent?.camera).toEqual(cameraAt('step-descend', FROM, TO, 0.5, 0, OVERVIEW));
  });

  test.each(ALL_MOVES)('freeze holds %s at the given progress', (move) => {
    const { controller } = controllerOf({ freeze: 0.3 });
    const ends = vi.fn<() => void>();
    controller.onEnd(ends);
    controller.start(move, FROM, TO);
    for (const now of [START_MS, START_MS + durationOf(move), START_MS + 10 * durationOf(move)]) {
      const sample = controller.frame(now);
      expect(sample?.t).toBe(0.3);
      expect(sample?.energy).toBe(moveEnergy(move, 0.3));
    }
    expect(ends).not.toHaveBeenCalled();
    expect(controller.running).toBe(true);
  });

  test('replacePicker picks from the new pool and still excludes the previous page move', () => {
    const { controller } = controllerOf();
    expect(controller.pickPage('neon-burn').move).toBe('neon-burn');
    controller.replacePicker(createPicker(['neon-burn', 'page-curl'], mulberry32(SEED)));
    expect(Array.from({ length: 4 }, () => controller.pickPage('random').move)).toEqual([
      'page-curl',
      'neon-burn',
      'page-curl',
      'neon-burn',
    ]);
  });

  test('?transition= forces the page move but never the fixed moves', () => {
    const { controller, calls } = controllerOf({ transition: 'glitch-slit' });
    expect(controller.pickPage('random').move).toBe('glitch-slit');
    expect(controller.pickPage('page-curl').move).toBe('glitch-slit');
    // The forced move counts as the previous page move; the picker draws nothing.
    expect(calls).toEqual(['record glitch-slit', 'record glitch-slit']);
    controller.start('particles', FROM, TO);
    expect(controller.move).toBe('glitch-slit');
    for (const move of FIXED_MOVE_IDS) {
      controller.start(move, FROM, TO);
      expect(controller.move).toBe(move);
    }
    expect(calls).toHaveLength(3);
  });

  test('pickPage asks the picker for a random choice and records a set one', () => {
    const { controller, calls } = controllerOf();
    const random = controller.pickPage('random');
    expect(PAGE_MOVE_IDS).toContain(random.move);
    expect(calls).toEqual([`pick ${random.move}`]);
    const set = controller.pickPage('liquid-ripple');
    expect(set.move).toBe('liquid-ripple');
    expect(calls).toEqual([`pick ${random.move}`, 'record liquid-ripple']);
    for (const { seed } of [random, set]) {
      expect(seed).toBeGreaterThanOrEqual(0);
      expect(seed).toBeLessThan(1);
    }
  });

  test('fixed moves, the grand tour included, never reach the picker', () => {
    const { controller, calls } = controllerOf();
    for (const move of FIXED_MOVE_IDS) {
      controller.start(move, FROM, TO);
      controller.finish();
    }
    expect(calls).toEqual([]);
  });

  test('a page move started without a pick counts as the previous page move', () => {
    const { controller, calls } = controllerOf();
    controller.start('page-curl', FROM, TO);
    expect(calls).toEqual(['record page-curl']);
  });

  test('flies a page move with the seed of its pick', () => {
    const { controller } = controllerOf({ freeze: 0.5 });
    controller.start('particles', FROM, TO, { move: 'particles', seed: 0.71 });
    expect(controller.frame(START_MS)?.camera).toEqual(
      cameraAt('particles', FROM, TO, 0.5, 0.71, OVERVIEW),
    );
  });

  test('the same seeds pick the same moves', () => {
    expect(randomPicks()).toEqual(randomPicks());
  });

  test('finish() ends at the destination and fires onEnd once', () => {
    const { controller } = controllerOf();
    const ends = vi.fn<() => void>();
    controller.onEnd(ends);
    controller.start('step-descend', FROM, TO);
    controller.frame(START_MS);
    controller.frame(START_MS + 100);
    controller.finish();
    expect(ends).toHaveBeenCalledTimes(1);
    expect(controller.running).toBe(false);
    expect(controller.frame(START_MS + 200)).toBeNull();
    controller.finish();
    expect(ends).toHaveBeenCalledTimes(1);
  });

  test('a move started while another runs ends that one first', () => {
    const { controller } = controllerOf();
    const ends = vi.fn<() => void>();
    controller.onEnd(ends);
    controller.start('step-descend', FROM, TO);
    controller.start('card-flip', TO, TO);
    expect(ends).toHaveBeenCalledTimes(1);
    expect(controller.move).toBe('card-flip');
  });

  test('reads the overview as each move starts', () => {
    let overview = OVERVIEW;
    const { picker } = recordingPicker();
    const controller = new FlightController({
      picker,
      random: mulberry32(SEED),
      params: { transition: null, freeze: 0.5 },
      overview: () => overview,
    });
    controller.start('grand-tour', FROM, TO);
    overview = FROM;
    // The hold of the grand tour shows the overview read at its start.
    expect(controller.frame(START_MS)?.camera).toEqual(
      cameraAt('grand-tour', FROM, TO, 0.5, 0, OVERVIEW),
    );
  });
});

const STAGE = { width: 1920, height: 1080 };

describe('transitionFrameSize', () => {
  test('keeps the backing store up to the highest density', () => {
    expect(transitionFrameSize({ width: 1920, height: 1080 }, STAGE)).toEqual(STAGE);
    const densest = {
      width: STAGE.width * TRANSITION_MAX_PIXEL_RATIO,
      height: STAGE.height * TRANSITION_MAX_PIXEL_RATIO,
    };
    expect(transitionFrameSize(densest, STAGE)).toEqual(densest);
  });

  test('draws a finer backing store at the highest density, keeping its aspect', () => {
    expect(transitionFrameSize({ width: 3840, height: 2160 }, STAGE)).toEqual({
      width: 1920 * TRANSITION_MAX_PIXEL_RATIO,
      height: 1080 * TRANSITION_MAX_PIXEL_RATIO,
    });
    const laptop = { width: 1512, height: 982 };
    expect(transitionFrameSize({ width: 3024, height: 1964 }, laptop)).toEqual({
      width: Math.round(laptop.width * TRANSITION_MAX_PIXEL_RATIO),
      height: Math.round(laptop.height * TRANSITION_MAX_PIXEL_RATIO),
    });
  });

  test('keeps at least one texel, and a stage without width as it is', () => {
    expect(transitionFrameSize({ width: 3, height: 1 }, { width: 1, height: 1 })).toEqual({
      width: 2,
      height: 1,
    });
    expect(transitionFrameSize({ width: 0, height: 0 }, { width: 0, height: 0 })).toEqual({
      width: 0,
      height: 0,
    });
  });
});
