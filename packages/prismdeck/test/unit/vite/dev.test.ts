import { once } from 'node:events';
import { createServer as createHttpServer, type Server } from 'node:http';

import { createServer, type ViteDevServer } from 'vite';

import { prismdeck } from '../../../src/vite/index.ts';
import { PUBLIC_PATHS } from '../../../src/vite/virtual.ts';
import {
  copyFixture,
  fixtureSource,
  lastCommentText,
  PUBLIC_IMAGE_URL,
  STUB_RUNTIME,
} from './fixture.ts';
import { removeTempDirectories } from '../temp-directories.ts';

/** A dev server of a copy of the basic fixture, behind an HTTP server on a free port. */
interface DevServer {
  readonly vite: ViteDevServer;
  readonly http: Server;
  readonly origin: string;
}

/** The dev servers started so far; `afterAll` closes them. */
const servers: DevServer[] = [];

/** Starts a dev server with the public base `base`, Vite's default when undefined. */
async function startServer(base?: string): Promise<DevServer> {
  const vite = await createServer({
    root: await copyFixture('basic'),
    ...(base === undefined ? {} : { base }),
    configFile: false,
    logLevel: 'silent',
    server: { middlewareMode: true, ws: false, watch: null },
    plugins: [prismdeck({ runtime: STUB_RUNTIME })],
  });
  const http = createHttpServer(vite.middlewares);
  http.listen(0, '127.0.0.1');
  await once(http, 'listening');
  const address = http.address();
  if (address === null || typeof address === 'string') {
    throw new Error('the test server has no TCP address');
  }
  const server = { vite, http, origin: `http://127.0.0.1:${address.port}` };
  servers.push(server);
  return server;
}

let origin: string;

beforeAll(async () => {
  ({ origin } = await startServer());
});

afterAll(async () => {
  for (const server of servers.splice(0)) {
    server.http.close();
    // oxlint-disable-next-line no-await-in-loop -- each server closes before the next
    await server.vite.close();
  }
  await removeTempDirectories();
});

async function fetchText(
  path: string,
  from: string = origin,
): Promise<{ status: number; type: string; text: string }> {
  const response = await fetch(`${from}${path}`);
  return {
    status: response.status,
    type: response.headers.get('content-type') ?? '',
    text: await response.text(),
  };
}

/** The status and the `Location` header of the answer to `path`, without following it. */
async function fetchRedirect(
  path: string,
  from: string = origin,
): Promise<{ status: number; location: string | null }> {
  const response = await fetch(`${from}${path}`, { redirect: 'manual' });
  await response.body?.cancel();
  return { status: response.status, location: response.headers.get('location') };
}

test('serves the audience page at / with the Vite client', async () => {
  const page = await fetchText('/');
  expect(page.status).toBe(200);
  expect(page.type).toContain('text/html');
  expect(page.text).toContain('<title>Shipping small</title>');
  expect(page.text).toContain(`src="${PUBLIC_PATHS.audience}"`);
  expect(page.text).toContain('/@vite/client');
});

test('serves the presenter page at /presenter/ in development', async () => {
  const page = await fetchText('/presenter/');
  expect(page.status).toBe(200);
  expect(page.text).toContain(`src="${PUBLIC_PATHS.presenter}"`);
});

test('redirects /presenter to /presenter/ and keeps the query', async () => {
  expect(await fetchRedirect('/presenter')).toEqual({ status: 302, location: '/presenter/' });
  expect(await fetchRedirect('/presenter?seed=7&bg=nebula')).toEqual({
    status: 302,
    location: '/presenter/?seed=7&bg=nebula',
  });
});

test('serves the pages and the presenter redirect under the configured base', async () => {
  const based = await startServer('/talk/');
  expect(await fetchRedirect('/talk/presenter?seed=7', based.origin)).toEqual({
    status: 302,
    location: '/talk/presenter/?seed=7',
  });
  const audience = await fetchText('/talk/', based.origin);
  expect(audience.status).toBe(200);
  expect(audience.text).toContain('<title>Shipping small</title>');
  const presenter = await fetchText('/talk/presenter/', based.origin);
  expect(presenter.status).toBe(200);
  expect(presenter.text).toContain(`src="/talk${PUBLIC_PATHS.presenter}"`);
});

test('serves the entry modules and the notes from their public paths', async () => {
  const audience = await fetchText(PUBLIC_PATHS.audience);
  expect(audience.status).toBe(200);
  expect(audience.text).toContain('mountDeck');
  const presenter = await fetchText(PUBLIC_PATHS.presenter);
  expect(presenter.status).toBe(200);
  expect(presenter.text).toContain('mountPresenter');

  const notes = await fetchText('/@id/__x00__virtual:prismdeck/notes');
  expect(notes.text).toContain(lastCommentText(await fixtureSource('basic')));
});

test('imports a public image named by a root-relative path from the deck module', async () => {
  const deck = await fetchText('/@id/__x00__virtual:prismdeck/deck');
  expect(deck.status).toBe(200);
  const imported = new RegExp(`from "(${PUBLIC_IMAGE_URL.replace('.', '\\.')}\\?import)"`).exec(
    deck.text,
  )?.[1];
  expect(imported).toBeDefined();
  const image = await fetchText(imported ?? 'unreachable');
  expect(image.text).toContain(`export default "${PUBLIC_IMAGE_URL}"`);
});
