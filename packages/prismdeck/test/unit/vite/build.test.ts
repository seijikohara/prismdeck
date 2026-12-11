import { access, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { build, createLogger } from 'vite';

import { prismdeck } from '../../../src/vite/index.ts';
import {
  copyFixture,
  ENTRY,
  fixtureSource,
  grepDir,
  largeSvg,
  lastCommentText,
  listFiles,
  PUBLIC_IMAGE_URL,
  STUB_RUNTIME,
} from './fixture.ts';
import { removeTempDirectories } from '../temp-directories.ts';

/** Building the fixture copies the preset's font files, which takes a few seconds. */
const BUILD_TIMEOUT_MS = 120_000;

const OUT_DIR = 'dist';

async function exists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

/** Builds a copy of the basic fixture and returns its output directory. */
async function buildFixture(options: { readonly presenter: boolean }): Promise<string> {
  const root = await copyFixture('basic');
  await build({
    root,
    configFile: false,
    logLevel: 'silent',
    plugins: [prismdeck({ presenter: options.presenter, runtime: STUB_RUNTIME })],
    build: { outDir: OUT_DIR },
  });
  return join(root, OUT_DIR);
}

const builds = new Map<boolean, Promise<string>>();

// Once every test has run, as the tests share the builds of builtFixture.
afterAll(async () => {
  await removeTempDirectories();
});

/** One build per presenter setting, shared by the tests. */
function builtFixture(presenter: boolean): Promise<string> {
  const existing = builds.get(presenter);
  if (existing !== undefined) {
    return existing;
  }
  const started = buildFixture({ presenter });
  builds.set(presenter, started);
  return started;
}

let noteText: string;

beforeAll(async () => {
  noteText = lastCommentText(await fixtureSource('basic'));
});

test(
  'builds index.html without presenter or notes by default',
  async () => {
    const out = await builtFixture(false);
    expect(await exists(join(out, 'index.html'))).toBe(true);
    expect(await exists(join(out, 'presenter/index.html'))).toBe(false);
    expect(await grepDir(out, noteText)).toEqual([]);
  },
  BUILD_TIMEOUT_MS,
);

test(
  'builds the presenter and notes with presenter: true',
  async () => {
    const out = await builtFixture(true);
    expect(await exists(join(out, 'index.html'))).toBe(true);
    expect(await exists(join(out, 'presenter/index.html'))).toBe(true);
    const withNote = await grepDir(out, noteText);
    expect(withNote.length).toBeGreaterThan(0);
    expect(withNote.every((file) => file.endsWith('.js'))).toBe(true);
  },
  BUILD_TIMEOUT_MS,
);

test(
  'emits relative URLs for base ./ and same-origin font files',
  async () => {
    const out = await builtFixture(true);
    const index = await readFile(join(out, 'index.html'), 'utf8');
    const presenter = await readFile(join(out, 'presenter/index.html'), 'utf8');
    expect(index).toMatch(/src="\.\/assets\/[^"]+\.js"/);
    expect(presenter).toMatch(/src="\.\.\/assets\/[^"]+\.js"/);
    // Without public/favicon.ico, both pages declare an empty icon.
    expect(index).toContain('<link rel="icon" href="data:,">');
    expect(presenter).toContain('<link rel="icon" href="data:,">');

    const files = await listFiles(out);
    const stylesheets = files.filter((file) => file.endsWith('.css'));
    expect(stylesheets.length).toBeGreaterThan(0);
    const urls = (
      await Promise.all(stylesheets.map((file) => readFile(join(out, file), 'utf8')))
    ).flatMap((css) => [...css.matchAll(/url\(([^)]*)\)/g)].map((match) => match[1] ?? ''));
    expect(urls.some((url) => url.includes('.woff2'))).toBe(true);
    expect(urls.filter((url) => url.includes('http'))).toEqual([]);
    expect(files.some((file) => /^assets\/.+\.woff2$/.test(file))).toBe(true);
  },
  BUILD_TIMEOUT_MS,
);

test(
  'emits an image referenced relative to slides.md as a same-origin asset',
  async () => {
    const out = await builtFixture(false);
    const files = await listFiles(out);
    const image = files.find((file) => /^assets\/grid-[^/]+\.svg$/.test(file));
    expect(image).toBeDefined();
    const name = image?.slice('assets/'.length) ?? 'unreachable';
    expect((await grepDir(out, name)).some((file) => file.endsWith('.js'))).toBe(true);
  },
  BUILD_TIMEOUT_MS,
);

test(
  'emits a public image named by a root-relative path as a URL relative to the chunk',
  async () => {
    const out = await builtFixture(true);
    const files = await listFiles(out);
    expect(files).toContain(PUBLIC_IMAGE_URL.slice(1));
    const scripts = await Promise.all(
      files.filter((file) => file.endsWith('.js')).map((file) => readFile(join(out, file), 'utf8')),
    );
    // A root-relative URL fails under a sub-path; the chunks in assets/ name the file as ../logo.svg.
    const rootRelative = new RegExp(`(?<![.\\w])${PUBLIC_IMAGE_URL.replace('.', '\\.')}`);
    expect(scripts.filter((code) => rootRelative.test(code))).toEqual([]);
    expect(scripts.some((code) => code.includes(`..${PUBLIC_IMAGE_URL}`))).toBe(true);
  },
  BUILD_TIMEOUT_MS,
);

test(
  'builds images whose file names hold non-ASCII characters or spaces',
  async () => {
    const root = await copyFixture('basic');
    const names = ['画像.svg', 'my image.svg'];
    // Distinct contents, because the build emits one file for images with equal contents.
    await Promise.all(
      names.map((name) => writeFile(join(root, 'images', name), `${largeSvg()}<!-- ${name} -->\n`)),
    );
    const entry = join(root, ENTRY);
    await writeFile(
      entry,
      `${await readFile(entry, 'utf8')}\n---\n\n# Images\n\n![Chart](./images/${names[0]})\n\n![Photo](<./images/${names[1]}>)\n`,
    );
    await build({
      root,
      configFile: false,
      logLevel: 'silent',
      plugins: [prismdeck({ runtime: STUB_RUNTIME })],
      build: { outDir: OUT_DIR },
    });
    const images = (await listFiles(join(root, OUT_DIR))).filter((file) =>
      /^assets\/.+\.svg$/.test(file),
    );
    expect(images).toHaveLength(3);
  },
  BUILD_TIMEOUT_MS,
);

test(
  'links the favicon of public/ from both pages, relative to each page',
  async () => {
    const root = await copyFixture('basic');
    await writeFile(join(root, 'public', 'favicon.ico'), '');
    await build({
      root,
      configFile: false,
      logLevel: 'silent',
      plugins: [prismdeck({ presenter: true, runtime: STUB_RUNTIME })],
      build: { outDir: OUT_DIR },
    });
    const out = join(root, OUT_DIR);
    expect(await readFile(join(out, 'index.html'), 'utf8')).toContain(
      '<link rel="icon" href="./favicon.ico">',
    );
    expect(await readFile(join(out, 'presenter/index.html'), 'utf8')).toContain(
      '<link rel="icon" href="../favicon.ico">',
    );
  },
  BUILD_TIMEOUT_MS,
);

test(
  'prints the compile warnings during the build',
  async () => {
    const root = await copyFixture('basic');
    const entry = join(root, ENTRY);
    await writeFile(entry, `${await readFile(entry, 'utf8')}\n\`\`\`nolang\ncode\n\`\`\`\n`);
    const logger = createLogger('silent');
    const warn = vi.spyOn(logger, 'warn');
    await build({
      root,
      configFile: false,
      customLogger: logger,
      plugins: [prismdeck({ runtime: STUB_RUNTIME })],
      build: { outDir: OUT_DIR },
    });
    const messages = warn.mock.calls.map(([message]) => message);
    expect(messages.some((message) => /code language "nolang" is unknown/.test(message))).toBe(
      true,
    );
  },
  BUILD_TIMEOUT_MS,
);

test(
  'mounts the deck from the audience entry with the theme and the runtime styles',
  async () => {
    const out = await builtFixture(false);
    expect((await grepDir(out, 'data-mounted')).some((file) => file.endsWith('.js'))).toBe(true);
    const css = (await grepDir(out, '--ink:')).filter((file) => file.endsWith('.css'));
    expect(css.length).toBeGreaterThan(0);
    expect(await grepDir(out, '--acc-a')).not.toEqual([]);
  },
  BUILD_TIMEOUT_MS,
);
