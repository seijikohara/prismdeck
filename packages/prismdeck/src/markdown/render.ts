import { fromHighlighter } from '@shikijs/markdown-it/core';
import {
  transformerMetaHighlight,
  transformerNotationDiff,
  transformerNotationFocus,
  transformerNotationHighlight,
} from '@shikijs/transformers';
import MarkdownIt from 'markdown-it';
import {
  bundledLanguages,
  bundledThemes,
  createHighlighter,
  type BundledLanguage,
  type Highlighter,
} from 'shiki';
import { isSpecialLang, type SpecialLanguage } from 'shiki/core';

/** Renders slide Markdown to HTML. */
export interface MarkdownRenderer {
  /** Renders block Markdown, such as a step or a note. */
  renderBlock(markdown: string): string;
  /** Renders inline Markdown, such as a `slab`, without an enclosing paragraph. */
  renderInline(markdown: string): string;
}

/** The fence language that `@shikijs/markdown-it` renders as plain text. */
const NO_LANGUAGE = '';
const INFO_WORD_PATTERN = /\s+/;

/** Authors are trusted (spec §3.6): raw HTML passes through unsanitized; bare URLs stay text. */
const MARKDOWN_OPTIONS = { html: true, linkify: false } as const;

/** Parses Markdown into tokens for the scans that need no highlighting. */
const parser = new MarkdownIt(MARKDOWN_OPTIONS);

/** The names of the code themes that Shiki bundles. */
export const CODE_THEMES: readonly string[] = Object.keys(bundledThemes);

/**
 * One highlighter per code theme for the life of the process. Shiki is meant to be a singleton:
 * each highlighter holds its theme, grammars and regular expression engine, and Shiki warns after
 * every tenth one. The Vite plugin compiles the deck on every update, so a new highlighter per
 * compile would grow without bound. The map holds the promise, so concurrent compiles in one theme
 * share one creation.
 */
const highlighters = new Map<string, Promise<Highlighter>>();

/**
 * Returns the highlighter of `codeTheme`, created on the first call and shared by later calls.
 * It starts with no languages; {@link createMarkdownRenderer} loads the ones a deck uses.
 */
export function sharedHighlighter(codeTheme: string): Promise<Highlighter> {
  const cached = highlighters.get(codeTheme);
  if (cached !== undefined) {
    return cached;
  }
  const created = createHighlighter({ themes: [codeTheme], langs: [] });
  highlighters.set(codeTheme, created);
  // A failed creation leaves no entry, so the next call tries again.
  created.catch(() => {
    highlighters.delete(codeTheme);
  });
  return created;
}

/** Whether Shiki knows `lang`, as a bundled language, an alias, or a plain-text name. */
export function isKnownLanguage(lang: string): lang is BundledLanguage | SpecialLanguage {
  return Object.hasOwn(bundledLanguages, lang) || isSpecialLang(lang);
}

/**
 * Returns the language of each fenced code block in `markdown`, once each, in order of first use.
 * The language is the first word of the fence info; a fence without one has no language.
 */
export function collectFenceLanguages(markdown: readonly string[]): string[] {
  const langs = new Set<string>();
  for (const text of markdown) {
    for (const token of parser.parse(text, {})) {
      const lang = token.type === 'fence' ? token.info.trim().split(INFO_WORD_PATTERN)[0] : '';
      if (lang !== undefined && lang !== '') {
        langs.add(lang);
      }
    }
  }
  return [...langs];
}

/** Returns the plain text of the first heading in `markdown`, or `null` without a non-empty one. */
export function firstHeadingText(markdown: string): string | null {
  const tokens = parser.parse(markdown, {});
  const opening = tokens.findIndex((token) => token.type === 'heading_open');
  const inline = opening === -1 ? undefined : tokens[opening + 1];
  const text = (inline?.children ?? [])
    .filter((child) => child.type === 'text' || child.type === 'code_inline')
    .map((child) => child.content)
    .join('')
    .trim();
  return text === '' ? null : text;
}

/**
 * Creates a renderer that highlights fenced code at build time with Shiki in `codeTheme`, on the
 * highlighter that {@link sharedHighlighter} keeps for that theme, and loads the known languages of
 * `langs` that it lacks. Languages that Shiki does not know are not loaded, and their code renders as
 * plain text, as does a fence without a language. The fence meta `{1,3-4}` highlights lines, and the `// [!code ++]`, `// [!code --]`,
 * `// [!code highlight]` and `// [!code focus]` notations mark lines. `@shikijs/markdown-it` passes
 * the transformers and the fence meta to `codeToHtml`, so they run in this build-time path.
 */
export async function createMarkdownRenderer(options: {
  readonly codeTheme: string;
  readonly langs: readonly string[];
}): Promise<MarkdownRenderer> {
  const highlighter = await sharedHighlighter(options.codeTheme);
  const loadedBefore = new Set(highlighter.getLoadedLanguages());
  const missing = options.langs.filter(isKnownLanguage).filter((lang) => !loadedBefore.has(lang));
  if (missing.length > 0) {
    await highlighter.loadLanguage(...missing);
  }
  const markdown = new MarkdownIt(MARKDOWN_OPTIONS);
  markdown.use(
    fromHighlighter(highlighter, {
      theme: options.codeTheme,
      transformers: [
        transformerMetaHighlight(),
        transformerNotationDiff(),
        transformerNotationHighlight(),
        transformerNotationFocus(),
      ],
    }),
  );
  // The type of the plugin's `fallbackLanguage` option leaves out the plain-text names, so a
  // language that the highlighter has not loaded is passed on as no language, which the plugin
  // renders in its default language, plain text. The set holds every language loaded so far,
  // the ones of earlier renderers on the shared highlighter included.
  const loaded = new Set(highlighter.getLoadedLanguages());
  const { highlight } = markdown.options;
  markdown.options.highlight = (code, lang, attrs) =>
    highlight?.(code, loaded.has(lang) ? lang : NO_LANGUAGE, attrs) ?? '';
  return {
    renderBlock: (text) => markdown.render(text),
    renderInline: (text) => markdown.renderInline(text),
  };
}
