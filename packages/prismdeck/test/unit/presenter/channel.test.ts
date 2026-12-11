import {
  audienceBasePath,
  canSync,
  channelName,
  DeckChannel,
  parseSyncMessage,
  presenterBasePath,
  type SyncMessage,
} from '../../../src/runtime/presenter/channel.ts';
import { FakeBus, settle } from './fake-channel.ts';

let bus: FakeBus;

beforeEach(() => {
  bus = new FakeBus();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

test('syncs with a channel factory or BroadcastChannel, and not without both', () => {
  expect(canSync(bus.factory)).toBe(true);
  vi.stubGlobal('BroadcastChannel', vi.fn<() => void>());
  expect(canSync(undefined)).toBe(true);
  vi.stubGlobal('BroadcastChannel', undefined);
  expect(canSync(undefined)).toBe(false);
  expect(canSync(bus.factory)).toBe(true);
});

test('names the channel after the deck title and the base path', () => {
  expect(channelName('Deck A', '/talks/')).toBe('prismdeck:Deck A:/talks/');
});

test('the audience page and the presenter page share one base path', () => {
  const base = '/talks/';
  for (const href of [
    'https://example.com/talks/',
    'https://example.com/talks/index.html?stage=fixed#/2',
  ]) {
    expect(audienceBasePath(href)).toBe(base);
  }
  for (const href of [
    'https://example.com/talks/presenter/',
    'https://example.com/talks/presenter/index.html#/3/2',
  ]) {
    expect(presenterBasePath(href)).toBe(base);
  }
});

test('delivers a message to the other windows with the sender id', async () => {
  const name = channelName('Deck A', '/');
  const a = new DeckChannel(name, bus.factory);
  const b = new DeckChannel(name, bus.factory);
  const seen: SyncMessage[] = [];
  b.onMessage((message) => seen.push(message));

  a.post({ type: 'variant', variant: 'monolith' });
  a.post({ type: 'hello' });
  await settle();

  expect(seen).toEqual([
    { type: 'variant', from: a.id, variant: 'monolith' },
    { type: 'hello', from: a.id },
  ]);
  expect(a.id).not.toBe(b.id);
});

test('ignores its own messages', async () => {
  const name = channelName('Deck A', '/');
  const a = new DeckChannel(name, bus.factory);
  const seen: SyncMessage[] = [];
  a.onMessage((message) => seen.push(message));

  a.post({ type: 'position', position: { slide: 1, step: 0 }, jump: false });
  // A second channel object with the same id, such as a copy of the window's state, is
  // still the same window.
  bus.rawPost(name, { type: 'hello', from: a.id });
  await settle();

  expect(seen).toEqual([]);
});

test('ignores messages from another deck channel and malformed messages', async () => {
  const a = new DeckChannel(channelName('Deck A', '/'), bus.factory);
  const b = new DeckChannel(channelName('Deck B', '/'), bus.factory);
  const seen: SyncMessage[] = [];
  a.onMessage((message) => seen.push(message));

  b.post({ type: 'position', position: { slide: 2, step: 0 }, jump: false });
  bus.rawPost(channelName('Deck A', '/'), { type: 'position', from: 'x', position: 'x' });
  bus.rawPost(channelName('Deck A', '/'), 'hello');
  await settle();

  expect(seen).toEqual([]);
});

test('stops delivering after unsubscribe and after close', async () => {
  const name = channelName('Deck A', '/');
  const a = new DeckChannel(name, bus.factory);
  const b = new DeckChannel(name, bus.factory);
  const seen: SyncMessage[] = [];
  const unsubscribe = b.onMessage((message) => seen.push(message));

  unsubscribe();
  a.post({ type: 'hello' });
  await settle();
  expect(seen).toEqual([]);

  b.onMessage((message) => seen.push(message));
  b.close();
  a.post({ type: 'hello' });
  await settle();
  expect(seen).toEqual([]);
  expect(bus.openPorts(name)).toBe(1);
});

test('parses the three message types and rejects anything else', () => {
  expect(parseSyncMessage({ type: 'hello', from: 'a' })).toEqual({ type: 'hello', from: 'a' });
  expect(
    parseSyncMessage({ type: 'position', from: 'a', position: { slide: 3, step: 1 }, extra: 1 }),
  ).toEqual({ type: 'position', from: 'a', position: { slide: 3, step: 1 }, jump: false });
  expect(
    parseSyncMessage({ type: 'position', from: 'a', position: { slide: 3, step: 1 }, jump: true }),
  ).toEqual({ type: 'position', from: 'a', position: { slide: 3, step: 1 }, jump: true });
  expect(parseSyncMessage({ type: 'variant', from: 'a', variant: 'keynote' })).toEqual({
    type: 'variant',
    from: 'a',
    variant: 'keynote',
  });

  for (const data of [
    null,
    'hello',
    { type: 'hello' },
    { type: 'hello', from: '' },
    { type: 'hello', from: 3 },
    { type: 'goodbye', from: 'a' },
    { type: 'position', from: 'a' },
    { type: 'position', from: 'a', position: { slide: -1, step: 0 } },
    { type: 'position', from: 'a', position: { slide: 1.5, step: 0 } },
    { type: 'position', from: 'a', position: { slide: 1, step: '0' } },
    { type: 'position', from: 'a', position: { slide: 1, step: 0 }, jump: 'yes' },
    { type: 'variant', from: 'a', variant: 'neon' },
  ]) {
    expect(parseSyncMessage(data)).toBeNull();
  }
});
