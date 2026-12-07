---
title: Launching Example Notes
lang: en
background: aurora
---

# Launching Example Notes

A launch plan for a fictional note-taking app

---
title: The problem
glyph: 記
---

# Notes scatter across tools

Ideas land in chat threads, documents and paper. Few of them come back when they matter.

---
title: The promise
slab: One place for every **note**.
---

# Capture once, find later

Example Notes keeps every note in one searchable place, on every device.

---
title: Launch timeline
---

# Three weeks to launch

Each week ends with a review of the open issues.

<!-- step -->

- Week 1: private beta with 50 teams
- Week 2: fixes for the ten most reported beta issues

<!-- step -->

- Week 3: public launch and the first update

<!--
Before the last step, ask which week carries the most risk.
-->

---
title: Under the hood
---

# Sync in a few lines

<img src="./images/grid.svg" alt="Four synced notes in a grid" width="160" height="160"> <img src="/logo.svg" alt="The Example Notes logo" width="160" height="160">

```ts {2-3}
export async function sync(notes: readonly Note[]): Promise<void> {
  const changed = notes.filter((note) => note.dirty);
  await upload(changed);
}
```

---
layout: end
recap: true
---

# Thank you
