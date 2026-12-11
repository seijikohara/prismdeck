import {
  RestartController,
  type RestartPhase,
  type RestartSteps,
} from '../../../src/cli/restart.ts';

/** A stand-in for a dev server. */
interface FakeServer {
  readonly id: number;
}

interface Report {
  readonly phase: RestartPhase;
  readonly message: string;
}

/** The steps of a controller over fake servers, with a record of the calls. */
function fakeSteps(overrides: Partial<RestartSteps<FakeServer, string>> = {}): {
  readonly steps: RestartSteps<FakeServer, string>;
  readonly started: FakeServer[];
  readonly closed: FakeServer[];
  readonly reports: Report[];
} {
  const started: FakeServer[] = [];
  const closed: FakeServer[] = [];
  const reports: Report[] = [];
  const steps: RestartSteps<FakeServer, string> = {
    load: async () => 'config',
    close: async (server) => {
      closed.push(server);
    },
    start: async () => {
      const server = { id: started.length + 1 };
      started.push(server);
      return server;
    },
    report: (error, phase) => {
      reports.push({ phase, message: error instanceof Error ? error.message : String(error) });
    },
    ...overrides,
  };
  return { steps, started, closed, reports };
}

const INITIAL: FakeServer = { id: 0 };

test('starts one new server for changes reported in one task', async () => {
  const { steps, started, closed } = fakeSteps();
  const controller = new RestartController(INITIAL, steps);
  controller.request(INITIAL);
  controller.request(INITIAL);
  controller.request(INITIAL);
  await controller.idle();
  expect(started).toEqual([{ id: 1 }]);
  expect(closed).toEqual([INITIAL]);
  expect(controller.current).toEqual({ id: 1 });
});

test('ignores a change that a replaced server reports', async () => {
  const { steps, started } = fakeSteps();
  const controller = new RestartController(INITIAL, steps);
  controller.request(INITIAL);
  await controller.idle();
  controller.request(INITIAL);
  await controller.idle();
  expect(started).toHaveLength(1);
});

test('starts one more server for a change after the restart completes', async () => {
  const { steps, started, closed } = fakeSteps();
  const controller = new RestartController(INITIAL, steps);
  controller.request(INITIAL);
  await controller.idle();
  const second = controller.current;
  controller.request(second);
  controller.request(second);
  await controller.idle();
  expect(started).toEqual([{ id: 1 }, { id: 2 }]);
  expect(closed).toEqual([INITIAL, { id: 1 }]);
  expect(controller.current).toEqual({ id: 2 });
});

/**
 * Steps whose `load` waits for the test: each call takes the next configuration of
 * `configs`, once `release` lets the call return it.
 */
function heldLoads(configs: readonly string[]) {
  const loading: (() => void)[] = [];
  let loads = 0;
  const harness = fakeSteps({
    load: async () => {
      const config = configs[loads] ?? 'unexpected';
      loads += 1;
      const { promise, resolve } = Promise.withResolvers<void>();
      loading.push(resolve);
      await promise;
      return config;
    },
  });
  const configsStarted: string[] = [];
  const steps: RestartSteps<FakeServer, string> = {
    ...harness.steps,
    start: async (config, previous) => {
      configsStarted.push(config);
      return harness.steps.start(config, previous);
    },
  };
  return {
    ...harness,
    steps,
    configsStarted,
    /** Waits for a load to start, then lets it return. */
    release: async (): Promise<void> => {
      await vi.waitFor(() => {
        expect(loading, 'the loads in progress').not.toHaveLength(0);
      });
      loading.shift()?.();
    },
    get loads(): number {
      return loads;
    },
  };
}

test('restarts once more for changes that arrive while a restart runs', async () => {
  const held = heldLoads(['saved first', 'saved later']);
  const controller = new RestartController(INITIAL, held.steps);
  controller.request(INITIAL);
  await vi.waitFor(() => {
    expect(held.loads).toBe(1);
  });
  // A save after the restart may have read the file: the restart cannot tell.
  controller.request(INITIAL);
  controller.request(INITIAL);
  await held.release();
  await held.release();
  await controller.idle();

  expect(held.configsStarted).toEqual(['saved first', 'saved later']);
  expect(held.closed).toEqual([INITIAL, { id: 1 }]);
  expect(controller.current).toEqual({ id: 2 });
});

test('restarts once more for a change that arrives while the server it replaces closes', async () => {
  const closing = Promise.withResolvers<void>();
  const held = heldLoads(['saved first', 'saved later']);
  const controller = new RestartController(INITIAL, {
    ...held.steps,
    close: async (server) => {
      await held.steps.close(server);
      if (server === INITIAL) {
        await closing.promise;
      }
    },
  });
  controller.request(INITIAL);
  await held.release();
  await vi.waitFor(() => {
    expect(held.closed).toEqual([INITIAL]);
  });
  controller.request(INITIAL);
  closing.resolve();
  await held.release();
  await controller.idle();

  expect(held.configsStarted).toEqual(['saved first', 'saved later']);
  expect(controller.current).toEqual({ id: 2 });
});

test('restarts once more when a file of the configuration changed before the new server watched it', async () => {
  const configs = ['saved first', 'saved later'];
  const checked: string[] = [];
  const held = heldLoads(configs);
  const controller = new RestartController(INITIAL, {
    ...held.steps,
    // No watcher reported the save that landed while the restart closed and started servers.
    changedSince: async (config) => {
      checked.push(config);
      return config === 'saved first';
    },
  });
  controller.request(INITIAL);
  await held.release();
  await held.release();
  await controller.idle();

  expect(held.configsStarted).toEqual(configs);
  expect(checked).toEqual(configs);
  expect(held.closed).toEqual([INITIAL, { id: 1 }]);
  expect(controller.current).toEqual({ id: 2 });
});

test('checks the files only after a server started', async () => {
  const checked: string[] = [];
  const { steps, reports } = fakeSteps({
    start: async () => {
      throw new Error('port in use');
    },
    changedSince: async (config) => {
      checked.push(config);
      return true;
    },
  });
  const controller = new RestartController(INITIAL, steps);
  controller.request(INITIAL);
  await controller.idle();
  expect(checked).toEqual([]);
  expect(reports).toEqual([{ phase: 'start', message: 'port in use' }]);
});

test('reports a failed check and keeps the server it started', async () => {
  const { steps, started, reports } = fakeSteps({
    changedSince: async () => {
      throw new Error('stat failed');
    },
  });
  const controller = new RestartController(INITIAL, steps);
  controller.request(INITIAL);
  await controller.idle();
  expect(reports).toEqual([{ phase: 'check', message: 'stat failed' }]);
  expect(started).toEqual([{ id: 1 }]);
  expect(controller.current).toEqual({ id: 1 });

  controller.request(controller.current);
  await controller.idle();
  expect(started).toEqual([{ id: 1 }, { id: 2 }]);
});

test('keeps the server and accepts the next change when the configuration fails to load', async () => {
  let failures = 1;
  const { steps, started, closed, reports } = fakeSteps({
    load: async () => {
      if (failures > 0) {
        failures -= 1;
        throw new Error('invalid seed');
      }
      return 'config';
    },
  });
  const controller = new RestartController(INITIAL, steps);
  controller.request(INITIAL);
  await controller.idle();
  expect(reports).toEqual([{ phase: 'load', message: 'invalid seed' }]);
  expect(closed).toEqual([]);
  expect(controller.current).toBe(INITIAL);

  controller.request(INITIAL);
  await controller.idle();
  expect(started).toEqual([{ id: 1 }]);
});

test('reports a failed close and still runs the next restart', async () => {
  const { steps, started, reports } = fakeSteps({
    close: async () => {
      throw new Error('close failed');
    },
  });
  const controller = new RestartController(INITIAL, steps);
  controller.request(INITIAL);
  await controller.idle();
  expect(reports).toEqual([{ phase: 'close', message: 'close failed' }]);
  expect(started).toEqual([{ id: 1 }]);

  controller.request(controller.current);
  await controller.idle();
  expect(started).toEqual([{ id: 1 }, { id: 2 }]);
  expect(reports).toHaveLength(2);
});

test('reports a server that fails to start', async () => {
  const { steps, reports } = fakeSteps({
    start: async () => {
      throw new Error('port in use');
    },
  });
  const controller = new RestartController(INITIAL, steps);
  controller.request(INITIAL);
  await expect(controller.idle()).resolves.toBeUndefined();
  expect(reports).toEqual([{ phase: 'start', message: 'port in use' }]);
});

test('passes the replaced server to start', async () => {
  const previous: FakeServer[] = [];
  const { steps } = fakeSteps();
  const controller = new RestartController(INITIAL, {
    ...steps,
    start: async (config, server) => {
      previous.push(server);
      return steps.start(config, server);
    },
  });
  controller.request(INITIAL);
  await controller.idle();
  expect(previous).toEqual([INITIAL]);
});
