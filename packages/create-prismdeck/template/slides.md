---
title: My prismdeck
lang: en
layout: cover
---

# My prismdeck

Slides written in Markdown, shown in a space you fly through

---
title: Write in Markdown
glyph: '#'
slab: One file, **slides.md**, holds the whole deck.
---

# Write in Markdown

A line of three dashes starts a new slide. The lines right after it can hold the keys of the slide.

***

Three asterisks draw a horizontal rule.

---
title: Reveal in steps
effect: page-curl
accent: '#00f0e0'
---

# Reveal in steps

A step marker on a line of its own splits a slide into steps.

<!-- step -->

- The first step shows the heading and the text above
- The next key press shows this list

<!--
The last HTML comment of a slide holds its speaker notes. The presenter screen shows them.
-->

---
title: Show code
---

# Highlight the lines that matter

```ts {4}
import { defineConfig } from 'prismdeck';

export default defineConfig({
  background: 'nebula',
});
```

---
layout: end
recap: true
---

# Thank you
