import type { ChannelPort } from '../../../src/runtime/presenter/channel.ts';

type MessageListener = (event: MessageEvent) => void;

/**
 * An in-memory stand-in for `BroadcastChannel`: a message reaches every other open port of
 * the same name, as a structured clone, in a later microtask.
 */
export class FakeBus {
  readonly #ports = new Map<string, Set<FakePort>>();

  /** Opens a port on the channel `name`; the factory argument of `DeckChannel`. */
  readonly factory = (name: string): ChannelPort => {
    const port = new FakePort(this, name);
    const ports = this.#ports.get(name) ?? new Set<FakePort>();
    ports.add(port);
    this.#ports.set(name, ports);
    return port;
  };

  /** Posts `data` to every open port of `name`, as a page outside the deck could. */
  rawPost(name: string, data: unknown): void {
    this.deliver(null, name, data);
  }

  /** The number of open ports of `name`. */
  openPorts(name: string): number {
    return this.#ports.get(name)?.size ?? 0;
  }

  deliver(sender: FakePort | null, name: string, data: unknown): void {
    const clone: unknown = structuredClone(data);
    for (const port of this.#ports.get(name) ?? []) {
      if (port !== sender) {
        queueMicrotask(() => port.receive(clone));
      }
    }
  }

  close(port: FakePort, name: string): void {
    this.#ports.get(name)?.delete(port);
  }
}

class FakePort implements ChannelPort {
  readonly #bus: FakeBus;
  readonly #name: string;
  readonly #listeners = new Set<MessageListener>();
  #closed = false;

  constructor(bus: FakeBus, name: string) {
    this.#bus = bus;
    this.#name = name;
  }

  postMessage(message: unknown): void {
    if (!this.#closed) {
      this.#bus.deliver(this, this.#name, message);
    }
  }

  addEventListener(_type: 'message', listener: MessageListener): void {
    this.#listeners.add(listener);
  }

  removeEventListener(_type: 'message', listener: MessageListener): void {
    this.#listeners.delete(listener);
  }

  close(): void {
    this.#closed = true;
    this.#bus.close(this, this.#name);
  }

  receive(data: unknown): void {
    if (this.#closed) {
      return;
    }
    const event = new MessageEvent('message', { data });
    for (const listener of this.#listeners) {
      listener(event);
    }
  }
}

/** Lets the queued message deliveries and the moves they start run. */
export async function settle(): Promise<void> {
  for (let turn = 0; turn < 5; turn += 1) {
    // oxlint-disable-next-line no-await-in-loop -- each turn lets one round of tasks run
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
}
