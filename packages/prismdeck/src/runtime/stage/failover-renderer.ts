/**
 * Runs a primary renderer (the canvas mode) and replaces it with a fallback renderer (the
 * static display) for the rest of the page's life when the primary cannot mount, reports
 * that it can no longer draw, or asks for the switch with `FallbackRequested`. The
 * navigator holds this one renderer, so the switch needs no rewiring. The fallback mounts
 * at the latest view requested from this renderer, and a request that the primary was
 * running when it failed resolves once the fallback shows.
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

  constructor(options: FailoverRendererOptions) {
    this.#createFallback = options.fallback;
    this.#switched = new Promise((resolve) => {
      this.#finishSwitch = resolve;
    });
    this.#current = options.primary((error) => {
      void this.#failOver(error);
    });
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
    }
  }
}
