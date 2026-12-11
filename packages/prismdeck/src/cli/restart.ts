/**
 * Restarts the dev server when its configuration changes. One save can report several changes
 * (an atomic write reports a change and an add), and a branch switch can change several watched
 * files at once. The changes reported in one task share one restart; the controller restarts
 * once more when a change arrives while a restart runs, and when a file of the configuration
 * changed before the new server watched it.
 */

/** The step of a restart that failed. */
export type RestartPhase = 'load' | 'close' | 'start' | 'check';

/** The steps of a restart, over servers of type `S` and configurations of type `C`. */
export interface RestartSteps<S, C> {
  /** Loads the new configuration. A rejection keeps the running server. */
  readonly load: () => Promise<C>;
  /** Closes the server that the restart replaces. */
  readonly close: (server: S) => Promise<void>;
  /** Starts a server with `config` in place of `previous`. */
  readonly start: (config: C, previous: S) => Promise<S>;
  /**
   * Resolves `true` when a file of `config` changed after `load` read it. The controller calls
   * it once the server with `config` has started, and restarts once more on `true`: no watcher
   * reports a change that lands while the old server closes or the new one starts. A rejection
   * is reported as the `check` phase and counts as no change.
   */
  readonly changedSince?: (config: C) => Promise<boolean>;
  /** Reports the failure of `phase` in the restart of `server`. */
  readonly report: (error: unknown, phase: RestartPhase, server: S) => void;
}

/** Where the controller stands: no restart, a restart that has not loaded yet, or one running. */
type RestartState = 'idle' | 'scheduled' | 'running';

/**
 * Restarts the current server for the changes that its watcher reports. A change that arrives
 * while a restart is scheduled joins that restart. The restart starts in a microtask after the
 * first request, so the changes reported in one task share one restart, and a change reported
 * in a later task arrives while the restart runs. Such a change may land after the restart read
 * the configuration, so the controller restarts once more when the running restart ends,
 * however many such changes arrive. The same holds when `changedSince` finds a changed file
 * after the start. A change that a replaced server reports is ignored, so no change starts a
 * second server.
 */
export class RestartController<S, C> {
  readonly #steps: RestartSteps<S, C>;
  #current: S;
  #state: RestartState = 'idle';
  /** Whether a change arrived while a restart ran, so another restart follows it. */
  #dirty = false;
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
    if (server !== this.#current) {
      return;
    }
    if (this.#state === 'running') {
      this.#dirty = true;
      return;
    }
    if (this.#state === 'scheduled') {
      return;
    }
    this.#state = 'scheduled';
    this.#queue = this.#queue.then(() => this.#run());
  }

  /** Resolves when no restart is scheduled or running. */
  idle(): Promise<void> {
    return this.#queue;
  }

  /** Restarts the current server, and again while a change arrived during the last restart. */
  async #run(): Promise<void> {
    try {
      do {
        this.#state = 'running';
        this.#dirty = false;
        // oxlint-disable-next-line no-await-in-loop -- each restart starts after the previous one
        await this.#restart(this.#current);
      } while (this.#dirty);
    } finally {
      this.#state = 'idle';
    }
  }

  async #restart(server: S): Promise<void> {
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
    let started: S;
    try {
      started = await this.#steps.start(config, server);
    } catch (error) {
      this.#steps.report(error, 'start', server);
      return;
    }
    this.#current = started;
    const { changedSince } = this.#steps;
    if (changedSince === undefined) {
      return;
    }
    try {
      if (await changedSince(config)) {
        this.#dirty = true;
      }
    } catch (error) {
      this.#steps.report(error, 'check', started);
    }
  }
}
