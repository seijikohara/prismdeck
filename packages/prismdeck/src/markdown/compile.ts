import { createHash } from 'node:crypto';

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
import { extractAssets, findUndrawable, type AssetRef } from './assets.ts';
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
  /** The 1-based line of the slide that the warning concerns. */
  readonly line: number;
  readonly message: string;
}

/** The input of {@link compileDeck}. */
export interface CompileDeckOptions {
  /** The text of `slides.md`. */
  readonly source: string;
  /** The name of the source in messages, such as `slides.md`. */
  readonly file: string;
  /** The object that `deck.config.ts` default-exports. */
  readonly config: PrismdeckConfig;
}

/** The result of {@link compileDeck}. */
export interface CompiledDeck {
  /** The deck without notes; image sources hold the placeholders of `assets`. */
  readonly deck: DeckData;
  readonly notes: NotesData;
  readonly assets: readonly AssetRef[];
  readonly warnings: readonly CompileWarning[];
}

const SLIDE_ID_LENGTH = 16;
const FIRST_SLIDE_NUMBER = 1;
const END_EFFECT_WARNING =
  'effect is ignored on an end slide; every move into an end slide flies grand-tour';

/** The first 16 hexadecimal digits of the SHA-256 hash of `source`. */
export function slideId(source: string): string {
  return createHash('sha256').update(source).digest('hex').slice(0, SLIDE_ID_LENGTH);
}

/** A raw slide after notes and steps are split off, with its checked keys. */
interface ParsedSlide {
  readonly raw: RawSlide;
  readonly keys: SlideKeys;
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
  headmatter: Readonly<Record<string, unknown>>,
  headmatterSlideKeys: SlideKeys,
  file: string,
  issues: ConfigIssue[],
): ParsedSlide[] {
  return slides.map((raw, index) => {
    // The slide that follows the headmatter carries the headmatter object itself, whose keys
    // `checkHeadmatter` has checked; any other slide has frontmatter of its own.
    const ownFrontmatter = raw.frontmatter === headmatter ? {} : raw.frontmatter;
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
    return { raw, keys, layout, body, steps: splitSteps(body), notes };
  });
}

function slideTitle(slide: ParsedSlide, index: number): string {
  return slide.keys.title ?? firstHeadingText(slide.body) ?? `Slide ${index + FIRST_SLIDE_NUMBER}`;
}

/** Renders HTML and moves its relative image sources into `assets`. */
function renderWithAssets(html: string, assets: AssetRef[]): string {
  const extracted = extractAssets(html, assets.length);
  assets.push(...extracted.assets);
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
 * Compiles a `slides.md` source into the deck, the notes, the image assets and the warnings
 * (spec §5.1). Values follow the precedence slide frontmatter > headmatter > `deck.config.ts` >
 * preset. The deck title falls back to the title of slide 1.
 *
 * @throws {ConfigError} with the issues of the headmatter, of every slide, and of a `codeTheme`
 * that Shiki does not bundle.
 * @throws {SlidesSyntaxError} for a source that cannot be split into slides.
 */
export async function compileDeck(input: CompileDeckOptions): Promise<CompiledDeck> {
  const { source, file, config } = input;
  const { headmatter, slides: rawSlides } = splitSlides(source, file);

  const issues: ConfigIssue[] = checkCodeTheme(config.codeTheme);
  const checkedHeadmatter = checkHeadmatter(headmatter, `${file} headmatter`);
  issues.push(...checkedHeadmatter.issues);
  const slides = parseSlides(rawSlides, headmatter, checkedHeadmatter.value.slide, file, issues);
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
  const assets: AssetRef[] = [];
  const slideData = slides.map((slide, index): SlideData => {
    const { layout } = slide;
    const assigned = accents[index];
    if (assigned === undefined) {
      throw new Error(`no accent was assigned to slide ${index + FIRST_SLIDE_NUMBER}`);
    }
    if (layout === 'end' && slide.keys.effect !== undefined) {
      warnings.push({ file, line: slide.raw.line, message: END_EFFECT_WARNING });
    }
    const effect = layout === 'end' ? options.effect : (slide.keys.effect ?? options.effect);
    const steps = slide.steps.map((step) => renderWithAssets(renderer.renderBlock(step), assets));
    const slab = slide.keys.slab;
    for (const finding of steps.flatMap(findUndrawable)) {
      warnings.push({
        file,
        line: slide.raw.line,
        message: `HTML in Canvas does not draw ${finding}`,
      });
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
      slabHtml: slab === undefined ? null : renderWithAssets(renderer.renderInline(slab), assets),
      recap: slide.keys.recap ?? false,
      steps,
    };
  });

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
  const notes: NotesData = {
    notes: slides.map((slide) => (slide.notes === null ? null : renderer.renderBlock(slide.notes))),
  };
  // A stable sort keeps the warnings of each slide in the order they were found.
  const sortedWarnings = [...unknownLanguageWarnings(slides, file), ...warnings].toSorted(
    (left, right) => left.line - right.line,
  );
  return { deck, notes, assets, warnings: sortedWarnings };
}
