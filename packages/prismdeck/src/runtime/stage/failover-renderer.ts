/**
 * Runs a primary renderer (the canvas mode) and replaces it with a fallback renderer (the
 * static display) for the rest of the page's life when the primary cannot be created or
 * mount, reports that it can no longer draw, or asks for the switch with `FallbackRequested`.
 * The navigator holds this one renderer, so the switch needs no rewiring. The fallback mounts
 * at the latest view requested from this renderer, and a request that the primary was running
 * when it failed resolves once the fallback shows. `onFailOver` listeners hear of the switch
 * then, so the caller can leave what the fallback lacks, such as the overview.
 */
import type { DeckData } from '../../deck-data.ts';
import { report } from '../report.ts';
import type { Renderer, TransitionKind, ViewState } from './types.ts';

export interface FailoverRendererOptions {
  /**
   * Creates the primary renderer. It calls `fail` when it can no longer draw, or with a
   * `FallbackRequested` when the fallback suits the page better.
   */
  readonly primary: (fail: (error: unknown) => void) => Renderer;
  /** Creates the renderer that takes over. */
  readonly fallback: () => Renderer;
}

/**
 * The reason for a planned switch, not a failure: for example, the viewport became smaller
 * than the canvas mode supports. The switch is not reported as an error.
 */
export class FallbackRequested extends Error {
  override readonly name = 'FallbackRequested';
}

const done = (): Promise<void> => Promise.resolve();

/**
 * Stands in for a primary renderer whose factory threw, so that the switch to the fallback
 * takes the same path as for a primary that exists. It draws nothing.
 */
const MISSING_PRIMARY: Renderer = {
  mode: 'canvas',
  mount: done,
  show: done,
  setOverview: done,
  updateDeck: done,
  dispose: () => undefined,
};

export class FailoverRenderer implements Renderer {
  readonly #createFallback: () => Renderer;
  #current: Renderer;
  #failedOver = false;
  #disposed = false;
  /** The latest view requested from this renderer, or null before `mount`. */
  #view: ViewState | null = null;
  /** Resolves once the fallback is in place and, after `mount`, shows. */
  readonly #switched: Promise<void>;
  #finishSwitch: () => void = () => undefined;
  readonly #failOverListeners = new Set<() => void>();

  /**
   * Creates the primary renderer. When its factory throws, or calls `fail` before it
   * returns, the switch to the fallback runs here, before `mount`; a thrown error wins over
   * an earlier `fail`.
   */
  constructor(options: FailoverRendererOptions) {
    this.#createFallback = options.fallback;
    this.#switched = new Promise((resolve) => {
      this.#finishSwitch = resolve;
    });
    let primary: Renderer | null = null;
    // An array, not a `let`: TypeScript does not follow assignments made in the callback.
    const early: unknown[] = [];
    try {
      primary = options.primary((error) => {
        if (primary === null) {
          early.push(error);
        } else {
          void this.#failOver(error);
        }
      });
    } catch (error) {
      early.unshift(error);
    }
    this.#current = primary ?? MISSING_PRIMARY;
    if (early.length > 0) {
      void this.#failOver(early[0]);
    }
  }

  get mode(): Renderer['mode'] {
    return this.#current.mode;
  }

  async mount(view: ViewState): Promise<void> {
    this.#view = view;
    try {
      await this.#run((renderer) => renderer.mount(view));
    } catch (error) {
      if (this.#failedOver) {
        throw error;
      }
      await this.#failOver(error);
    }
  }

  show(view: ViewState, kind: TransitionKind): Promise<void> {
    this.#view = view;
    return this.#run((renderer) => renderer.show(view, kind));
  }

  setOverview(on: boolean, leaveTo?: ViewState): Promise<void> {
    if (leaveTo !== undefined) {
      this.#view = leaveTo;
    }
    return this.#run((renderer) => renderer.setOverview(on, leaveTo));
  }

  updateDeck(deck: DeckData, view: ViewState): Promise<void> {
    this.#view = view;
    return this.#run((renderer) => renderer.updateDeck(deck, view));
  }

  dispose(): void {
    this.#disposed = true;
    this.#current.dispose();
  }

  /**
   * Calls `listener` once the fallback shows after the switch; a switch that happened before
   * this call is not told again. Returns the unsubscribe call.
   */
  onFailOver(listener: () => void): () => void {
    this.#failOverListeners.add(listener);
    return () => {
      this.#failOverListeners.delete(listener);
    };
  }

  /**
   * Runs `call` on the renderer in use. A switch in progress completes first. A call that
   * the primary is running when it fails resolves once the fallback shows, and its error,
   * if any, is dropped: the failure has been handled by the switch.
   */
  async #run(call: (renderer: Renderer) => Promise<void>): Promise<void> {
    if (this.#failedOver) {
      await this.#switched;
    }
    const renderer = this.#current;
    try {
      await (this.#failedOver ? call(renderer) : Promise.race([call(renderer), this.#switched]));
    } catch (error) {
      if (renderer === this.#current) {
        throw error;
      }
    }
  }

  async #failOver(error: unknown): Promise<void> {
    if (this.#failedOver || this.#disposed) {
      return;
    }
    this.#failedOver = true;
    if (!(error instanceof FallbackRequested)) {
      report(error);
    }
    this.#current.dispose();
    this.#current = this.#createFallback();
    try {
      if (this.#view !== null) {
        await this.#current.mount(this.#view);
      }
    } catch (mountError) {
      report(mountError);
    } finally {
      this.#finishSwitch();
      this.#tellFailOver();
    }
  }

  #tellFailOver(): void {
    for (const listener of this.#failOverListeners) {
      try {
        listener();
      } catch (error) {
        report(error);
      }
    }
  }
}
