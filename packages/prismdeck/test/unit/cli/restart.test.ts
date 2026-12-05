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

test('starts one new server for a burst of changes', async () => {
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
