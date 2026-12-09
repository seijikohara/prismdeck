---
name: prismdeck
description: Writes and edits prismdeck presentation decks. Use when creating, changing or reviewing slides.md or deck.config.ts in a prismdeck project, such as adding slides, steps, speaker notes, code blocks or images, or choosing the layout, effect, accent, glyph, slab, background or variant of a deck.
license: MIT
---

# prismdeck decks

A prismdeck project holds the slides in `slides.md` and the deck settings in `deck.config.ts`. `AGENTS.md` in the project root holds the full author guide.

## Syntax

- The frontmatter at the top of `slides.md` (the headmatter) holds the deck keys and the keys of slide 1.
- A line `---` separates slides. YAML lines right after a separator, up to the next `---`, are the frontmatter of that slide.
- Write the first key line of a slide's frontmatter on the line right after `---`, with no blank line between them. After a blank line, the key lines become body text.
- `---` inside a fenced code block or an HTML comment does not separate slides.
- `***` draws a horizontal rule.
- `<!-- step -->` on a line of its own splits a slide into steps.
- The last HTML comment of a slide holds its speaker notes, in Markdown.
- Quote YAML values that start with `#`: `glyph: '#'`, `accent: '#00f0e0'`.

```text
---
title: Quarterly review
---

# Quarterly review

---
title: Results
slab: Revenue grew **twelve** percent.
glyph: R
---

# Results

Growth came from the new plans.

<!-- step -->

- Plan A: eight percent
- Plan B: four percent

<!--
Pause before the list.
-->

---
layout: end
recap: true
---

# Thank you
```

## Slide keys

| Key      | Values                                            | Default                                     |
| -------- | ------------------------------------------------- | ------------------------------------------- |
| `layout` | `cover`, `default`, `end`                         | `cover` on slide 1, `default` elsewhere     |
| `title`  | string                                            | Text of the first heading, else `Slide <n>` |
| `effect` | `random` or a move id; ignored on an `end` slide  | The deck's `effect`                         |
| `accent` | `'#rrggbb'`, `['#rrggbb', '#rrggbb']`, `spectrum` | Assigned from the preset's colors           |
| `glyph`  | one grapheme, the `monolith` hero                 | none                                        |
| `slab`   | inline Markdown, the `keynote` hero               | none                                        |
| `recap`  | `true`, `false`; link tiles on an `end` slide     | `false`                                     |

Move ids: `particles`, `neon-burn`, `pixel-disintegrate`, `glitch-slit`, `page-curl`, `liquid-ripple`, `scanline-wipe`.

## Deck keys

| Key          | Values                                | Default                    | Where                        |
| ------------ | ------------------------------------- | -------------------------- | ---------------------------- |
| `preset`     | `neon`                                | `neon`                     | `deck.config.ts`             |
| `title`      | string                                | Title of slide 1           | `deck.config.ts`, headmatter |
| `lang`       | BCP 47 tag                            | `en`                       | `deck.config.ts`, headmatter |
| `background` | `random`, `aurora`, `nebula`, `bokeh` | `random`                   | `deck.config.ts`, headmatter |
| `effect`     | `random` or a move id                 | `random`                   | `deck.config.ts`, headmatter |
| `effects`    | non-empty list of distinct move ids   | all seven                  | `deck.config.ts`, headmatter |
| `seed`       | integer from 0 to 4294967295          | none: random per page load | `deck.config.ts`, headmatter |
| `space`      | `constellation`, `helix`, `ring`      | `constellation`            | `deck.config.ts`, headmatter |
| `variant`    | `keynote`, `monolith`                 | `keynote`                  | `deck.config.ts`, headmatter |
| `stage`      | `fit`, `fixed`                        | `fit`                      | `deck.config.ts`             |
| `presenter`  | `true`, `false`                       | `false`                    | `deck.config.ts`             |
| `codeTheme`  | Shiki theme name                      | `github-dark`              | `deck.config.ts`             |

Precedence: slide frontmatter, then headmatter, then `deck.config.ts`, then the preset. A slide key in the headmatter applies to slide 1 only.

`background: random` picks one of `aurora`, `nebula` and `bokeh` on each page load. `seed` fixes that background as well as the moves that `effect: random` picks.

## Code and images

- Name the language after a code fence. `{1,3-4}` after it highlights lines; `// [!code ++]`, `// [!code highlight]` and `// [!code focus]` mark single lines.
- Put images next to `slides.md` and use a relative path, such as `./images/chart.png`, or put them in `public/` and use a root path, such as `/logo.png`. The build turns both into URLs that work when the site is served from a sub-path.
- A relative image path that names no file stops the build. A root path that names no file in `public/` stays as written, and the build warns about it.
- The canvas does not draw images or iframes from another origin, CSS `url()` references, or SVG `<use>` and `<pattern>`. The build warns about each of them.

## Checklist

1. `npm run build`, or the same script of the project's package manager, passes.
2. The build prints no warning.
3. Every speaker note is in the last HTML comment of its slide.
4. Horizontal rules use `***`, never `---`.
5. Every key is one of the keys above; an unknown key fails the build.
6. Every image is a local file.
