import { cssRules, customProperties, readStyle } from './css-rules.ts';

/** The runtime style sheets. */
const STYLE_SHEETS = ['tokens.css', 'base.css', 'layouts.css', 'static.css'];

/** Selectors of the elements on which the slide DOM sets --acc-a and --acc-b inline. */
const ACCENT_HOLDERS = ['.page', '.recap-tile'];

const ACCENT_REFERENCE = /var\(--acc-[ab]\)/;

/*
 * A custom property resolves its var() references on the element that declares it, and its
 * descendants inherit the resolved value. This test guarantees that every custom property
 * built from the accents is declared on an element that holds its own accents, so no element
 * inherits a gradient built from another element's accents (for example the :root defaults).
 */
test('custom properties built from the accents are declared on the elements that hold them', () => {
  const declarations = STYLE_SHEETS.flatMap((sheet) =>
    cssRules(readStyle(sheet)).flatMap((rule) =>
      [...customProperties(rule.declarations)]
        .filter(([, value]) => ACCENT_REFERENCE.test(value))
        .map(([name]) => ({ sheet, selector: rule.selector, name })),
    ),
  );
  // The check must see real declarations, or it passes on empty style sheets.
  expect(declarations.length).toBeGreaterThan(0);
  const misplaced = declarations.filter(({ selector }) =>
    selector
      .split(',')
      .some((part) => !ACCENT_HOLDERS.some((holder) => part.trim().startsWith(holder))),
  );
  expect(misplaced).toEqual([]);
});
