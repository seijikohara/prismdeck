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

let vite: ViteDevServer;
let http: Server;
let origin: string;

beforeAll(async () => {
  vite = await createServer({
    root: await copyFixture('basic'),
    configFile: false,
    logLevel: 'silent',
    server: { middlewareMode: true, ws: false, watch: null },
    plugins: [prismdeck({ runtime: STUB_RUNTIME })],
  });
  http = createHttpServer(vite.middlewares);
  http.listen(0, '127.0.0.1');
  await once(http, 'listening');
  const address = http.address();
  if (address === null || typeof address === 'string') {
    throw new Error('the test server has no TCP address');
  }
  origin = `http://127.0.0.1:${address.port}`;
});

afterAll(async () => {
  http.close();
  await vite.close();
  await removeTempDirectories();
});

async function fetchText(path: string): Promise<{ status: number; type: string; text: string }> {
  const response = await fetch(`${origin}${path}`);
  return {
    status: response.status,
    type: response.headers.get('content-type') ?? '',
    text: await response.text(),
  };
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
