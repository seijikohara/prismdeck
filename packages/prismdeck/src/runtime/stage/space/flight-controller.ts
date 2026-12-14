/**
 * The clock of the spatial deck's moves: which move runs, its progress, and the camera pose
 * and energy at each frame. It draws nothing and touches no DOM; the renderer draws the cards
 * from `camera`, lets the card edges and the other cards glow and show with `energy`, and
 * takes over the destination when the move ends (`onEnd`).
 *
 * Page moves come from `pickPage`, which the renderer calls with the `EffectChoice` that
 * `moveForStep` returns, ahead of the move so that the move can ready its drawing before its
 * first frame: `random` asks the picker, a slide's `effect` or `?transition=` sets the move and
 * the picker records it as the previous page move. `?transition=` forces every page move,
 * never a fixed move. Fixed moves (`step-descend`, `card-flip`, `grand-tour`,
 * `overview-enter`, `overview-leave`) never reach the picker.
 *
 * A move's clock starts at its first frame, so time spent before that frame (preparing a
 * slide, waiting for a paint) does not skip part of the move. `?freeze=` holds every move at
 * one progress and never ends it. The deck's overview camera is read as each move starts.
 *
 * `frame` writes each frame into one FlightFrame and its camera into one pose, both kept by
 * the controller, so a frame allocates nothing.
 */
import type { EffectChoice, PageMoveId } from '../../../deck-data.ts';
import {
  FIXED_MOVE_DURATION_MS,
  type FixedMoveId,
  PAGE_MOVE_DURATION_MS,
  isPageMoveId,
} from '../../deck/moves.ts';
import type { DevParams } from '../../deck/params.ts';
import type { Picker } from '../../deck/picker.ts';
import type { CssSize } from '../backend.ts';
import { TRANSITION_MAX_PIXEL_RATIO } from '../constants.ts';
import type { TexelSize } from '../texels.ts';
import { cameraAtInto, moveEnergy } from './flights.ts';
import { type MutablePose, type Pose, clamp01, mutablePose } from './math.ts';

export type { TexelSize };

/** Any move the camera can make. */
type MoveId = PageMoveId | FixedMoveId;

/** The seed of a fixed move: only the page flight reads its seed. */
const FIXED_MOVE_SEED = 0;

/**
 * The size of the targets a move composes its views into, for a backing store of `backing`
 * texels over a stage of `css` CSS px: the backing store's, scaled down to
 * TRANSITION_MAX_PIXEL_RATIO texels per CSS px where it is finer.
 */
export function transitionFrameSize(backing: TexelSize, css: CssSize): TexelSize {
  const density = css.width > 0 ? backing.width / css.width : 1;
  if (density <= TRANSITION_MAX_PIXEL_RATIO) {
    return { width: backing.width, height: backing.height };
  }
  const scale = TRANSITION_MAX_PIXEL_RATIO / density;
  return {
    width: Math.max(1, Math.round(backing.width * scale)),
    height: Math.max(1, Math.round(backing.height * scale)),
  };
}

/** A page move picked ahead of its start (`pickPage`). */
export interface PageMovePick {
  readonly move: PageMoveId;
  /** The seed of the move's camera path and effect, in [0, 1). */
  readonly seed: number;
}

export interface FlightControllerOptions {
  /** The deck's random choice of page moves. */
  readonly picker: Picker;
  /** Draws the seeds of page moves, in [0, 1): the deck's seeded source. */
  readonly random: () => number;
  /** `?transition=` forces every page move; `?freeze=` holds every move at one progress. */
  readonly params: Pick<DevParams, 'transition' | 'freeze'>;
  /** The deck's overview camera on the stage as it is now (`DeckSpace.overview`). */
  readonly overview: () => Pose;
}

/** One frame of a running move. */
export interface FlightFrame {
  readonly camera: Pose;
  /** The glow of the card edges and the show of the other cards: 0 at both ends. */
  readonly energy: number;
  /** The move's progress, 0 to 1 of its duration. */
  readonly t: number;
}

/** The FlightFrame that `frame` writes again each frame. */
interface MutableFlightFrame extends FlightFrame {
  camera: Pose;
  energy: number;
  t: number;
}

interface RunningMove {
  readonly move: MoveId;
  readonly from: Pose;
  readonly to: Pose;
  readonly seed: number;
  readonly durationMs: number;
  /** The deck's overview camera as the move started. */
  readonly overview: Pose;
  /** Time of the move's first frame; null until that frame. */
  startMs: number | null;
}

function durationOf(move: MoveId): number {
  return isPageMoveId(move) ? PAGE_MOVE_DURATION_MS[move] : FIXED_MOVE_DURATION_MS[move];
}

export class FlightController {
  #picker: Picker;
  readonly #random: () => number;
  readonly #forced: PageMoveId | null;
  readonly #freeze: number | null;
  readonly #overview: () => Pose;
  readonly #listeners: (() => void)[] = [];
  #running: RunningMove | null = null;
  /** The pose `frame` writes the camera into, and the frame it returns: written each frame. */
  readonly #camera: MutablePose = mutablePose();
  readonly #sample: MutableFlightFrame = { camera: this.#camera, energy: 0, t: 0 };

  constructor(options: FlightControllerOptions) {
    this.#picker = options.picker;
    this.#random = options.random;
    this.#forced = options.params.transition;
    this.#freeze = options.params.freeze;
    this.#overview = options.overview;
  }

  /** Whether a move runs. */
  get running(): boolean {
    return this.#running !== null;
  }

  /** The running move, or null. */
  get move(): MoveId | null {
    return this.#running?.move ?? null;
  }

  /**
   * Picks the page moves with `picker` from now on, as a deck update with another `effects`
   * pool asks. `picker` records the previous page move of the picker it replaces, so the next
   * random pick still excludes that move.
   */
  replacePicker(picker: Picker): void {
    const { last } = this.#picker;
    if (last !== null) {
      picker.record(last);
    }
    this.#picker = picker;
  }

  /**
   * The page move for `choice` (the `EffectChoice` of `moveForStep`) and its seed: the move
   * of `?transition=` when set, else a random pick for `random`, else `choice`. A move the
   * picker did not pick is recorded as its previous page move.
   */
  pickPage(choice: EffectChoice): PageMovePick {
    let move: PageMoveId;
    if (this.#forced !== null) {
      move = this.#forced;
      this.#picker.record(move);
    } else if (choice === 'random') {
      move = this.#picker.pick();
    } else {
      move = choice;
      this.#picker.record(move);
    }
    return { move, seed: this.#random() };
  }

  /**
   * Starts `move` from `from` to `to`; a move still running ends first, on its destination.
   * A page move takes the seed of `pick`, what `pickPage` returned for it, and runs the move
   * of `?transition=` when set. A page move started without a pick draws its seed now and is
   * recorded as the previous page move. For `overview-enter`, `to` is the overview camera;
   * for `overview-leave`, `from` is.
   */
  start(move: MoveId, from: Pose, to: Pose, pick?: PageMovePick): void {
    this.finish();
    let run: MoveId = move;
    let seed = FIXED_MOVE_SEED;
    if (isPageMoveId(move)) {
      const page = this.#forced ?? move;
      run = page;
      if (pick === undefined) {
        this.#picker.record(page);
        seed = this.#random();
      } else {
        ({ seed } = pick);
      }
    }
    this.#running = {
      move: run,
      from,
      to,
      seed,
      durationMs: durationOf(run),
      overview: this.#overview(),
      startMs: null,
    };
  }

  /**
   * The running move at time `now` (ms), or null while none runs. The first frame of a move
   * starts its clock. The frame that reaches the end returns the destination at t = 1 and
   * ends the move, so its `onEnd` listeners run before this returns. Every call returns the
   * same object, written again, whose camera is a pose the move started with (an end, the
   * overview camera) or one pose the controller writes again (cameraAtInto): a frame holds
   * until `frame` is called next.
   */
  frame(now: number): FlightFrame | null {
    const running = this.#running;
    if (running === null) {
      return null;
    }
    running.startMs ??= now;
    const t = this.#freeze ?? clamp01((now - running.startMs) / Math.max(running.durationMs, 1));
    const sample = this.#sample;
    sample.camera = cameraAtInto(
      running.move,
      running.from,
      running.to,
      t,
      running.seed,
      running.overview,
      this.#camera,
    );
    sample.energy = moveEnergy(running.move, t);
    sample.t = t;
    if (this.#freeze === null && t >= 1) {
      this.finish();
    }
    return sample;
  }

  /** Ends the running move at once on its destination and runs the `onEnd` listeners. */
  finish(): void {
    if (this.#running === null) {
      return;
    }
    this.#running = null;
    for (const listener of this.#listeners) {
      listener();
    }
  }

  /** Adds `listener`, called once each time a move ends. */
  onEnd(listener: () => void): void {
    this.#listeners.push(listener);
  }
}
