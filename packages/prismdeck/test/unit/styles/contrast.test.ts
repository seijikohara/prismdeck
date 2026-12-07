import { PRESETS } from '../../../src/config/presets.ts';
import { contrastOnLuminance } from '../../../src/runtime/stage/color.ts';
import { cssRules, readStyle } from './css-rules.ts';

/** The brightest background pixel behind the slide text (BACKGROUND_MAX_LUMINANCE). */
const BACKGROUND_MAX_LUMINANCE = 0.02;
/** WCAG 2 AA contrast for body text. */
const AA_CONTRAST = 4.5;

const LAYOUTS_CSS = readStyle('layouts.css');

/** Class names of the slide elements that hold body text: step content and the slab text. */
const BODY_TEXT_CLASSES = ['.hero-text', '.body-content', '.cover-title', '.slab-text'];
const BODY_TEXT_COLORS = new Set(['var(--text)', 'var(--text-2)']);

/** The values of the `color` declarations in `declarations`. */
function colorValues(declarations: string): string[] {
  return [...declarations.matchAll(/(?:^|[;\s])color\s*:\s*([^;]+)/g)].map((match) =>
    (match[1] ?? '').trim(),
  );
}

test('text tokens keep 4.5:1 against a background pixel at the luminance cap', () => {
  const { text, text2, text3 } = PRESETS.neon.colors;
  for (const token of [text, text2, text3]) {
    expect(contrastOnLuminance(token, BACKGROUND_MAX_LUMINANCE)).toBeGreaterThanOrEqual(
      AA_CONTRAST,
    );
  }
  expect(contrastOnLuminance(text3, BACKGROUND_MAX_LUMINANCE)).toBeCloseTo(4.6, 1);
  expect(contrastOnLuminance(text2, BACKGROUND_MAX_LUMINANCE)).toBeCloseTo(5.8, 1);
  expect(contrastOnLuminance(text, BACKGROUND_MAX_LUMINANCE)).toBeCloseTo(13.8, 1);
});

test('body text rules use --text or --text-2 only', () => {
  const bodyRules = cssRules(LAYOUTS_CSS).filter((rule) =>
    BODY_TEXT_CLASSES.some((name) => rule.selector.includes(name)),
  );
  const colors = bodyRules.flatMap((rule) =>
    colorValues(rule.declarations).map((value) => ({ selector: rule.selector, value })),
  );
  // The check must see real declarations, or it passes on an empty file.
  expect(colors.length).toBeGreaterThan(0);
  const others = colors.filter(({ value }) => !BODY_TEXT_COLORS.has(value));
  expect(others).toEqual([]);
});
