/**
 * Loads `deck.config.ts` (spec §4) with Vite's `bundle` config loader, which resolves
 * extension-less imports and reports the files the configuration depends on.
 */
import { access, mkdtemp, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { loadConfigFromFile, normalizePath } from 'vite';

import type { PrismdeckConfig } from '../config/define.ts';
import { CONFIG_FILE, ConfigError, validateConfig } from '../config/validate.ts';

/** A loaded `deck.config.ts`. */
export interface LoadedConfig {
  /** The validated configuration; `{}` without a file. */
  readonly config: PrismdeckConfig;
  /** The path of `deck.config.ts`, or `null` when the deck has none. */
  readonly file: string | null;
  /** The files that the configuration consists of; a change of one reloads it. */
  readonly dependencies: readonly string[];
}

/** The modification time (`mtimeMs`) of each file, or `null` for a file that does not exist. */
export type FileTimes = ReadonlyMap<string, number | null>;

/** The modification time of `file`, or `null` when it cannot be read. */
async function modifiedAt(file: string): Promise<number | null> {
  try {
    return (await stat(file)).mtimeMs;
  } catch {
    return null;
  }
}

/** Reads the modification times of `files`, as the configuration was read from them. */
export async function readFileTimes(files: Iterable<string>): Promise<FileTimes> {
  const list = [...files];
  const times = await Promise.all(list.map((file) => modifiedAt(file)));
  return new Map(list.map((file, index) => [file, times[index] ?? null]));
}

/** Whether a file of `times` was saved, created or removed since its time was read. */
export async function filesChangedSince(times: FileTimes): Promise<boolean> {
  const now = await readFileTimes(times.keys());
  return [...times].some(([file, time]) => now.get(file) !== time);
}

/** The key under which the wrapper module exports the module namespace of the configuration. */
const NAMESPACE_KEY = 'namespace';
const WRAPPER_FILE = 'deck-config-wrapper.mjs';
const TEMP_PREFIX = 'prismdeck-config-';
/** The environment that the loader passes to a function export, which the wrapper never is. */
const LOAD_ENV = { command: 'serve', mode: 'development' } as const;
/** The start of the message of a configuration that the bundler fails to load. */
const LOAD_FAILURE = 'could not be loaded:';

async function exists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

/**
 * The source of a module that re-exports the namespace of `file` inside an object. Vite calls a
 * function export with its environment and keeps the result; wrapped, the export reaches the
 * validation as written, so a function export is a configuration error (spec §4).
 */
function wrapperSource(file: string): string {
  return `import * as ${NAMESPACE_KEY} from ${JSON.stringify(file)};\nexport default { ${NAMESPACE_KEY} };\n`;
}

/**
 * The messages that `error` consists of. The bundler aggregates the errors of a build into one
 * error with an `errors` array, and an error can wrap another as its `cause`.
 */
function errorMessages(error: unknown): string[] {
  if (!(error instanceof Error)) {
    return [String(error)];
  }
  const nested: unknown = Reflect.get(error, 'errors');
  if (Array.isArray(nested) && nested.length > 0) {
    return nested.flatMap((inner: unknown) => errorMessages(inner));
  }
  const message = error.message.trim();
  return error.cause === undefined ? [message] : [message, ...errorMessages(error.cause)];
}

/**
 * The configuration error for a `deck.config.ts` that the bundler fails to load, such as one
 * with a syntax error or an import that does not resolve. It carries the bundler's messages,
 * so the CLI prints them without a stack trace (spec §6).
 */
function loadError(error: unknown): ConfigError {
  return new ConfigError(
    errorMessages(error).map((message) => ({
      source: CONFIG_FILE,
      path: '',
      message: `${LOAD_FAILURE} ${message}`,
    })),
  );
}

/**
 * Loads and validates `deck.config.ts` in `root`. Returns an empty configuration when the file
 * does not exist; throws a `ConfigError` for an invalid configuration and for a file that the
 * bundler fails to load.
 */
export async function loadDeckConfig(root: string): Promise<LoadedConfig> {
  const file = normalizePath(join(await realpath(root), CONFIG_FILE));
  if (!(await exists(file))) {
    return { config: {}, file: null, dependencies: [] };
  }
  // The wrapper lives in a directory of its own, so loading writes nothing into the deck.
  const directory = await mkdtemp(join(tmpdir(), TEMP_PREFIX));
  try {
    const wrapper = join(directory, WRAPPER_FILE);
    await writeFile(wrapper, wrapperSource(file));
    const loaded = await loadConfigFromFile(
      LOAD_ENV,
      wrapper,
      root,
      'silent',
      undefined,
      'bundle',
    ).catch((error: unknown) => {
      throw loadError(error);
    });
    const namespace: unknown =
      loaded === null ? undefined : Reflect.get(loaded.config, NAMESPACE_KEY);
    const exported: unknown =
      typeof namespace === 'object' && namespace !== null
        ? Reflect.get(namespace, 'default')
        : undefined;
    const wrapperPath = normalizePath(await realpath(wrapper));
    return {
      config: validateConfig(exported, CONFIG_FILE),
      file,
      dependencies: (loaded?.dependencies ?? [])
        .map((dependency) => normalizePath(dependency))
        .filter((dependency) => dependency !== wrapperPath),
    };
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}
