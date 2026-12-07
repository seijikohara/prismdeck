import { cssRules, readStyle } from './css-rules.ts';

/** The general cover text rules, which list `p` among their element selectors. */
const GENERAL_COVER_TEXT_PREFIX = '.cover-title :is(p';

/*
 * `.cover-title :is(p, ...)` has the specificity of a class plus an element, which outranks the
 * single-class `.wordmark` rule and would shrink the wordmark (a `<p class="wordmark">`) to the
 * body size of the cover text. The general rule must not match the wordmark, in the base sheet
 * and in the narrow-stage override.
 */
test('the general cover text rules do not match the wordmark, so its own size wins', () => {
  const rules = cssRules(readStyle('layouts.css')).filter((rule) =>
    rule.selector.startsWith(GENERAL_COVER_TEXT_PREFIX),
  );
  // One rule in the base sheet and one in the narrow-stage media query.
  expect(rules.length).toBeGreaterThanOrEqual(2);
  for (const rule of rules) {
    expect(rule.selector).toContain('p:not(.wordmark)');
  }
});

test('the wordmark rule keeps its own font size', () => {
  const rule = cssRules(readStyle('layouts.css')).find((r) => r.selector === '.wordmark');
  expect(rule?.declarations).toMatch(/font-size:\s*calc\(var\(--u\)\s*\*\s*10\.4\)/);
});
