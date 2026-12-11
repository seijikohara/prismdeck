/**
 * The window sync of the presenter and the audience windows (spec §8): one `BroadcastChannel`
 * per deck, named after the deck title and the base path, so two decks served from one origin
 * never mix. Each window has a random id, stamps it on what it posts, and ignores its own
 * messages and every message that is not a well-formed sync message.
 */
import { VARIANTS, type Variant } from '../../deck-data.ts';
import type { Position } from '../deck/position.ts';
import { report } from '../report.ts';

export type SyncMessage =
  | {
      readonly type: 'position';
      readonly from: string;
      readonly position: Position;
      /**
       * Whether the sender reached `position` by a jump (Home, End, a hash change, or a pick
       * from the presenter's slide list or step strip), which the other windows follow with
       * the destination slide's effect. A message without the member, as a window of an
       * earlier version posts, is no jump.
       */
      readonly jump: boolean;
    }
  | { readonly type: 'variant'; readonly from: string; readonly variant: Variant }
  | { readonly type: 'hello'; readonly from: string };

/** `Omit` applied to each member of the union `T`. */
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

/** A sync message before the channel stamps the sender id on it. */
export type OutgoingMessage = DistributiveOmit<SyncMessage, 'from'>;

/** The members of `BroadcastChannel` that `DeckChannel` uses. */
export interface ChannelPort {
  postMessage(message: unknown): void;
  addEventListener(type: 'message', listener: (event: MessageEvent) => void): void;
  removeEventListener(type: 'message', listener: (event: MessageEvent) => void): void;
  close(): void;
}

/** Opens the port of the channel `name`. */
export type ChannelFactory = (name: string) => ChannelPort;

const CHANNEL_PREFIX = 'prismdeck';
const CHANNEL_SEPARATOR = ':';

/** Random bytes in a window id; 16 bytes make a collision between two windows negligible. */
const ID_BYTES = 16;
const HEX_RADIX = 16;
const HEX_DIGITS_PER_BYTE = 2;

/** The audience page's directory relative to the audience page and to the presenter page. */
const AUDIENCE_DIRECTORY_FROM_AUDIENCE = './';
const AUDIENCE_DIRECTORY_FROM_PRESENTER = '../';

/** The name of the deck's channel: `prismdeck:<title>:<base path>`. */
export function channelName(title: string, basePath: string): string {
  return [CHANNEL_PREFIX, title, basePath].join(CHANNEL_SEPARATOR);
}

/** The path of the directory that `relative` names from the page at `href`. */
function directoryPath(relative: string, href: string): string {
  return URL.parse(relative, href)?.pathname ?? href;
}

/** The base path of the deck seen from the audience page at `href`: the page's directory. */
export function audienceBasePath(href: string): string {
  return directoryPath(AUDIENCE_DIRECTORY_FROM_AUDIENCE, href);
}

/**
 * The base path of the deck seen from the presenter page at `href`, which lives in a
 * directory of its own under the audience page's directory.
 */
export function presenterBasePath(href: string): string {
  return directoryPath(AUDIENCE_DIRECTORY_FROM_PRESENTER, href);
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null;
}

function isIndex(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

function parsePosition(value: unknown): Position | null {
  if (!isRecord(value) || !isIndex(value.slide) || !isIndex(value.step)) {
    return null;
  }
  return { slide: value.slide, step: value.step };
}

function parseVariant(value: unknown): Variant | null {
  return VARIANTS.find((variant) => variant === value) ?? null;
}

/** The jump flag of a position message: false when missing, null when it is not a boolean. */
function parseJump(value: unknown): boolean | null {
  if (value === undefined) {
    return false;
  }
  return typeof value === 'boolean' ? value : null;
}

/**
 * `data` as a sync message with only the members of its type, or null when it is not one:
 * an unknown type, a missing or empty sender id, a position that is not two non-negative
 * integers, a jump flag that is not a boolean, or an unknown variant.
 */
export function parseSyncMessage(data: unknown): SyncMessage | null {
  if (!isRecord(data) || typeof data.from !== 'string' || data.from === '') {
    return null;
  }
  const { from } = data;
  switch (data.type) {
    case 'hello':
      return { type: 'hello', from };
    case 'position': {
      const position = parsePosition(data.position);
      const jump = parseJump(data.jump);
      return position === null || jump === null ? null : { type: 'position', from, position, jump };
    }
    case 'variant': {
      const variant = parseVariant(data.variant);
      return variant === null ? null : { type: 'variant', from, variant };
    }
    default:
      return null;
  }
}

/** A random hexadecimal id; `getRandomValues` works outside secure contexts too. */
function randomId(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(ID_BYTES)), (byte) =>
    byte.toString(HEX_RADIX).padStart(HEX_DIGITS_PER_BYTE, '0'),
  ).join('');
}

function openBroadcastChannel(name: string): ChannelPort {
  return new BroadcastChannel(name);
}

/** Whether a page can join a deck channel through `factory` or `BroadcastChannel`. */
export function canSync(factory: ChannelFactory | undefined): boolean {
  // The DOM types declare `BroadcastChannel` as always present; older browsers lack it.
  const channel: typeof BroadcastChannel | undefined = globalThis.BroadcastChannel;
  return factory !== undefined || channel !== undefined;
}

/** One window's end of the deck's channel. */
export class DeckChannel {
  /** The id this window stamps on its messages. */
  readonly id: string;
  readonly #port: ChannelPort;
  readonly #listeners = new Set<(message: SyncMessage) => void>();

  constructor(name: string, factory: ChannelFactory = openBroadcastChannel) {
    this.id = randomId();
    this.#port = factory(name);
    this.#port.addEventListener('message', this.#receive);
  }

  /** Posts `message` to the other windows of the deck, stamped with this window's id. */
  post(message: OutgoingMessage): void {
    // oxlint-disable-next-line unicorn/require-post-message-target-origin -- a channel port takes no target origin
    this.#port.postMessage({ ...message, from: this.id });
  }

  /** Calls `listener` with each message from another window; returns the unsubscribe call. */
  onMessage(listener: (message: SyncMessage) => void): () => void {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }

  /** Leaves the channel; nothing is delivered or posted afterwards. */
  close(): void {
    this.#port.removeEventListener('message', this.#receive);
    this.#port.close();
    this.#listeners.clear();
  }

  readonly #receive = (event: MessageEvent): void => {
    const message = parseSyncMessage(event.data);
    if (message === null || message.from === this.id) {
      return;
    }
    for (const listener of this.#listeners) {
      try {
        listener(message);
      } catch (error) {
        report(error);
      }
    }
  };
}
