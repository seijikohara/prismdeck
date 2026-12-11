/**
 * The Vite plugin `prismdeck()` (spec §5.2). It compiles `slides.md`, serves the deck, the
 * notes, the theme and the two entry modules as virtual modules, answers the audience and
 * presenter pages, and updates the deck on a change of `slides.md`.
 */
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname, join, relative, resolve } from 'node:path';

import { normalizePath, type Logger, type ModuleNode, type Plugin, type ViteDevServer } from 'vite';

import type { PrismdeckConfig } from '../config/define.ts';
import { DEFAULT_PRESET, PRESETS } from '../config/presets.ts';
import { compileDeck, type CompiledDeck, type CompileWarning } from '../markdown/compile.ts';
import { DEFAULT_BASE, DEFAULT_ENTRY } from './defaults.ts';
import { audienceHtml, presenterHtml, PUBLIC_ICON, type PageOptions } from './html.ts';
import {
  audienceModule,
  deckModule,
  notesModule,
  presenterModule,
  resolveAssets,
  themeModule,
} from './modules.ts';
import { RESOLVED_IDS, resolvedModuleOf, virtualModuleOf, type VirtualModule } from './virtual.ts';

export { compileDeck } from '../markdown/compile.ts';
export type {
  CompileDeckOptions,
  CompiledDeck,
  CompileWarning,
  ImageDirectories,
} from '../markdown/compile.ts';
export type { AssetRef } from '../markdown/assets.ts';
export { PUBLIC_PATHS, VIRTUAL_IDS } from './virtual.ts';

/** The options of {@link prismdeck}. */
export interface PrismdeckPluginOptions {
  /** The path of the deck source, relative to the Vite root; `slides.md` by default. */
  entry?: string;
  /** The object that `deck.config.ts` default-exports; `{}` by default. */
  config?: PrismdeckConfig;
  /**
   * Whether `vite build` writes the presenter page and the notes; `config.presenter`, else
   * `false`, by default. The dev server serves them regardless. A preview build passes `true`
   * so that the presenter is available in preview while the configured build leaves it out.
   */
  presenter?: boolean;
  /** The module specifier of the browser runtime; `prismdeck/runtime` by default. */
  runtime?: string;
}

const PLUGIN_NAME = 'prismdeck';
const DEFAULT_RUNTIME = 'prismdeck/runtime';

const AUDIENCE_PAGE = 'index.html';
const PRESENTER_DIRECTORY = 'presenter';
const PRESENTER_PAGE = `${PRESENTER_DIRECTORY}/${AUDIENCE_PAGE}`;

type Page = 'audience' | 'presenter';

/** The names of the build inputs, which name their chunks. */
const INPUT_NAMES: Readonly<Record<Page, string>> = { audience: 'index', presenter: 'presenter' };

/** The dev server paths, below the public base, that answer with a page. */
const DEV_PAGES: Readonly<Record<string, Page>> = {
  '/': 'audience',
  [`/${AUDIENCE_PAGE}`]: 'audience',
  [`/${PRESENTER_DIRECTORY}/`]: 'presenter',
  [`/${PRESENTER_PAGE}`]: 'presenter',
};

/**
 * The dev server path, below the public base, that redirects to the presenter page. The page
 * finds the audience page and the deck's base path relative to its own directory, which a URL
 * without the trailing slash does not name, so it is served only with the slash.
 */
const PRESENTER_WITHOUT_SLASH = `/${PRESENTER_DIRECTORY}`;

const HTML_CONTENT_TYPE = 'text/html; charset=utf-8';
const HTTP_OK = 200;
/** A temporary redirect, as Vite answers a request outside the public base. */
const HTTP_FOUND = 302;
const URL_QUERY_OR_FRAGMENT = /[?#]/;

const NOTES_LEFT_OUT =
  'the notes are left out of this build; set presenter: true to build the presenter';

function formatWarning(warning: CompileWarning): string {
  return `${warning.file}:${warning.line}: ${warning.message}`;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** The path of a request URL, without its query and fragment. */
function requestPath(url: string): string {
  return url.split(URL_QUERY_OR_FRAGMENT)[0] ?? url;
}

/**
 * `path` below the public base `base`, which starts and ends with `/`, from the `/` that ends
 * the base; null for a path outside the base.
 */
function pathBelowBase(path: string, base: string): string | null {
  return path.startsWith(base) ? path.slice(base.length - 1) : null;
}

/** The deck source: its absolute path, and its name in messages. */
interface EntryFile {
  readonly path: string;
  readonly file: string;
}

/**
 * Compiles `slides.md` and keeps the newest deck that compiled, so a compile error during
 * development leaves the deck on screen.
 */
class DeckSource {
  private readonly entry: () => EntryFile;
  private readonly config: PrismdeckConfig;
  /** The public directory of the resolved configuration; null when the site has none. */
  private readonly publicDir: () => string | null;
  private lastGood: CompiledDeck | null = null;
  /** The generation of `lastGood`; 0 before a deck compiles. */
  private lastGoodGeneration = 0;
  private latest: Promise<CompiledDeck> | null = null;
  /** The number of compilations started, which numbers each one's generation. */
  private started = 0;

  constructor(entry: () => EntryFile, config: PrismdeckConfig, publicDir: () => string | null) {
    this.entry = entry;
    this.config = config;
    this.publicDir = publicDir;
  }

  /** Compiles the text that `read` returns and reports its warnings through `warn`. */
  compile(
    read: () => string | Promise<string>,
    warn: (message: string) => void,
  ): Promise<CompiledDeck> {
    this.started += 1;
    const task = this.run(this.started, read, warn);
    this.latest = task;
    return task;
  }

  private async run(
    generation: number,
    read: () => string | Promise<string>,
    warn: (message: string) => void,
  ): Promise<CompiledDeck> {
    const { path, file } = this.entry();
    const source = await read();
    const sourceDir = dirname(path);
    const compiled = resolveAssets(
      await compileDeck({
        source,
        file,
        config: this.config,
        imageDirectories: { sourceDir, publicDir: this.publicDir() },
      }),
      sourceDir,
    );
    for (const warning of compiled.warnings) {
      warn(formatWarning(warning));
    }
    // A compilation that finishes after a later one is kept when it is newer than the kept
    // deck: the later one may still run, or may have failed.
    if (generation > this.lastGoodGeneration) {
      this.lastGood = compiled;
      this.lastGoodGeneration = generation;
    }
    return compiled;
  }

  /** Compiles the entry file. */
  compileEntry(warn: (message: string) => void): Promise<CompiledDeck> {
    return this.compile(() => readFile(this.entry().path, 'utf8'), warn);
  }

  /**
   * The result of the latest compilation, or the last deck that compiled when the latest
   * compilation failed. Compiles the entry when nothing has compiled yet.
   */
  async current(warn: (message: string) => void): Promise<CompiledDeck> {
    const task = this.latest ?? this.compileEntry(warn);
    try {
      return await task;
    } catch (error) {
      if (this.lastGood !== null) {
        return this.lastGood;
      }
      throw error;
    }
  }
}

/** The deck and notes modules that the dev server has loaded, invalidated. */
function invalidateDeck(server: ViteDevServer): ModuleNode[] {
  const modules = [RESOLVED_IDS.deck, RESOLVED_IDS.notes].flatMap((id) => {
    const module = server.moduleGraph.getModuleById(id);
    return module === undefined ? [] : [module];
  });
  for (const module of modules) {
    server.moduleGraph.invalidateModule(module);
  }
  return modules;
}

/**
 * Creates the prismdeck plugins. `vite build` writes `index.html`, and `presenter/index.html`
 * with the notes only when the presenter is enabled; `base` defaults to `./`.
 */
export function prismdeck(options: PrismdeckPluginOptions = {}): Plugin[] {
  const config = options.config ?? {};
  const preset = PRESETS[config.preset ?? DEFAULT_PRESET];
  const runtime = options.runtime ?? DEFAULT_RUNTIME;
  const entryOptions = { preset, runtime };

  let root = normalizePath(process.cwd());
  let isBuild = false;
  let logger: Logger | null = null;
  /** Vite's `publicDir`, resolved; null when the site has no public directory. */
  let publicDir: string | null = null;

  const entry = (): EntryFile => {
    const path = normalizePath(resolve(root, options.entry ?? DEFAULT_ENTRY));
    return { path, file: normalizePath(relative(root, path)) };
  };
  const deckSource = new DeckSource(entry, config, () => publicDir);

  const presenterEnabled = (): boolean =>
    !isBuild || (options.presenter ?? config.presenter ?? false);
  const pagePath = (page: Page): string =>
    normalizePath(join(root, page === 'audience' ? AUDIENCE_PAGE : PRESENTER_PAGE));
  /**
   * The pages by the input ids set in the `config` hook. Vite resolves the root to its real
   * path after that hook, so an input id can differ from the page path under the final root.
   */
  const inputPages = new Map<string, Page>();
  const pageOf = (id: string): Page | null => {
    if (id === pagePath('audience')) {
      return 'audience';
    }
    return presenterEnabled() && id === pagePath('presenter') ? 'presenter' : null;
  };
  const devWarn = (message: string): void => {
    logger?.warn(message);
  };

  /** The page options: the icon of the public directory when it holds one. */
  const pageOptions = (): PageOptions =>
    publicDir !== null && existsSync(join(publicDir, PUBLIC_ICON)) ? { icon: PUBLIC_ICON } : {};

  async function pageHtml(page: Page, warn: (message: string) => void): Promise<string> {
    const { deck } = await deckSource.current(warn);
    return page === 'audience'
      ? audienceHtml(deck, pageOptions())
      : presenterHtml(deck, pageOptions());
  }

  /**
   * The page HTML in development. A deck that does not compile gets a page with the file name
   * as its title, whose entry module then shows the compile error.
   */
  async function devPageHtml(page: Page): Promise<string> {
    try {
      return await pageHtml(page, devWarn);
    } catch {
      const fallback = { title: entry().file, lang: config.lang ?? preset.options.lang };
      return page === 'audience'
        ? audienceHtml(fallback, pageOptions())
        : presenterHtml(fallback, pageOptions());
    }
  }

  /**
   * Answers the pages below the public base, and redirects `presenter` without its trailing
   * slash to the presenter page with the same query. Vite's middleware that takes the base off
   * the URL runs after this one, so this one reads the URL with the base.
   */
  function serveDevPages(server: ViteDevServer): void {
    server.middlewares.use((request, response, next) => {
      const url = request.url ?? '';
      const path = requestPath(url);
      // The query with its `?`, or the empty string.
      const query = url.slice(path.length);
      const { base } = server.config;
      const below = pathBelowBase(path, base);
      if (below === null) {
        next();
        return;
      }
      if (below === PRESENTER_WITHOUT_SLASH) {
        response.statusCode = HTTP_FOUND;
        response.setHeader('Location', `${base}${PRESENTER_DIRECTORY}/${query}`);
        response.end();
        return;
      }
      const page = DEV_PAGES[below];
      if (page === undefined) {
        next();
        return;
      }
      devPageHtml(page)
        .then((html) => server.transformIndexHtml(`${below}${query}`, html, request.originalUrl))
        .then((html) => {
          response.statusCode = HTTP_OK;
          response.setHeader('Content-Type', HTML_CONTENT_TYPE);
          response.end(html);
        })
        .catch(next);
    });
  }

  /** The code of each virtual module. */
  const moduleCode: Readonly<
    Record<VirtualModule, (warn: (message: string) => void) => Promise<string>>
  > = {
    deck: async (warn) => deckModule(await deckSource.current(warn)),
    notes: async (warn) => {
      // Nothing imports the notes without the presenter; the check keeps them out regardless.
      if (!presenterEnabled()) {
        throw new Error(NOTES_LEFT_OUT);
      }
      return notesModule(await deckSource.current(warn));
    },
    theme: async () => themeModule(preset),
    audience: async () => audienceModule(entryOptions),
    presenter: async () => presenterModule(entryOptions),
  };

  const plugin: Plugin = {
    name: PLUGIN_NAME,
    enforce: 'pre',

    config(userConfig, env) {
      isBuild = env.command === 'build';
      root = normalizePath(resolve(userConfig.root ?? process.cwd()));
      const pages: readonly Page[] = presenterEnabled() ? ['audience', 'presenter'] : ['audience'];
      inputPages.clear();
      for (const page of pages) {
        inputPages.set(pagePath(page), page);
      }
      const input = Object.fromEntries(
        [...inputPages].map(([path, page]) => [INPUT_NAMES[page], path]),
      );
      return {
        ...(userConfig.base === undefined ? { base: DEFAULT_BASE } : {}),
        appType: 'mpa',
        ...(isBuild ? { build: { rolldownOptions: { input } } } : {}),
      };
    },

    configResolved(resolved) {
      root = normalizePath(resolved.root);
      isBuild = resolved.command === 'build';
      ({ logger } = resolved);
      // Vite resolves `publicDir: false` to the empty string.
      publicDir = resolved.publicDir === '' ? null : resolved.publicDir;
    },

    async buildStart() {
      if (!isBuild) {
        return;
      }
      this.addWatchFile(entry().path);
      await deckSource.compileEntry((message) => {
        this.warn(message);
      });
    },

    configureServer(server) {
      server.watcher.add(entry().path);
      serveDevPages(server);
    },

    resolveId(id) {
      const page = inputPages.get(id) ?? pageOf(id);
      if (page !== null) {
        return pagePath(page);
      }
      const name = virtualModuleOf(id);
      return name === null ? null : RESOLVED_IDS[name];
    },

    async load(id) {
      const warn = isBuild
        ? (message: string) => {
            this.warn(message);
          }
        : devWarn;
      const page = pageOf(id);
      if (page !== null) {
        return pageHtml(page, warn);
      }
      const name = resolvedModuleOf(id);
      return name === null ? null : moduleCode[name](warn);
    },

    async handleHotUpdate({ file, read, server }) {
      const { path } = entry();
      if (normalizePath(file) !== path) {
        return undefined;
      }
      try {
        await deckSource.compile(read, (message) => {
          server.config.logger.warn(message);
        });
      } catch (error) {
        const message = errorMessage(error);
        server.config.logger.error(message);
        server.ws.send({
          type: 'error',
          err: { message, stack: '', plugin: PLUGIN_NAME, id: path },
        });
        return [];
      }
      return invalidateDeck(server);
    },
  };

  return [plugin];
}
