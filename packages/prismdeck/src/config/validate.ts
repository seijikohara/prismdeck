import {
  BACKGROUND_IDS,
  PAGE_MOVE_IDS,
  RANDOM_CHOICE,
  SLIDE_LAYOUTS,
  SPACE_IDS,
  STAGE_MODES,
  VARIANTS,
} from '../deck-data.ts';
import { isRecord } from '../shared.ts';
import type { DeckKeys, PrismdeckConfig, SlideKeys } from './define.ts';
import { PRESET_IDS } from './presets.ts';
import { suggestKey } from './suggest.ts';

/** One problem found in a configuration source. */
export interface ConfigIssue {
  /** Where the value came from, such as `deck.config.ts` or `slides.md headmatter`. */
  readonly source: string;
  /** The key path, such as `effects[1]`; empty for the source as a whole. */
  readonly path: string;
  readonly message: string;
}

/** The valid part of a checked value and the issues found in the rest. */
export interface Checked<T> {
  readonly value: T;
  readonly issues: readonly ConfigIssue[];
}

function formatIssue(issue: ConfigIssue): string {
  return issue.path === ''
    ? `${issue.source} ${issue.message}`
    : `${issue.source}: ${issue.path}: ${issue.message}`;
}

/** Thrown with every issue of a configuration; the message lists one issue per line. */
export class ConfigError extends Error {
  readonly issues: readonly ConfigIssue[];

  constructor(issues: readonly ConfigIssue[]) {
    super(issues.map(formatIssue).join('\n'));
    this.name = 'ConfigError';
    this.issues = issues;
  }
}

/** The configuration file, as the source of its issues and in messages. */
export const CONFIG_FILE = 'deck.config.ts';
const NOT_A_CONFIG_OBJECT = 'must export an object made with defineConfig()';
/** The largest seed: the seed is an unsigned 32-bit integer. */
const MAX_SEED = 2 ** 32 - 1;
const COLOR_PATTERN = /^#[0-9a-f]{6}$/i;
const SPECTRUM_ACCENT = 'spectrum';
const ACCENT_PAIR_LENGTH = 2;

/**
 * An object with one entry for each key of `Key`. The compiler reports an object literal of this
 * type that lacks a key or holds a key outside `Key`.
 */
export type KeyTable<Key extends string, Value> = { readonly [Entry in Key]: Value };

/** The keys that `deck.config.ts`, the `slides.md` headmatter or a slide's frontmatter accepts. */
export type CheckedKey = keyof PrismdeckConfig | keyof DeckKeys | keyof SlideKeys;

/** The keys that `deck.config.ts` accepts and the `slides.md` headmatter does not. */
export type ConfigOnlyKey = Exclude<keyof PrismdeckConfig, keyof DeckKeys>;

/** Keys valid in `deck.config.ts` only, because the CLI needs them before it compiles `slides.md`. */
const CONFIG_ONLY_KEYS: readonly string[] = Object.keys({
  preset: true,
  stage: true,
  presenter: true,
  codeTheme: true,
} satisfies KeyTable<ConfigOnlyKey, true>);
const DECK_KEYS: readonly string[] = Object.keys({
  title: true,
  lang: true,
  background: true,
  effect: true,
  effects: true,
  seed: true,
  space: true,
  variant: true,
} satisfies KeyTable<keyof DeckKeys, true>);
const SLIDE_KEYS: readonly string[] = Object.keys({
  layout: true,
  title: true,
  effect: true,
  accent: true,
  glyph: true,
  slab: true,
  recap: true,
} satisfies KeyTable<keyof SlideKeys, true>);
const CONFIG_KEYS: readonly string[] = [...CONFIG_ONLY_KEYS, ...DECK_KEYS];
const HEADMATTER_KEYS: readonly string[] = [...new Set([...DECK_KEYS, ...SLIDE_KEYS])];

const EFFECT_CHOICES: readonly string[] = [RANDOM_CHOICE, ...PAGE_MOVE_IDS];
const BACKGROUND_CHOICES: readonly string[] = [RANDOM_CHOICE, ...BACKGROUND_IDS];

const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

type Report = (path: string, message: string) => void;

/** Checks one value at `path`, reports each problem, and returns whether the value is valid. */
type Check = (value: unknown, path: string, report: Report) => boolean;

/** Describes a received value in an issue message. */
function describe(value: unknown): string {
  if (typeof value === 'string') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return value.length === 0 ? 'an empty array' : 'an array';
  }
  if (
    value === null ||
    value === undefined ||
    typeof value === 'number' ||
    typeof value === 'bigint' ||
    typeof value === 'boolean'
  ) {
    return String(value);
  }
  if (typeof value === 'function') {
    return 'a function';
  }
  return typeof value === 'symbol' ? 'a symbol' : 'an object';
}

/** Ends the issue message of a text key that received a number or a boolean. */
const QUOTE_HINT = '; quote the value to make it text';

/**
 * `QUOTE_HINT` when `value` is a number or a boolean, else empty. YAML reads an unquoted
 * `7` or `true` as a number or a boolean, so a text key such as `glyph: 7` needs quotes.
 */
function quoteHint(value: unknown): string {
  return typeof value === 'number' || typeof value === 'boolean' ? QUOTE_HINT : '';
}

function oneOf(choices: readonly string[]): Check {
  const expected = choices.map((choice) => JSON.stringify(choice)).join(', ');
  return (value, path, report) => {
    if (typeof value === 'string' && choices.includes(value)) {
      return true;
    }
    report(path, `expected one of ${expected}, received ${describe(value)}`);
    return false;
  };
}

const checkBoolean: Check = (value, path, report) => {
  if (typeof value === 'boolean') {
    return true;
  }
  report(path, `expected a boolean, received ${describe(value)}`);
  return false;
};

const checkText: Check = (value, path, report) => {
  if (typeof value === 'string' && value.trim() !== '') {
    return true;
  }
  report(path, `expected a non-empty string, received ${describe(value)}${quoteHint(value)}`);
  return false;
};

const checkLang: Check = (value, path, report) => {
  if (typeof value === 'string') {
    try {
      Intl.getCanonicalLocales(value);
      return true;
    } catch {
      // A RangeError means the string is not a well-formed language tag.
    }
  }
  report(path, `expected a BCP 47 language tag, received ${describe(value)}`);
  return false;
};

const checkSeed: Check = (value, path, report) => {
  if (Number.isInteger(value) && Number(value) >= 0 && Number(value) <= MAX_SEED) {
    return true;
  }
  report(path, `expected an integer from 0 to ${MAX_SEED}, received ${describe(value)}`);
  return false;
};

const checkMove = oneOf(PAGE_MOVE_IDS);

const checkEffects: Check = (value, path, report) => {
  if (!Array.isArray(value) || value.length === 0) {
    report(path, `expected a non-empty array of distinct move ids, received ${describe(value)}`);
    return false;
  }
  const seen = new Set<unknown>();
  let valid = true;
  value.forEach((move: unknown, index) => {
    const itemPath = `${path}[${index}]`;
    if (!checkMove(move, itemPath, report)) {
      valid = false;
    } else if (seen.has(move)) {
      report(itemPath, `duplicate move ${describe(move)}`);
      valid = false;
    }
    seen.add(move);
  });
  return valid;
};

function isColor(value: unknown): boolean {
  return typeof value === 'string' && COLOR_PATTERN.test(value);
}

const checkAccent: Check = (value, path, report) => {
  const valid =
    value === SPECTRUM_ACCENT ||
    isColor(value) ||
    (Array.isArray(value) && value.length === ACCENT_PAIR_LENGTH && value.every(isColor));
  if (!valid) {
    report(
      path,
      `expected "#rrggbb", a pair ["#rrggbb", "#rrggbb"] or "spectrum", received ${describe(value)}`,
    );
  }
  return valid;
};

const checkGlyph: Check = (value, path, report) => {
  if (
    typeof value === 'string' &&
    value.trim() !== '' &&
    [...graphemes.segment(value)].length === 1
  ) {
    return true;
  }
  report(path, `expected one grapheme, received ${describe(value)}${quoteHint(value)}`);
  return false;
};

/** The check of every key, whichever source the key is valid in. */
const CHECKS: KeyTable<CheckedKey, Check> = {
  preset: oneOf(PRESET_IDS),
  title: checkText,
  lang: checkLang,
  background: oneOf(BACKGROUND_CHOICES),
  effect: oneOf(EFFECT_CHOICES),
  effects: checkEffects,
  seed: checkSeed,
  space: oneOf(SPACE_IDS),
  variant: oneOf(VARIANTS),
  stage: oneOf(STAGE_MODES),
  presenter: checkBoolean,
  codeTheme: checkText,
  layout: oneOf(SLIDE_LAYOUTS),
  accent: checkAccent,
  glyph: checkGlyph,
  slab: checkText,
  recap: checkBoolean,
};
/** {@link CHECKS} looked up by a key that the source holds, which can be any string. */
const CHECK_OF_KEY: Readonly<Record<string, Check>> = CHECKS;

interface Scope {
  /** The keys valid in the source. */
  readonly known: readonly string[];
  /** The message for a key that is valid in another source, else `null`. */
  readonly misplaced: (key: string) => string | null;
}

const CONFIG_SCOPE: Scope = {
  known: CONFIG_KEYS,
  misplaced: (key) =>
    SLIDE_KEYS.includes(key) ? `"${key}" is valid in slides.md frontmatter only` : null,
};

function configOnly(key: string): string | null {
  return CONFIG_ONLY_KEYS.includes(key) ? `"${key}" is valid in ${CONFIG_FILE} only` : null;
}

const HEADMATTER_SCOPE: Scope = {
  known: HEADMATTER_KEYS,
  misplaced: configOnly,
};

const SLIDE_SCOPE: Scope = {
  known: SLIDE_KEYS,
  misplaced: (key) =>
    DECK_KEYS.includes(key)
      ? `"${key}" is valid in the headmatter and ${CONFIG_FILE} only`
      : configOnly(key),
};

/** Checks every key of `value` against `scope` and keeps the valid entries. */
function checkKeys(
  value: Readonly<Record<string, unknown>>,
  source: string,
  scope: Scope,
): Checked<Readonly<Record<string, unknown>>> {
  const issues: ConfigIssue[] = [];
  const report: Report = (path, message) => {
    issues.push({ source, path, message });
  };
  const valid: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value)) {
    // An explicit `undefined` in a TypeScript config means the key is absent.
    if (entry === undefined) {
      continue;
    }
    const check = scope.known.includes(key) ? CHECK_OF_KEY[key] : undefined;
    if (check !== undefined) {
      if (check(entry, key, report)) {
        valid[key] = Array.isArray(entry) ? [...entry] : entry;
      }
      continue;
    }
    const misplaced = scope.misplaced(key);
    if (misplaced !== null) {
      report(key, misplaced);
      continue;
    }
    const suggestion = suggestKey(key, scope.known);
    report(
      key,
      suggestion === null
        ? `unknown key "${key}"`
        : `unknown key "${key}"; did you mean "${suggestion}"?`,
    );
  }
  return { value: valid, issues };
}

function pick(
  value: Readonly<Record<string, unknown>>,
  keys: readonly string[],
): Record<string, unknown> {
  return Object.fromEntries(Object.entries(value).filter(([key]) => keys.includes(key)));
}

/**
 * Validates the default export of `deck.config.ts`. Collects every issue,
 * then throws one `ConfigError`; returns the config when it has no issue.
 */
export function validateConfig(value: unknown, source: string): PrismdeckConfig {
  if (!isRecord(value)) {
    throw new ConfigError([{ source, path: '', message: NOT_A_CONFIG_OBJECT }]);
  }
  const { value: config, issues } = checkKeys(value, source, CONFIG_SCOPE);
  if (issues.length > 0) {
    throw new ConfigError(issues);
  }
  return config;
}

/**
 * Checks the `slides.md` headmatter and splits its valid keys into the deck
 * keys and the keys of slide 1. `title` and `effect` belong to both.
 */
export function checkHeadmatter(
  value: Readonly<Record<string, unknown>>,
  source: string,
): Checked<{ deck: DeckKeys; slide: SlideKeys }> {
  const { value: valid, issues } = checkKeys(value, source, HEADMATTER_SCOPE);
  return {
    value: { deck: pick(valid, DECK_KEYS), slide: pick(valid, SLIDE_KEYS) },
    issues,
  };
}

/** Checks the frontmatter of a slide after the first and keeps its valid keys. */
export function checkSlideKeys(
  value: Readonly<Record<string, unknown>>,
  source: string,
): Checked<SlideKeys> {
  const { value: valid, issues } = checkKeys(value, source, SLIDE_SCOPE);
  return { value: valid, issues };
}
