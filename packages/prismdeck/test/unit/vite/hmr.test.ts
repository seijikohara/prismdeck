import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import {
  createServer,
  type HmrContext,
  type ModuleNode,
  type Plugin,
  type ViteDevServer,
} from 'vite';

import { prismdeck } from '../../../src/vite/index.ts';
import { RESOLVED_IDS, VIRTUAL_IDS } from '../../../src/vite/virtual.ts';
import { copyFixture, ENTRY, STUB_RUNTIME } from './fixture.ts';
import { removeTempDirectories } from '../temp-directories.ts';

const OLD_TITLE = 'Shipping small';
const NEW_TITLE = 'Shipping smaller';

let server: ViteDevServer;
let root: string;

beforeEach(async () => {
  server = await createServer({
    root: await copyFixture('basic'),
    configFile: false,
    logLevel: 'silent',
    server: { middlewareMode: true, ws: false, watch: null },
    plugins: [prismdeck({ runtime: STUB_RUNTIME })],
  });
  // Vite resolves the root to its real path, as the file watcher reports changed files.
  ({ root } = server.config);
});

afterEach(async () => {
  await server.close();
  await removeTempDirectories();
});

function prismdeckPlugin(): Plugin {
  const plugin = server.config.plugins.find((candidate) => candidate.name === 'prismdeck');
  if (plugin === undefined) {
    throw new Error('the prismdeck plugin is not registered');
  }
  return plugin;
}

/**
 * Runs the plugin's `handleHotUpdate` for a change of `file`, as Vite does; `read` gives the
 * changed text, the text of `file` by default.
 */
async function hotUpdate(
  file: string,
  read: () => Promise<string> = () => readFile(file, 'utf8'),
): Promise<ModuleNode[] | void> {
  const hook = prismdeckPlugin().handleHotUpdate;
  const handler = typeof hook === 'function' ? hook : hook?.handler;
  if (handler === undefined) {
    throw new Error('the prismdeck plugin has no handleHotUpdate hook');
  }
  const context: HmrContext = {
    file,
    timestamp: Date.now(),
    modules: [],
    read,
    server,
  };
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the hook ignores `this`.
  return handler.call({} as ThisParameterType<typeof handler>, context);
}

/** Writes `source` to the entry and reports the change to the plugin. */
async function editEntry(source: string): Promise<ModuleNode[] | void> {
  const file = join(root, ENTRY);
  await writeFile(file, source);
  return hotUpdate(file);
}

async function deckCode(): Promise<string> {
  const result = await server.transformRequest(VIRTUAL_IDS.deck);
  return result?.code ?? '';
}

async function entrySource(): Promise<string> {
  return readFile(join(root, ENTRY), 'utf8');
}

test('invalidates deck and notes modules when slides.md changes', async () => {
  expect(await deckCode()).toContain(OLD_TITLE);
  await server.transformRequest(VIRTUAL_IDS.notes);

  const modules = await editEntry((await entrySource()).replace(OLD_TITLE, NEW_TITLE));

  const ids = (modules ?? []).map((module) => module.id);
  expect(ids).toEqual(expect.arrayContaining([RESOLVED_IDS.deck, RESOLVED_IDS.notes]));
  expect(await deckCode()).toContain(NEW_TITLE);
});

test('ignores changes of other files', async () => {
  await server.transformRequest(VIRTUAL_IDS.deck);
  const other = join(root, 'other.md');
  await writeFile(other, '# Other\n');
  expect(await hotUpdate(other)).toBeUndefined();
});

test('prints the compile warnings of a changed deck through the logger', async () => {
  await server.transformRequest(VIRTUAL_IDS.deck);
  const warn = vi.spyOn(server.config.logger, 'warn');

  await editEntry(`${await entrySource()}\n\`\`\`nolang\ncode\n\`\`\`\n`);

  expect(warn).toHaveBeenCalledWith(
    expect.stringMatching(/^slides\.md:\d+: the code language "nolang" is unknown/),
  );
});

test('keeps the last good deck and reports a compile error', async () => {
  expect(await deckCode()).toContain(OLD_TITLE);
  const send = vi.spyOn(server.ws, 'send');

  const modules = await editEntry(
    (await entrySource()).replace('layout: end', 'layot: end').replace(OLD_TITLE, NEW_TITLE),
  );

  expect(modules).toEqual([]);
  expect(send).toHaveBeenCalledWith(
    expect.objectContaining({
      type: 'error',
      err: expect.objectContaining({ message: expect.stringContaining('layot') }),
    }),
  );
  expect(await deckCode()).toContain(OLD_TITLE);
  expect(await deckCode()).not.toContain(NEW_TITLE);
});

test('keeps a deck that compiles after a later change failed to compile', async () => {
  expect(await deckCode()).toContain(OLD_TITLE);
  const file = join(root, ENTRY);
  const source = await entrySource();
  // The earlier change reads its text only after the later change has failed.
  const earlierRead = Promise.withResolvers<string>();
  const earlier = hotUpdate(file, () => earlierRead.promise);
  const later = await hotUpdate(file, async () =>
    source.replace('layout: end', 'layot: end').replace(OLD_TITLE, 'Shipping broken'),
  );
  expect(later).toEqual([]);

  earlierRead.resolve(source.replace(OLD_TITLE, NEW_TITLE));
  const modules = await earlier;

  expect((modules ?? []).map((module) => module.id)).toContain(RESOLVED_IDS.deck);
  expect(await deckCode()).toContain(NEW_TITLE);
});
