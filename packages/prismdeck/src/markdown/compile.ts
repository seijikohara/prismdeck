import { createHash } from 'node:crypto';
import { statSync } from 'node:fs';
import { isAbsolute, relative, resolve, sep } from 'node:path';

import type { PrismdeckConfig, SlideKeys } from '../config/define.ts';
import { DEFAULT_PRESET, PRESETS } from '../config/presets.ts';
import { resolveOptions } from '../config/resolve.ts';
import { suggestKey } from '../config/suggest.ts';
import {
  checkHeadmatter,
  checkSlideKeys,
  CONFIG_FILE,
  ConfigError,
  type ConfigIssue,
} from '../config/validate.ts';
import type { DeckData, NotesData, SlideData, SlideLayout } from '../deck-data.ts';
import { assignAccents } from './accents.ts';
import {
  extractAssets,
  findUndrawable,
  MissingImageError,
  type AssetRef,
  type ImageFileCheck,
  type MissingImage,
} from './assets.ts';
import { extractNotes, splitSteps } from './notes.ts';
import {
  CODE_THEMES,
  collectFenceLanguages,
  createMarkdownRenderer,
  firstHeadingText,
  isKnownLanguage,
  type MarkdownRenderer,
} from './render.ts';
import { splitSlides, type RawSlide } from './split.ts';

/** A problem that does not stop the build; the CLI prints it. */
export interface CompileWarning {
  readonly file: string;
  /** The 1-based line that the warning concerns: the slide's first line, or the line it names. */
  readonly line: number;
  readonly message: string;
}

/** The directories that the local image sources of a deck name files in. */
export interface ImageDirectories {
  /** The directory of `slides.md`, which relative image paths resolve against. */
  readonly sourceDir: string;
  /**
   * The directory whose files the site serves at its root, Vite's `publicDir`; null when the
   * site has none.
   */
  readonly publicDir: string | null;
}

/** The input of {@link compileDeck}. */
export interface CompileDeckOptions {
  /** The text of `slides.md`. */
  readonly source: string;
  /** The name of the source in messages, such as `slides.md`. */
  readonly file: string;
  /** The object that `deck.config.ts` default-exports. */
  readonly config: PrismdeckConfig;
  /**
   * The directories of the deck's images. With them, every relative image path must name a
   * file, and a root-relative image path that names a file in `publicDir` becomes an asset
   * import. Without them, the compiler checks no file and leaves root-relative paths as
   * written.
   */
  readonly imageDirectories?: ImageDirectories;
}

/** The result of {@link compileDeck}. */
export interface CompiledDeck {
  /** The deck without notes; image URLs hold the placeholders of `assets`. */
  readonly deck: DeckData;
  /** The speaker notes; image URLs hold the placeholders of `notesAssets`. */
  readonly notes: NotesData;
  /** The images of the deck, which the deck module imports. */
  readonly assets: readonly AssetRef[];
  /**
   * The images of the notes, which the notes module imports; their placeholders are numbered
   * after those of `assets`.
   */
  readonly notesAssets: readonly AssetRef[];
  readonly warnings: readonly CompileWarning[];
}

const SLIDE_ID_LENGTH = 16;
const FIRST_SLIDE_NUMBER = 1;
const END_EFFECT_WARNING =
  'effect is ignored on an end slide; every move into an end slide flies grand-tour';
/**
 * A comment that runs past its line opens only where `<!--` starts the line; one that opens
 * mid-line is neither speaker notes nor, once closed, slide text.
 */
const MIDLINE_COMMENT_WARNING =
  'a comment that opens in the middle of a line and runs past it is not a speaker note; start the comment at the beginning of a line';

/** The first 16 hexadecimal digits of the SHA-256 hash of `source`. */
export function slideId(source: string): string {
  return createHash('sha256').update(source).digest('hex').slice(0, SLIDE_ID_LENGTH);
}

/** A raw slide after notes and steps are split off, with its checked keys. */
interface ParsedSlide {
  readonly raw: RawSlide;
  /** The keys that apply to the slide: its own keys and, for the first slide, the headmatter's. */
  readonly keys: SlideKeys;
  /** The keys that the slide's own frontmatter sets. */
  readonly ownKeys: SlideKeys;
  readonly layout: SlideLayout;
  /** The slide body without the notes. */
  readonly body: string;
  readonly steps: readonly string[];
  readonly notes: string | null;
}

const CODE_THEME_PATH = 'codeTheme';

/**
 * Checks the `codeTheme` of `deck.config.ts` against the themes that Shiki bundles. The check
 * lives here, not in `src/config/`, so that the configuration code does not load Shiki.
 */
function checkCodeTheme(codeTheme: string | undefined): ConfigIssue[] {
  if (codeTheme === undefined || CODE_THEMES.includes(codeTheme)) {
    return [];
  }
  const suggestion = suggestKey(codeTheme, CODE_THEMES);
  const message =
    suggestion === null
      ? `unknown code theme "${codeTheme}"`
      : `unknown code theme "${codeTheme}"; did you mean "${suggestion}"?`;
  return [{ source: CONFIG_FILE, path: CODE_THEME_PATH, message }];
}

function slideSource(file: string, number: number, line: number): string {
  return `${file} slide ${number} (line ${line})`;
}

function defaultLayout(index: number): SlideLayout {
  return index === 0 ? 'cover' : 'default';
}

function parseSlides(
  slides: readonly RawSlide[],
  headmatterSlideKeys: SlideKeys,
  file: string,
  issues: ConfigIssue[],
): ParsedSlide[] {
  return slides.map((raw, index) => {
    // The slide that follows the headmatter carries the headmatter, whose keys `checkHeadmatter`
    // has checked; any other slide has frontmatter of its own.
    const ownFrontmatter = raw.headmatter ? {} : raw.frontmatter;
    const checked = checkSlideKeys(
      ownFrontmatter,
      slideSource(file, index + FIRST_SLIDE_NUMBER, raw.line),
    );
    issues.push(...checked.issues);
    // The headmatter's slide keys apply to the first slide; its own keys take precedence.
    const keys: SlideKeys =
      index === 0 ? { ...headmatterSlideKeys, ...checked.value } : checked.value;
    const { body, notes } = extractNotes(raw.body);
    const layout = keys.layout ?? defaultLayout(index);
    return { raw, keys, ownKeys: checked.value, layout, body, steps: splitSteps(body), notes };
  });
}

function slideTitle(slide: ParsedSlide, index: number): string {
  return slide.keys.title ?? firstHeadingText(slide.body) ?? `Slide ${index + FIRST_SLIDE_NUMBER}`;
}

/** Whether `path` names a file; false for a directory or a path that does not exist. */
function isFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

const PARENT_DIRECTORY = '..';

/** Whether `path` lies inside `directory`. */
export function isInside(directory: string, path: string): boolean {
  const fromDirectory = relative(directory, path);
  return (
    fromDirectory !== '' &&
    fromDirectory !== PARENT_DIRECTORY &&
    !fromDirectory.startsWith(`${PARENT_DIRECTORY}${sep}`) &&
    !isAbsolute(fromDirectory)
  );
}

/** The file check of the images of a deck in `directories`. */
function imageFileCheck(directories: ImageDirectories): ImageFileCheck {
  const { sourceDir, publicDir } = directories;
  return {
    relative: (path) => isFile(resolve(sourceDir, path)),
    public: (path) => {
      if (publicDir === null) {
        return false;
      }
      // The path starts at the site root, which is the public directory.
      const file = resolve(publicDir, `.${path}`);
      return isInside(publicDir, file) && isFile(file);
    },
  };
}

/** Where {@link renderWithAssets} collects the images and the problems of a deck. */
interface AssetCollector {
  readonly file: string;
  readonly files: ImageFileCheck | undefined;
  readonly assets: AssetRef[];
  readonly missing: MissingImage[];
  readonly warnings: CompileWarning[];
}

/**
 * Moves the local image URLs of `html`, rendered for the slide at `line`, into the assets of
 * `collector`, and records the images that name no file.
 */
function renderWithAssets(html: string, line: number, collector: AssetCollector): string {
  const { file, assets } = collector;
  const extracted = extractAssets(html, assets.length, collector.files);
  assets.push(...extracted.assets);
  collector.missing.push(...extracted.missing.map((path) => ({ file, line, path })));
  collector.warnings.push(
    ...extracted.unresolved.map((path) => ({
      file,
      line,
      message: `the image "${path}" names no file in the public directory; its root-relative URL stays as written`,
    })),
  );
  return extracted.html;
}

function unknownLanguageWarnings(slides: readonly ParsedSlide[], file: string): CompileWarning[] {
  const warned = new Set<string>();
  const warnings: CompileWarning[] = [];
  for (const slide of slides) {
    for (const lang of collectFenceLanguages([...slide.steps, slide.notes ?? ''])) {
      if (!isKnownLanguage(lang) && !warned.has(lang)) {
        warned.add(lang);
        warnings.push({
          file,
          line: slide.raw.line,
          message: `the code language "${lang}" is unknown; its code renders as plain text`,
        });
      }
    }
  }
  return warnings;
}

async function createRenderer(
  slides: readonly ParsedSlide[],
  codeTheme: string,
): Promise<MarkdownRenderer> {
  const markdown = slides.flatMap((slide) => [...slide.steps, slide.notes ?? '']);
  return createMarkdownRenderer({ codeTheme, langs: collectFenceLanguages(markdown) });
}

/**
 * Compiles a `slides.md` source into the deck, the notes, the image assets of each and the
 * warnings (spec §5.1). Values follow the precedence slide frontmatter > headmatter >
 * `deck.config.ts` > preset. The deck title falls back to the title of slide 1.
 *
 * @throws {ConfigError} with the issues of the headmatter, of every slide, and of a `codeTheme`
 * that Shiki does not bundle.
 * @throws {SlidesSyntaxError} for a source that cannot be split into slides.
 * @throws {MissingImageError} with every relative image path of the slides and the notes that
 * names no file, when `imageDirectories` is given.
 */
export async function compileDeck(input: CompileDeckOptions): Promise<CompiledDeck> {
  const { source, file, config } = input;
  const { headmatter, slides: rawSlides } = splitSlides(source, file);

  const issues: ConfigIssue[] = checkCodeTheme(config.codeTheme);
  const checkedHeadmatter = checkHeadmatter(headmatter, `${file} headmatter`);
  issues.push(...checkedHeadmatter.issues);
  const slides = parseSlides(rawSlides, checkedHeadmatter.value.slide, file, issues);
  if (issues.length > 0) {
    throw new ConfigError(issues);
  }

  const options = resolveOptions(config, checkedHeadmatter.value.deck);
  const spectrum = PRESETS[config.preset ?? DEFAULT_PRESET].colors.spectrum;
  const accents = assignAccents(
    slides.map(({ layout, keys }) =>
      keys.accent === undefined ? { layout } : { layout, accent: keys.accent },
    ),
    spectrum,
  );
  const renderer = await createRenderer(slides, options.codeTheme);

  const warnings: CompileWarning[] = [];
  const collector: AssetCollector = {
    file,
    files:
      input.imageDirectories === undefined ? undefined : imageFileCheck(input.imageDirectories),
    assets: [],
    missing: [],
    warnings,
  };
  const slideData = slides.map((slide, index): SlideData => {
    const { layout } = slide;
    const { line } = slide.raw;
    const assigned = accents[index];
    if (assigned === undefined) {
      throw new Error(`no accent was assigned to slide ${index + FIRST_SLIDE_NUMBER}`);
    }
    // A deck-wide `effect` in the headmatter also reaches slide 1; only an `effect` of the
    // slide's own frontmatter is a mistake on an end slide.
    if (layout === 'end' && slide.ownKeys.effect !== undefined) {
      warnings.push({ file, line, message: END_EFFECT_WARNING });
    }
    for (const strayLine of slide.raw.strayCommentLines) {
      warnings.push({ file, line: strayLine, message: MIDLINE_COMMENT_WARNING });
    }
    const effect = layout === 'end' ? options.effect : (slide.keys.effect ?? options.effect);
    const steps = slide.steps.map((step) =>
      renderWithAssets(renderer.renderBlock(step), line, collector),
    );
    const slab = slide.keys.slab;
    for (const finding of steps.flatMap(findUndrawable)) {
      warnings.push({ file, line, message: `HTML in Canvas does not draw ${finding}` });
    }
    return {
      id: slideId(slide.raw.source),
      index,
      layout,
      title: slideTitle(slide, index),
      effect,
      accent: assigned.accent,
      spectrum: assigned.spectrum,
      glyph: slide.keys.glyph ?? null,
      slabHtml:
        slab === undefined ? null : renderWithAssets(renderer.renderInline(slab), line, collector),
      recap: slide.keys.recap ?? false,
      steps,
    };
  });

  // The notes are rendered after every slide, so the images of the notes follow those of the
  // deck in `collector.assets`.
  const deckAssetCount = collector.assets.length;
  const notes: NotesData = {
    notes: slides.map((slide) =>
      slide.notes === null
        ? null
        : renderWithAssets(renderer.renderBlock(slide.notes), slide.raw.line, collector),
    ),
  };

  if (collector.missing.length > 0) {
    // A stable sort keeps the images of each slide in the order they were found.
    throw new MissingImageError(
      collector.missing.toSorted((left, right) => left.line - right.line),
    );
  }

  const deck: DeckData = {
    title: options.title ?? slideData[0]?.title ?? `Slide ${FIRST_SLIDE_NUMBER}`,
    lang: options.lang,
    settings: {
      background: options.background,
      effect: options.effect,
      effects: options.effects,
      seed: options.seed,
      space: options.space,
      variant: options.variant,
      stage: options.stage,
    },
    slides: slideData,
  };
  // A stable sort keeps the warnings of each slide in the order they were found.
  const sortedWarnings = [...unknownLanguageWarnings(slides, file), ...warnings].toSorted(
    (left, right) => left.line - right.line,
  );
  return {
    deck,
    notes,
    assets: collector.assets.slice(0, deckAssetCount),
    notesAssets: collector.assets.slice(deckAssetCount),
    warnings: sortedWarnings,
  };
}
