import { spawn } from 'node:child_process';
import { once } from 'node:events';
import {
  access,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { createServer as createHttpServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { createServer, normalizePath, type InlineConfig, type Plugin } from 'vite';

import {
  createCli,
  PREVIEW_OUT_DIR,
  viteConfigFor,
  type CliCommand,
  type CliOptions,
} from '../../../src/cli/commands.ts';
import type { LoadedConfig } from '../../../src/cli/load-config.ts';
import { PRESETS } from '../../../src/config/index.ts';
import { styleImports } from '../../../src/vite/modules.ts';
import { listFiles } from '../vite/fixture.ts';

const PACKAGE_ROOT = join(import.meta.dirname, '../../..');
const BUILT_CLI = join(PACKAGE_ROOT, 'dist/cli/index.js');

/** Starting the built CLI loads Vite and rolldown, which takes up to a few seconds. */
const CLI_TIMEOUT_MS = 30_000;

/** A build copies the preset's font files, which takes a few seconds per build. */
const BUILD_TIMEOUT_MS = 120_000;

/** The entry chunk of the audience page in a build output; its hash changes with the slides. */
const ENTRY_CHUNK = /^assets[\\/]index-[\w-]+\.js$/;

const EMPTY_CONFIG: LoadedConfig = { config: {}, file: null, dependencies: [] };

interface Parsed {
  readonly command: CliCommand;
  readonly options: CliOptions;
}

/** The command and options that the CLI passes to its runner for `args`. */
function parse(args: readonly string[]): Parsed | null {
  let parsed: Parsed | null = null;
  const cli = createCli(async (command, options) => {
    parsed = { command, options };
  });
  cli.parse(['node', 'prismdeck', ...args]);
  return parsed;
}

/** The prismdeck plugin of `config`. */
function prismdeckPlugin(config: InlineConfig): Plugin {
  const plugin = (config.plugins ?? [])
    .flat()
    .find(
      (option): option is Plugin =>
        typeof option === 'object' &&
        option !== null &&
        'name' in option &&
        option.name === 'prismdeck',
    );
  if (plugin === undefined) {
    throw new Error('the configuration has no prismdeck plugin');
  }
  return plugin;
}

/** The names of the build inputs that the prismdeck plugin of `config` sets. */
async function buildInputNames(config: InlineConfig): Promise<string[]> {
  const hook = prismdeckPlugin(config).config;
  if (typeof hook !== 'function') {
    throw new Error('the prismdeck plugin has no config function');
  }
  const result: unknown = await Reflect.apply(hook, undefined, [
    { root: config.root },
    { command: 'build', mode: 'production' },
  ]);
  const input: unknown = Reflect.get(
    Reflect.get(Reflect.get(Object(result), 'build') ?? {}, 'rolldownOptions') ?? {},
    'input',
  );
  return Object.keys(Object(input)).toSorted();
}

async function tempDirectory(files: Readonly<Record<string, string>> = {}): Promise<string> {
  const directory = await realpath(await mkdtemp(join(tmpdir(), 'prismdeck-cli-')));
  await Promise.all(
    Object.entries(files).map(([name, text]) => writeFile(join(directory, name), text)),
  );
  return directory;
}

test('parses the commands and defaults', () => {
  expect(parse(['dev'])).toMatchObject({
    command: 'dev',
    options: { entry: 'slides.md', port: 3030 },
  });
  expect(parse(['preview'])).toMatchObject({
    command: 'preview',
    options: { entry: 'slides.md', port: 4173 },
  });
  expect(parse(['build', 'deck.md', '--out-dir', 'site'])).toMatchObject({
    command: 'build',
    options: { entry: 'deck.md', outDir: 'site', base: './' },
  });
});

test('parses the server options', () => {
  expect(parse(['dev', '--port', '3100', '--host', '--open'])?.options).toEqual({
    entry: 'slides.md',
    port: 3100,
    host: true,
    open: true,
  });
  expect(parse(['preview', 'talk.md', '--host', '0.0.0.0'])?.options).toEqual({
    entry: 'talk.md',
    port: 4173,
    host: '0.0.0.0',
  });
  expect(parse(['build', '--base', '/talks/'])?.options).toEqual({
    entry: 'slides.md',
    outDir: 'dist',
    base: '/talks/',
  });
});

test('rejects a port that is not a TCP port number', () => {
  expect(() => parse(['dev', '--port', 'abc'])).toThrow(
    'expected --port to be an integer from 0 to 65535, received "abc"',
  );
  expect(() => parse(['preview', '--port', '70000'])).toThrow('received 70000');
});

test('roots the Vite configuration at the directory of the entry', async () => {
  const root = await tempDirectory();
  const config = viteConfigFor('dev', { entry: join(root, 'talk.md'), port: 3030 }, EMPTY_CONFIG);
  expect(config.root).toBe(normalizePath(root));
  expect(config.configFile).toBe(false);
  expect(config.server).toMatchObject({ port: 3030 });
});

test('builds the configured content into the output directory', async () => {
  const root = await tempDirectory();
  const options: CliOptions = {
    entry: join(root, 'slides.md'),
    outDir: join(root, 'site'),
    base: './',
  };
  const config = viteConfigFor('build', options, EMPTY_CONFIG);
  expect(config.build?.outDir).toBe(normalizePath(join(root, 'site')));
  expect(config.base).toBe('./');
  expect(await buildInputNames(config)).toEqual(['index']);

  const withPresenter = viteConfigFor('build', options, {
    ...EMPTY_CONFIG,
    config: { presenter: true },
  });
  expect(await buildInputNames(withPresenter)).toEqual(['index', 'presenter']);
});

test('build empties the output directory, and refuses one that holds the deck', async () => {
  const root = await tempDirectory();
  try {
    const build = (outDir: string): InlineConfig =>
      viteConfigFor('build', { entry: join(root, 'slides.md'), outDir }, EMPTY_CONFIG);
    expect(build(join(dirname(root), 'site')).build?.emptyOutDir).toBe(true);
    for (const outDir of [root, dirname(root)]) {
      expect(() => build(outDir)).toThrow(
        `--out-dir ${normalizePath(outDir)} holds the deck in ${normalizePath(root)}; the build empties the output directory`,
      );
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

/** The error that `build` throws for an output directory that holds the deck in `root`. */
function holdsDeckError(outDir: string, root: string): string {
  return `--out-dir ${normalizePath(outDir)} holds the deck in ${normalizePath(root)}; the build empties the output directory`;
}

test('build refuses an output directory that reaches the deck through a symbolic link', async () => {
  const directory = await tempDirectory();
  try {
    const real = join(directory, 'real');
    const link = join(directory, 'link');
    await mkdir(join(real, 'talk'), { recursive: true });
    await symlink(real, link, 'junction');
    const build = (entry: string, outDir: string): InlineConfig =>
      viteConfigFor('build', { entry, outDir }, EMPTY_CONFIG);

    const cases = [
      { entry: join(link, 'talk', 'slides.md'), outDir: real },
      { entry: join(link, 'talk', 'slides.md'), outDir: join(real, 'talk') },
      { entry: join(real, 'talk', 'slides.md'), outDir: link },
    ];
    for (const { entry, outDir } of cases) {
      expect(() => build(entry, outDir)).toThrow(holdsDeckError(outDir, dirname(entry)));
    }
    expect(build(join(link, 'talk', 'slides.md'), join(real, 'site')).build?.emptyOutDir).toBe(
      true,
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('build refuses an output directory that names the deck in another letter case', async (context) => {
  const directory = await tempDirectory();
  try {
    const decks = join(directory, 'decks');
    await mkdir(join(decks, 'talk'), { recursive: true });
    const upperDecks = join(directory, 'DECKS');
    const caseInsensitive = await access(upperDecks).then(
      () => true,
      () => false,
    );
    if (!caseInsensitive) {
      context.skip('the file system of the temporary directory is case-sensitive');
    }
    const entry = join(decks, 'talk', 'slides.md');
    for (const outDir of [upperDecks, join(upperDecks, 'TALK')]) {
      expect(() => viteConfigFor('build', { entry, outDir }, EMPTY_CONFIG)).toThrow(
        holdsDeckError(outDir, dirname(entry)),
      );
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('preview builds into the preview directory with the presenter on', async () => {
  const root = await tempDirectory();
  const config = viteConfigFor(
    'preview',
    { entry: join(root, 'slides.md'), port: 4173 },
    EMPTY_CONFIG,
  );
  expect(config.build?.outDir).toMatch(/node_modules\/\.prismdeck\/preview$/);
  expect(config.build?.outDir).toBe(normalizePath(join(root, PREVIEW_OUT_DIR)));
  expect(config.preview).toMatchObject({ port: 4173 });
  expect(await buildInputNames(config)).toEqual(['index', 'presenter']);
});

test('the dev server serves the runtime styles and fonts to a deck outside the workspace', async () => {
  const root = await tempDirectory({ 'slides.md': '# Title\n' });
  const config = viteConfigFor('dev', { entry: join(root, 'slides.md'), port: 0 }, EMPTY_CONFIG);
  const vite = await createServer({
    ...config,
    logLevel: 'silent',
    server: { ...config.server, middlewareMode: true, ws: false, watch: null },
  });
  const http = createHttpServer(vite.middlewares);
  try {
    http.listen(0, '127.0.0.1');
    await once(http, 'listening');
    const address = http.address();
    if (address === null || typeof address === 'string') {
      throw new Error('the test server has no TCP address');
    }
    const status = async (file: string): Promise<number> =>
      (await fetch(`http://127.0.0.1:${address.port}/@fs${normalizePath(file)}`)).status;

    const stylesheets = styleImports(PRESETS.neon);
    expect(await Promise.all(stylesheets.map(status))).toEqual(stylesheets.map(() => 200));

    const fontSheet = stylesheets.find((file) => file.includes('@fontsource'));
    if (fontSheet === undefined) {
      throw new Error('the preset imports no @fontsource style sheet');
    }
    const fontFile = /url\(\.\/(files\/[^)]+\.woff2)\)/.exec(
      await readFile(fontSheet, 'utf8'),
    )?.[1];
    if (fontFile === undefined) {
      throw new Error(`${fontSheet} names no woff2 file`);
    }
    expect(await status(join(dirname(fontSheet), fontFile))).toBe(200);
  } finally {
    http.close();
    await vite.close();
  }
});

interface CliRun {
  readonly code: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

/** Runs the built CLI with `args` in `cwd`. */
async function runBuiltCli(args: readonly string[], cwd: string): Promise<CliRun> {
  await access(BUILT_CLI).catch(() => {
    throw new Error('dist/cli/index.js is missing; run pnpm --filter prismdeck build first');
  });
  const child = spawn(process.execPath, [BUILT_CLI, ...args], { cwd });
  let stdout = '';
  let stderr = '';
  child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
    stdout += chunk;
  });
  child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
    stderr += chunk;
  });
  const [code] = await once(child, 'close');
  return { code: typeof code === 'number' ? code : null, stdout, stderr };
}

/** A line of a stack trace, as Node prints it. */
const STACK_LINE = /^\s+at /m;

test(
  'prints a missing entry without a stack and exits 1',
  async () => {
    const run = await runBuiltCli(['build', 'missing.md'], await tempDirectory());
    expect(run.code).toBe(1);
    expect(run.stderr).toContain('slides file not found: missing.md');
    expect(run.stderr).not.toMatch(STACK_LINE);
  },
  CLI_TIMEOUT_MS,
);

test(
  'prints an invalid configuration without a stack and exits 1',
  async () => {
    const cwd = await tempDirectory({
      'slides.md': '# Title\n',
      'deck.config.ts': 'export default { seed: -1 };\n',
    });
    const run = await runBuiltCli(['build'], cwd);
    expect(run.code).toBe(1);
    expect(run.stderr).toContain('deck.config.ts: seed: expected an integer');
    expect(run.stderr).not.toMatch(STACK_LINE);
  },
  CLI_TIMEOUT_MS,
);

test(
  'prints a syntax error in deck.config.ts without a stack and exits 1',
  async () => {
    const cwd = await tempDirectory({
      'slides.md': '# Title\n',
      'deck.config.ts': 'export default { seed: 1,, };\n',
    });
    const run = await runBuiltCli(['build'], cwd);
    expect(run.code).toBe(1);
    expect(run.stderr).toContain('deck.config.ts could not be loaded: [PARSE_ERROR]');
    expect(run.stderr).not.toMatch(STACK_LINE);
  },
  CLI_TIMEOUT_MS,
);

test(
  'prints a compile error without a stack and exits 1',
  async () => {
    const run = await runBuiltCli(['build'], await tempDirectory({ 'slides.md': '' }));
    expect(run.code).toBe(1);
    expect(run.stderr).toContain('slides.md contains no slides');
    expect(run.stderr).not.toMatch(STACK_LINE);
  },
  CLI_TIMEOUT_MS,
);

test(
  'prints a missing image without a stack and exits 1',
  async () => {
    const cwd = await tempDirectory({ 'slides.md': '# Title\n\n![Chart](./missing.png)\n' });
    const run = await runBuiltCli(['build'], cwd);
    expect(run.code).toBe(1);
    expect(run.stderr).toContain('slides.md:1: image not found: ./missing.png');
    expect(run.stderr).not.toMatch(STACK_LINE);
  },
  CLI_TIMEOUT_MS,
);

test(
  'rejects an unknown command',
  async () => {
    const run = await runBuiltCli(['serve'], await tempDirectory());
    expect(run.code).toBe(1);
    expect(run.stderr).toContain('unknown command: serve');
  },
  CLI_TIMEOUT_MS,
);

test(
  'prints the version',
  async () => {
    const manifest: unknown = JSON.parse(
      await readFile(join(PACKAGE_ROOT, 'package.json'), 'utf8'),
    );
    const run = await runBuiltCli(['--version'], await tempDirectory());
    expect(run.code).toBe(0);
    expect(run.stdout).toContain(String(Reflect.get(Object(manifest), 'version')));
  },
  CLI_TIMEOUT_MS,
);

test(
  'build empties an output directory outside the deck root before it writes',
  async () => {
    const cwd = await tempDirectory();
    try {
      // The link lets the built CLI resolve prismdeck/runtime for a deck outside the workspace.
      await mkdir(join(cwd, 'node_modules'));
      await symlink(PACKAGE_ROOT, join(cwd, 'node_modules', 'prismdeck'), 'junction');
      await mkdir(join(cwd, 'deck'));
      const slides = join(cwd, 'deck', 'slides.md');
      const outDir = join(cwd, 'out');
      const args = ['build', join('deck', 'slides.md'), '--out-dir', 'out'];

      await writeFile(slides, '# First\n');
      expect((await runBuiltCli(args, cwd)).code).toBe(0);
      const firstChunks = (await listFiles(outDir)).filter((file) => ENTRY_CHUNK.test(file));
      expect(firstChunks).not.toEqual([]);

      await writeFile(slides, '# Second\n');
      expect((await runBuiltCli(args, cwd)).code).toBe(0);
      const files = await listFiles(outDir);
      expect(files.some((file) => ENTRY_CHUNK.test(file))).toBe(true);
      expect(files.filter((file) => firstChunks.includes(file))).toEqual([]);
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  },
  BUILD_TIMEOUT_MS,
);
