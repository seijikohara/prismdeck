/**
 * Restarts the dev server when its configuration changes. One save can report several changes
 * (an atomic write reports a change and an add), and a branch switch can change several watched
 * files at once; the controller turns such a burst into one restart.
 */

/** The step of a restart that failed. */
export type RestartPhase = 'load' | 'close' | 'start';

/** The steps of a restart, over servers of type `S` and configurations of type `C`. */
export interface RestartSteps<S, C> {
  /** Loads the new configuration. A rejection keeps the running server. */
  readonly load: () => Promise<C>;
  /** Closes the server that the restart replaces. */
  readonly close: (server: S) => Promise<void>;
  /** Starts a server with `config` in place of `previous`. */
  readonly start: (config: C, previous: S) => Promise<S>;
  /** Reports the failure of `phase` in the restart of `server`. */
  readonly report: (error: unknown, phase: RestartPhase, server: S) => void;
}

/**
 * Restarts the current server once per burst of changes. A change that arrives while a restart
 * is scheduled or running joins that restart, and a change that a replaced server reports is
 * ignored, so a burst never starts a second server.
 */
export class RestartController<S, C> {
  readonly #steps: RestartSteps<S, C>;
  #current: S;
  #scheduled = false;
  #queue: Promise<void> = Promise.resolve();

  constructor(initial: S, steps: RestartSteps<S, C>) {
    this.#current = initial;
    this.#steps = steps;
  }

  /** The server that serves the deck now. */
  get current(): S {
    return this.#current;
  }

  /** Restarts `server` because a file of its configuration changed. */
  request(server: S): void {
    if (server !== this.#current || this.#scheduled) {
      return;
    }
    this.#scheduled = true;
    this.#queue = this.#queue.then(() => this.#restart(server));
  }

  /** Resolves when no restart is scheduled or running. */
  idle(): Promise<void> {
    return this.#queue;
  }

  async #restart(server: S): Promise<void> {
    try {
      let config: C;
      try {
        config = await this.#steps.load();
      } catch (error) {
        this.#steps.report(error, 'load', server);
        return;
      }
      try {
        await this.#steps.close(server);
      } catch (error) {
        this.#steps.report(error, 'close', server);
      }
      try {
        this.#current = await this.#steps.start(config, server);
      } catch (error) {
        this.#steps.report(error, 'start', server);
      }
    } finally {
      this.#scheduled = false;
    }
  }
}
