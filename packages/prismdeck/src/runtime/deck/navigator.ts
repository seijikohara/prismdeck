/**
 * Serializes the changes of what the stage shows: at most one running change and at most
 * one pending request, which a newer request replaces, so repeated key presses end on the
 * last requested view. The overview is part of what the stage shows. Entering it keeps the
 * view; leaving it with `toggleOverview()` or `leaveOverview()` returns to the view it was
 * entered from; a request for a view leaves it straight to that view. `onChange` runs after
 * each completed change of view, so the caller writes the URL hash and the presenter sync
 * from it.
 */
import type { DeckData } from '../../deck-data.ts';
import type { Renderer, TransitionKind, ViewState } from '../stage/types.ts';

export interface NavigatorOptions {
  readonly renderer: Renderer;
  readonly deck: DeckData;
  readonly initial: ViewState;
  /** Called with the new view after each completed change of view. */
  readonly onChange: (view: ViewState) => void;
}

/** What the stage shows: a view, and whether the overview shows over it. */
interface Shown {
  readonly view: ViewState;
  readonly overview: boolean;
}

/** A state to reach, with the kind of move a change of view takes on the way. */
interface Goal extends Shown {
  readonly kind: TransitionKind;
}

/** The kind of a change of view that no request named; an overview toggle changes no view. */
const DEFAULT_KIND: TransitionKind = 'page';

function sameView(a: ViewState, b: ViewState): boolean {
  return a.slide === b.slide && a.step === b.step && a.variant === b.variant;
}

function sameShown(a: Shown, b: Shown): boolean {
  return sameView(a.view, b.view) && a.overview === b.overview;
}

/** Hands `error` to the page's error reporting without stopping the caller. */
function report(error: unknown): void {
  // The DOM types declare `reportError` as always present; Node.js lacks it.
  const reportError: ((error: unknown) => void) | undefined = globalThis.reportError;
  if (reportError === undefined) {
    queueMicrotask(() => {
      throw error;
    });
    return;
  }
  reportError(error);
}

export class Navigator {
  readonly #renderer: Renderer;
  readonly #deck: DeckData;
  readonly #onChange: (view: ViewState) => void;
  #current: ViewState;
  #overview = false;
  /** Destination of the running change, or null while idle. */
  #running: Goal | null = null;
  #pending: Goal | null = null;

  constructor(options: NavigatorOptions) {
    this.#renderer = options.renderer;
    this.#deck = options.deck;
    this.#onChange = options.onChange;
    this.#assertValid(options.initial);
    this.#current = options.initial;
  }

  /** The view last reached; it changes only when a change of view completes. */
  get current(): ViewState {
    return this.#current;
  }

  /**
   * The latest requested view: the pending request's, else the running change's, else
   * `current`. Key presses compute the next view from `target`, so a press during a move
   * chains from the move's destination. In the overview, the view it was entered from.
   */
  get target(): ViewState {
    return this.#latest().view;
  }

  /** Whether the overview shows once the running and pending changes complete. */
  get overview(): boolean {
    return this.#latest().overview;
  }

  /**
   * Moves to `view` with a move of `kind`, or, in the overview, leaves it straight to
   * `view`. Throws a RangeError for a view outside the deck.
   */
  request(view: ViewState, kind: TransitionKind): void {
    this.#assertValid(view);
    this.#aim({ view, overview: false, kind });
  }

  /** Enters the overview over the target view, or leaves it back to that view. */
  toggleOverview(): void {
    const latest = this.#latest();
    this.#aim({ view: latest.view, overview: !latest.overview, kind: this.#pendingKind() });
  }

  /** Leaves the overview back to the view it was entered from; does nothing outside it. */
  leaveOverview(): void {
    const latest = this.#latest();
    if (latest.overview) {
      this.#aim({ view: latest.view, overview: false, kind: this.#pendingKind() });
    }
  }

  #latest(): Shown {
    return this.#pending ?? this.#running ?? { view: this.#current, overview: this.#overview };
  }

  /** The kind of the pending change of view, kept when an overview toggle replaces it. */
  #pendingKind(): TransitionKind {
    return this.#pending?.kind ?? DEFAULT_KIND;
  }

  #aim(goal: Goal): void {
    if (this.#running !== null) {
      this.#pending = sameShown(goal, this.#running) ? null : goal;
      return;
    }
    if (!sameShown(goal, { view: this.#current, overview: this.#overview })) {
      void this.#drain(goal);
    }
  }

  /** Reaches `first`, then each pending goal in turn, until none is left. */
  async #drain(first: Goal): Promise<void> {
    let goal: Goal | null = first;
    while (goal !== null) {
      this.#running = goal;
      // oxlint-disable-next-line no-await-in-loop -- the changes run one after another by design
      await this.#reach(goal);
      goal = this.#pending;
      this.#pending = null;
    }
    this.#running = null;
  }

  /**
   * Leaves the overview when the goal leaves it or names another view, moves to the goal's
   * view, then enters the overview when the goal asks for it. A failing renderer call is
   * reported and the goal still counts as reached, so the state, the hash and later
   * requests stay consistent.
   */
  async #reach(goal: Goal): Promise<void> {
    const moving = !sameView(this.#current, goal.view);
    if (this.#overview && (moving || !goal.overview)) {
      await this.#attempt(() =>
        moving ? this.#renderer.setOverview(false, goal.view) : this.#renderer.setOverview(false),
      );
      this.#overview = false;
      if (moving) {
        this.#commit(goal.view);
      }
    }
    if (!sameView(this.#current, goal.view)) {
      await this.#attempt(() => this.#renderer.show(goal.view, goal.kind));
      this.#commit(goal.view);
    }
    if (goal.overview && !this.#overview) {
      await this.#attempt(() => this.#renderer.setOverview(true));
      this.#overview = true;
    }
  }

  async #attempt(run: () => Promise<void>): Promise<void> {
    try {
      await run();
    } catch (error) {
      report(error);
    }
  }

  #commit(view: ViewState): void {
    this.#current = view;
    try {
      this.#onChange(view);
    } catch (error) {
      report(error);
    }
  }

  #assertValid(view: ViewState): void {
    const slide = this.#deck.slides[view.slide];
    if (slide === undefined || !Number.isInteger(view.slide)) {
      throw new RangeError(`slide index ${view.slide} is outside the deck`);
    }
    if (!Number.isInteger(view.step) || view.step < 0 || view.step >= slide.steps.length) {
      throw new RangeError(`slide ${view.slide + 1} has no step index ${view.step}`);
    }
  }
}
