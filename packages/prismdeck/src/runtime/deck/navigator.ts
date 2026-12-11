/**
 * Serializes the changes of what the stage shows: at most one running change and at most
 * one pending request, which a newer request replaces, so repeated key presses end on the
 * last requested view; a request that replaces a waiting jump and leaves the slide the stage
 * shows stays a jump. The overview is part of what the stage shows. Entering it keeps the
 * view; leaving it with `toggleOverview()` or `leaveOverview()` returns to the view it was
 * entered from; a request for a view leaves it straight to that view. `onChange` runs after
 * each completed change of view, so the caller writes the URL hash and the presenter sync
 * from it. A deck update waits for the running change, replaces the pending request, and
 * shows the new deck at the view that follows the latest requested one; the running change
 * then completes without `onChange`, because its view holds indices of the old deck. `adopt`
 * takes a view that the stage reached by itself, such as a card the reader scrolled to.
 */
import { type DeckData, stepCount } from '../../deck-data.ts';
import { report } from '../report.ts';
import type { Renderer, TransitionKind, ViewState } from '../stage/types.ts';
import { followSlide } from './position.ts';

export interface NavigatorOptions {
  readonly renderer: Renderer;
  readonly deck: DeckData;
  readonly initial: ViewState;
  /**
   * Called with the new view after each completed change of view, except a change whose deck
   * a deck update replaced while it ran.
   */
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

/** A deck that replaces the current one, and the view of the new deck to show. */
interface DeckUpdate {
  readonly deck: DeckData;
  readonly view: ViewState;
}

/** The kind of a change of view that no request named; an overview toggle changes no view. */
const DEFAULT_KIND: TransitionKind = 'page';

function sameView(a: ViewState, b: ViewState): boolean {
  return a.slide === b.slide && a.step === b.step && a.variant === b.variant;
}

function sameShown(a: Shown, b: Shown): boolean {
  return sameView(a.view, b.view) && a.overview === b.overview;
}

export class Navigator {
  readonly #renderer: Renderer;
  #deck: DeckData;
  readonly #onChange: (view: ViewState) => void;
  #current: ViewState;
  #overview = false;
  /** Destination of the running change, or null while idle. */
  #running: Goal | null = null;
  #pending: Goal | null = null;
  /** A deck update that runs after the running change and before the pending request. */
  #update: DeckUpdate | null = null;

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

  /**
   * Takes `view` as reached without a renderer call, because the stage shows it already, as
   * the static display does after the page scrolls; `onChange` is not called. Returns whether
   * the view changed. Does nothing while a change runs or waits, or in the overview, so a
   * card of the previous deck that the stage reports before a deck update shows is ignored.
   * Throws a RangeError for a view outside the deck otherwise.
   */
  adopt(view: ViewState): boolean {
    if (
      this.#running !== null ||
      this.#pending !== null ||
      this.#overview ||
      sameView(view, this.#current)
    ) {
      return false;
    }
    this.#assertValid(view);
    this.#current = view;
    return true;
  }

  /**
   * Replaces the deck after a source update. The new deck shows the slide of the latest
   * requested view by its `id`, else the same index clamped to the new deck (see
   * `followSlide`), out of the overview. The update runs after the running change and
   * replaces the pending request; requests made after this call use the new deck. The
   * update completes with `onChange` even when the view keeps its indices, so the caller
   * redraws what depends on the deck.
   */
  replaceDeck(deck: DeckData): void {
    const latest = this.#latest().view;
    const position = followSlide(latest, this.#deck, deck);
    this.#deck = deck;
    this.#pending = null;
    this.#update = { deck, view: { ...position, variant: latest.variant } };
    if (this.#running === null) {
      void this.#drain(null);
    }
  }

  #latest(): Shown {
    return this.#pending ?? this.#queued() ?? { view: this.#current, overview: this.#overview };
  }

  /** What shows once the running change and the queued deck update complete, or null when idle. */
  #queued(): Shown | null {
    return this.#update === null ? this.#running : { view: this.#update.view, overview: false };
  }

  /** The kind of the pending change of view, kept when an overview toggle replaces it. */
  #pendingKind(): TransitionKind {
    return this.#pending?.kind ?? DEFAULT_KIND;
  }

  #aim(goal: Goal): void {
    const queued = this.#queued();
    if (queued !== null) {
      this.#pending = sameShown(goal, queued) ? null : this.#keepJump(goal, queued.view);
      return;
    }
    if (!sameShown(goal, { view: this.#current, overview: this.#overview })) {
      void this.#drain(goal);
    }
  }

  /**
   * `goal` as a jump when it replaces a waiting jump and leaves the slide of `from`, the view
   * the stage shows when the goal starts. A key that chains from the jump's destination, such
   * as → after Home, then still shows the destination slide's effect, also when the slide is
   * a neighbor of the slide of `from`.
   */
  #keepJump(goal: Goal, from: ViewState): Goal {
    const replacesJump = this.#pending?.kind === 'jump';
    return replacesJump && goal.view.slide !== from.slide ? { ...goal, kind: 'jump' } : goal;
  }

  /**
   * Reaches `first`, then the queued deck update and each pending goal in turn, until
   * none is left.
   */
  async #drain(first: Goal | null): Promise<void> {
    let goal = first;
    while (goal !== null || this.#update !== null) {
      if (goal !== null) {
        this.#running = goal;
        // oxlint-disable-next-line no-await-in-loop -- the changes run one after another by design
        await this.#reach(goal);
      }
      const update = this.#update;
      if (update !== null) {
        this.#update = null;
        this.#running = { view: update.view, overview: false, kind: DEFAULT_KIND };
        // oxlint-disable-next-line no-await-in-loop -- the changes run one after another by design
        await this.#replace(update);
      }
      goal = this.#pending;
      this.#pending = null;
    }
    this.#running = null;
  }

  /** Leaves the overview, hands the new deck to the renderer, and completes the change. */
  async #replace(update: DeckUpdate): Promise<void> {
    if (this.#overview) {
      await this.#attempt(() => this.#renderer.setOverview(false));
      this.#overview = false;
    }
    await this.#attempt(() => this.#renderer.updateDeck(update.deck, update.view));
    this.#commit(update.view, update.deck);
  }

  /**
   * Leaves the overview when the goal leaves it or names another view, moves to the goal's
   * view, then enters the overview when the goal asks for it. A failing renderer call is
   * reported and the goal still counts as reached, so the state, the hash and later
   * requests stay consistent.
   */
  async #reach(goal: Goal): Promise<void> {
    /** The deck of the goal's view: a deck update during the change replaces it. */
    const deck = this.#deck;
    const moving = !sameView(this.#current, goal.view);
    if (this.#overview && (moving || !goal.overview)) {
      await this.#attempt(() =>
        moving ? this.#renderer.setOverview(false, goal.view) : this.#renderer.setOverview(false),
      );
      this.#overview = false;
      if (moving) {
        this.#commit(goal.view, deck);
      }
    }
    if (!sameView(this.#current, goal.view)) {
      await this.#attempt(() => this.#renderer.show(goal.view, goal.kind));
      this.#commit(goal.view, deck);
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

  /**
   * Takes `view`, a view of `deck`, as reached, and calls `onChange` with it unless a deck
   * update has replaced `deck` since the change began: the view's indices belong to the old
   * deck, and the queued update reports the view of the new deck.
   */
  #commit(view: ViewState, deck: DeckData): void {
    this.#current = view;
    if (deck !== this.#deck) {
      return;
    }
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
    if (!Number.isInteger(view.step) || view.step < 0 || view.step >= stepCount(slide)) {
      throw new RangeError(`slide ${view.slide + 1} has no step index ${view.step}`);
    }
  }
}
