/**
 * The commands of the `prismdeck` CLI (spec §6): `dev` serves the deck, `build` writes the
 * static site, and `preview` builds a copy with the presenter and serves it.
 */
import { existsSync, realpathSync } from 'node:fs';
import { access, realpath } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { basename, dirname, join, resolve } from 'node:path';

import { cac, type CAC } from 'cac';
import {
  build,
  createServer,
  normalizePath,
  preview,
  searchForWorkspaceRoot,
  type InlineConfig,
  type ViteDevServer,
} from 'vite';

import type { PrismdeckConfig } from '../config/define.ts';
import { DEFAULT_PRESET, PRESETS } from '../config/presets.ts';
import { CONFIG_FILE, ConfigError } from '../config/validate.ts';
import { VERSION } from '../index.ts';
import { MissingImageError } from '../markdown/assets.ts';
import { isInside } from '../markdown/compile.ts';
import { SlidesSyntaxError } from '../markdown/split.ts';
import { DEFAULT_BASE, DEFAULT_ENTRY } from '../vite/defaults.ts';
import { prismdeck } from '../vite/index.ts';
import { styleImports } from '../vite/modules.ts';
import {
  type FileTimes,
  filesChangedSince,
  loadDeckConfig,
  type LoadedConfig,
  readFileTimes,
} from './load-config.ts';
import { RestartController } from './restart.ts';

/** The commands of the CLI. */
export type CliCommand = 'dev' | 'build' | 'preview';

/** The options of a command, as given on the command line. */
export interface CliOptions {
  /** The path of the deck source, relative to the current directory. */
  entry: string;
  port?: number;
  host?: string | boolean;
  open?: boolean;
  /** The output directory of `build`, relative to the current directory. */
  outDir?: string;
  base?: string;
}

/** Runs a parsed command. */
export type CommandRunner = (command: CliCommand, options: CliOptions) => Promise<void>;

const CLI_NAME = 'prismdeck';
const DEFAULT_DEV_PORT = 3030;
const DEFAULT_PREVIEW_PORT = 4173;
const DEFAULT_OUT_DIR = 'dist';
/** The largest TCP port number. */
const MAX_PORT = 65_535;

/** The directory, relative to the deck root, that `preview` builds into. */
export const PREVIEW_OUT_DIR = 'node_modules/.prismdeck/preview';

/** An error in the use of the CLI, printed without a stack trace. */
class CliError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CliError';
  }
}

/** The name that cac gives its own errors, such as an unknown option. */
const CAC_ERROR_NAME = 'CACError';

/** The deck root, which is the directory of the entry, and the entry's name inside it. */
function deckPaths(entry: string): { readonly root: string; readonly entry: string } {
  const path = resolve(entry);
  return { root: normalizePath(dirname(path)), entry: basename(path) };
}

function portOf(value: unknown): number {
  if (typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= MAX_PORT) {
    return value;
  }
  throw new CliError(
    `expected --port to be an integer from 0 to ${MAX_PORT}, received ${JSON.stringify(value)}`,
  );
}

/**
 * The text of a flag value. cac turns a value that looks like a number, such as a directory
 * named `2026`, into a number.
 */
function textOf(value: unknown, fallback: string): string {
  if (typeof value === 'string') {
    return value;
  }
  return typeof value === 'number' ? String(value) : fallback;
}

/** The options of `command` from the entry argument and the flags that cac parsed. */
function cliOptionsOf(
  command: CliCommand,
  entry: unknown,
  flags: Readonly<Record<string, unknown>>,
): CliOptions {
  const options: CliOptions = { entry: textOf(entry, DEFAULT_ENTRY) };
  if (command === 'build') {
    options.outDir = textOf(flags['outDir'], DEFAULT_OUT_DIR);
    options.base = textOf(flags['base'], DEFAULT_BASE);
    return options;
  }
  options.port = portOf(flags['port']);
  const host = flags['host'];
  if (host !== undefined) {
    options.host = typeof host === 'boolean' ? host : textOf(host, '');
  }
  if (flags['open'] === true) {
    options.open = true;
  }
  return options;
}

/** The server options of `dev` and `preview`. */
function serverOptionsOf(options: CliOptions): {
  port?: number;
  host?: string | boolean;
  open?: boolean;
} {
  return {
    ...(options.port === undefined ? {} : { port: options.port }),
    ...(options.host === undefined ? {} : { host: options.host }),
    ...(options.open === undefined ? {} : { open: options.open }),
  };
}

/**
 * The directories that the dev server may serve: Vite's default, the deck root, this package,
 * and the directories of the style sheets that the entry modules import. The package and the
 * font packages can lie outside the deck's workspace, for example when the CLI runs from a
 * global install, and Vite refuses files outside the allowed directories.
 */
function allowedDirectories(root: string, config: PrismdeckConfig): string[] {
  const require = createRequire(import.meta.url);
  const packageRoot = dirname(require.resolve(`${CLI_NAME}/package.json`));
  const stylesheets = styleImports(PRESETS[config.preset ?? DEFAULT_PRESET]);
  const directories = [
    searchForWorkspaceRoot(root),
    root,
    packageRoot,
    ...stylesheets.map((file) => dirname(file)),
  ].map((directory) => normalizePath(directory));
  return [...new Set(directories)];
}

/**
 * The real path of `path`, with every symbolic link resolved and each name in the letter case
 * that the file system stores, or `null` when nothing exists at `path`.
 */
function existingRealPath(path: string): string | null {
  return existsSync(path) ? normalizePath(realpathSync.native(path)) : null;
}

/**
 * Whether `directory` is the deck root `root` or contains it. The resolved paths are compared
 * first, then the real paths, so a path through a symbolic link or in another letter case on a
 * case-insensitive file system counts as the same directory. A `directory` that does not exist
 * holds no deck.
 */
function holdsDeck(directory: string, root: string): boolean {
  if (directory === root || isInside(directory, root)) {
    return true;
  }
  const realDirectory = existingRealPath(directory);
  const realRoot = existingRealPath(root);
  if (realDirectory === null || realRoot === null) {
    return false;
  }
  return realDirectory === realRoot || isInside(realDirectory, realRoot);
}

/**
 * The output directory of `build`. The build empties it, also when it lies outside the deck
 * root, where Vite keeps the files of an earlier build by default. An output directory that is
 * the deck root or contains it is refused, because emptying it would delete the deck.
 */
function buildOutDir(root: string, outDir: string): string {
  const directory = normalizePath(resolve(outDir));
  if (holdsDeck(directory, root)) {
    throw new CliError(
      `--out-dir ${directory} holds the deck in ${root}; the build empties the output directory`,
    );
  }
  return directory;
}

/** The Vite configuration of `command` for the deck in `options.entry`. */
export function viteConfigFor(
  command: CliCommand,
  options: CliOptions,
  loaded: LoadedConfig,
): InlineConfig {
  const { root, entry } = deckPaths(options.entry);
  const common: InlineConfig = {
    root,
    configFile: false,
    plugins: prismdeck({
      entry,
      config: loaded.config,
      ...(command === 'preview' ? { presenter: true } : {}),
    }),
  };
  if (command === 'dev') {
    return {
      ...common,
      server: {
        ...serverOptionsOf(options),
        fs: { allow: allowedDirectories(root, loaded.config) },
      },
    };
  }
  if (command === 'build') {
    return {
      ...common,
      base: options.base ?? DEFAULT_BASE,
      build: { outDir: buildOutDir(root, options.outDir ?? DEFAULT_OUT_DIR), emptyOutDir: true },
    };
  }
  return {
    ...common,
    build: { outDir: normalizePath(join(root, PREVIEW_OUT_DIR)) },
    preview: serverOptionsOf(options),
  };
}

async function assertEntry(entry: string): Promise<void> {
  try {
    await access(resolve(entry));
  } catch {
    throw new CliError(`slides file not found: ${entry}`);
  }
}

/** Whether `error` is one that the author fixes in the command line, the configuration or the deck. */
function isAuthorError(error: Error): boolean {
  return (
    error instanceof CliError ||
    error instanceof ConfigError ||
    error instanceof SlidesSyntaxError ||
    error instanceof MissingImageError ||
    error.name === CAC_ERROR_NAME
  );
}

/**
 * The messages of the author errors that `error` consists of, else `null`. The bundler
 * aggregates the errors of a build into one error with an `errors` array; Vite can wrap an
 * error as the `cause` of another.
 */
function authorMessages(error: unknown): string[] | null {
  if (!(error instanceof Error)) {
    return null;
  }
  if (isAuthorError(error)) {
    return [error.message];
  }
  const nested: unknown = Reflect.get(error, 'errors');
  if (Array.isArray(nested) && nested.length > 0) {
    const messages = nested.map((inner: unknown) => authorMessages(inner));
    return messages.every((message) => message !== null) ? messages.flat() : null;
  }
  return error.cause === undefined ? null : authorMessages(error.cause);
}

/** The report of `error`: the message of an author error, else the stack trace. */
function errorReport(error: unknown): string {
  const messages = authorMessages(error);
  if (messages !== null) {
    return messages.join('\n');
  }
  return error instanceof Error ? (error.stack ?? error.message) : String(error);
}

/** The port that `server` listens on, else `fallback`. */
function listeningPort(server: ViteDevServer, fallback: number | undefined): number | undefined {
  const address = server.httpServer?.address();
  return address !== null && typeof address === 'object' ? address.port : fallback;
}

/** A configuration that a dev server restart loaded, with the times of the files it read. */
interface DevConfig {
  readonly loaded: LoadedConfig;
  readonly times: FileTimes;
}

/**
 * Starts the dev server and starts it again with the new configuration when `deck.config.ts`
 * or a file it imports changes. The changes reported in one task restart the server once, and
 * a change during a restart restarts it once more. A restart compares the times of the files it
 * loaded with the files once the new server watches them, and restarts once more when one
 * changed. A configuration that fails to load leaves the running server in place and prints
 * the error.
 */
async function runDev(options: CliOptions): Promise<void> {
  const { root } = deckPaths(options.entry);
  const configFile = normalizePath(join(await realpath(root), CONFIG_FILE));
  /** The port of each server, read while it listens: a closed server has no address. */
  const ports = new WeakMap<ViteDevServer, number>();
  let controller: RestartController<ViteDevServer, DevConfig> | null = null;
  /** The files that a server with `loaded` watches. */
  const watchedFiles = (loaded: LoadedConfig): Set<string> =>
    new Set([configFile, ...loaded.dependencies]);

  const start = async (startOptions: CliOptions, loaded: LoadedConfig): Promise<ViteDevServer> => {
    const server = await createServer(viteConfigFor('dev', startOptions, loaded));
    await server.listen();
    server.printUrls();
    const port = listeningPort(server, startOptions.port);
    if (port !== undefined) {
      ports.set(server, port);
    }
    const watched = watchedFiles(loaded);
    server.watcher.add([...watched]);
    server.watcher.on('all', (_event, file) => {
      if (watched.has(normalizePath(file))) {
        controller?.request(server);
      }
    });
    return server;
  };

  const initial = await start(options, await loadDeckConfig(root));
  controller = new RestartController<ViteDevServer, DevConfig>(initial, {
    load: async () => {
      const loaded = await loadDeckConfig(root);
      // A save during the load reaches the watcher of the running server.
      return { loaded, times: await readFileTimes(watchedFiles(loaded)) };
    },
    close: async (server) => {
      server.config.logger.info(`${CONFIG_FILE} changed, restarting the server`, {
        timestamp: true,
      });
      await server.close();
    },
    start: async ({ loaded }, previous) => {
      const port = ports.get(previous) ?? options.port;
      return start({ ...options, ...(port === undefined ? {} : { port }) }, loaded);
    },
    changedSince: ({ times }) => filesChangedSince(times),
    report: (error, phase, server) => {
      server.config.logger.error(errorReport(error), { timestamp: true });
      if (phase === 'start') {
        process.exitCode = 1;
      }
    },
  });
}

/** Runs `command` with `options`. */
async function runCommand(command: CliCommand, options: CliOptions): Promise<void> {
  await assertEntry(options.entry);
  if (command === 'dev') {
    await runDev(options);
    return;
  }
  const loaded = await loadDeckConfig(deckPaths(options.entry).root);
  const config = viteConfigFor(command, options, loaded);
  await build(config);
  if (command === 'preview') {
    const server = await preview(config);
    server.printUrls();
  }
}

const ENTRY_DESCRIPTION = `The slides file (default: ${DEFAULT_ENTRY})`;

/** Creates the CLI; each command calls `run` with its parsed options. */
export function createCli(run: CommandRunner = runCommand): CAC {
  const cli = cac(CLI_NAME);
  const action =
    (command: CliCommand) =>
    (entry: unknown, flags: Readonly<Record<string, unknown>>): Promise<void> =>
      run(command, cliOptionsOf(command, entry, flags));

  cli
    .command('dev [entry]', 'Start the dev server')
    .option('--port <port>', 'Port', { default: DEFAULT_DEV_PORT })
    .option('--host [host]', 'Host name, or all addresses without a value')
    .option('--open', 'Open the deck in the browser')
    .action(action('dev'));
  cli
    .command('build [entry]', 'Build the static site')
    .option('--out-dir <dir>', 'Output directory', { default: DEFAULT_OUT_DIR })
    .option('--base <path>', 'Public base path', { default: DEFAULT_BASE })
    .action(action('build'));
  cli
    .command('preview [entry]', 'Build with the presenter and serve the result')
    .option('--port <port>', 'Port', { default: DEFAULT_PREVIEW_PORT })
    .option('--host [host]', 'Host name, or all addresses without a value')
    .option('--open', 'Open the deck in the browser')
    .action(action('preview'));
  cli.usage(`<command> [entry] [options]\n\n  [entry]  ${ENTRY_DESCRIPTION}`);
  cli.help();
  cli.version(VERSION);
  return cli;
}

/**
 * Runs the CLI with `argv` (`process.argv`). An error sets the exit code to 1; an error that
 * the author can fix prints its message only.
 */
export async function runCli(argv: readonly string[]): Promise<void> {
  try {
    const cli = createCli();
    cli.parse([...argv], { run: false });
    if (cli.matchedCommand !== undefined) {
      await cli.runMatchedCommand();
      return;
    }
    if (cli.options['help'] === true || cli.options['version'] === true) {
      return;
    }
    const [unknown] = cli.args;
    if (unknown !== undefined) {
      throw new CliError(`unknown command: ${unknown}`);
    }
    cli.outputHelp();
  } catch (error) {
    console.error(errorReport(error));
    process.exitCode = 1;
  }
}
