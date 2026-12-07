# Checkpoint 1: the spatial deck in the browser

Date: 2026-12-07. Build: `pnpm build`, then `pnpm --filter basic preview`, which serves `examples/basic` at `http://localhost:4173/`.

## Setup

| Item            | Value                                                                                                               |
| --------------- | ------------------------------------------------------------------------------------------------------------------- |
| Machine         | Apple Silicon (M2 Pro), external 4K displays, no built-in display attached                                          |
| Browser         | Chrome 158.0.8127.108, headed, driven by Playwright over the Chrome DevTools Protocol                               |
| Window          | 1920×1080 CSS px; viewport 1920×993 CSS px                                                                          |
| Ratio 1         | Native device pixel ratio of the external display; canvas backing store 1920×993                                    |
| Ratio 2         | Forced with `--force-device-scale-factor=2`, not a built-in Retina display; canvas backing store 3840×1986          |
| Deck parameters | `?transition=`, `?freeze=` and `?seed=` from `params.ts`; the example config sets `seed: 2026` for unseeded loads    |

The checks ran by automation with a screenshot for every check. The maintainer confirms each check by eye later.

## Protocol

1. Each scenario loads the deck in a fresh page of one browser session per ratio.
2. Before each scenario, the same session records animation-frame intervals on `about:blank` for 5 s. A baseline with an interval above 20 ms discards the attempt, which repeats up to three times.
3. During moves, the intervals between animation frames count only while the canvas carries `data-transition`, from the last frame at or before the start to the first frame at or after the end.
4. At rest, a PerformanceObserver collects every `prismdeck-gpu-frame` measure over 3 s, 5 s after the deck is ready and before the first key press. `performance.getEntriesByName('prismdeck-gpu-frame')` holds only the latest entry, so the observer supplies the distribution.
5. The scenarios cover six `particles` moves, one move of each of the six screen-space transitions, four step descends, two card flips, four overview enter and leave pairs, and four runs of ten → presses without `?transition=`.

Step 3 of the plan asks for a DevTools Performance trace. The automated run replaces the trace with animation-frame timestamps recorded in the page.

## Measurements

### Main run

Every attempt of the main run passed the baseline except the first attempt at ratio 1 (one interval of 33.6 ms, right after the browser started).

| Ratio | Moves                 | Frames | Median (ms) | p95 (ms) | p99 (ms) | Max (ms) | Intervals above 20 ms |
| ----- | --------------------- | ------ | ----------- | -------- | -------- | -------- | --------------------- |
| 1     | `particles` (8 moves) | 884    | 16.7        | 17.6     | 17.7     | 17.8     | 0                     |
| 1     | All (58 moves)        | 5432   | 16.7        | 17.6     | 17.7     | 84.0     | 1                     |
| 2     | `particles` (8 moves) | 882    | 16.7        | 17.9     | 18.7     | 18.7     | 0                     |
| 2     | All (58 moves)        | 5437   | 16.7        | 18.6     | 18.7     | 33.5     | 1                     |

- Ratio 1: the interval of 84.0 ms is the third frame of the first card flip after the page load. Seven later card flips at ratio 1 and six at ratio 2 stay at or below 18.8 ms.
- Ratio 2: the interval of 33.5 ms falls in a `grand-tour` move.
- Every other move type (the six screen-space transitions, `step-descend`, `card-flip`, `overview-enter`, `overview-leave`, `grand-tour`) stays at or below 17.8 ms at ratio 1 and 18.8 ms at ratio 2, apart from the two intervals above.

| Ratio | GPU frames at rest | Median (ms) | p95 (ms) | p99 (ms) | Max (ms) | Target p95 |
| ----- | ------------------ | ----------- | -------- | -------- | -------- | ---------- |
| 1     | 2703               | 3.15        | 3.67     | 5.18     | 5.96     | 12 ms      |
| 2     | 2704               | 8.13        | 12.98    | 13.50    | 15.40    | 14 ms      |

At ratio 2 the per-scenario GPU p95 at rest ranges from 12.39 ms to 13.30 ms.

### Repeat runs under machine load

Two further sessions per ratio repeated the card flip, the unseeded ten → presses and the `particles` moves. The load averages of the machine were between 6.5 and 10 during these sessions, and 19 attempts were discarded for baseline intervals between 31 ms and 98 ms. The attempts that passed the baseline show:

| Ratio | Session                | Frames | Max (ms) | Intervals above 20 ms | GPU p95 at rest (ms) |
| ----- | ---------------------- | ------ | -------- | --------------------- | -------------------- |
| 1     | Card flip and picker   | 2770   | 249.9    | 21                    | 3.21                 |
| 1     | `particles` (6 moves)  | 662    | 32.2     | 1                     | 3.21                 |
| 2     | Card flip and picker   | 2646   | 83.4     | 10                    | 14.55                |
| 2     | `particles` (12 moves) | 1312   | 101.2    | 4                     | 13.63                |

- The long intervals of these sessions fall in `particles`, `step-descend`, `grand-tour`, `glitch-slit` and `page-curl` moves alike. The blank-page baselines of the same sessions show intervals of the same size, so the runs do not separate the deck's share from the machine's.
- At ratio 2 the per-scenario GPU p95 at rest ranges from 12.78 ms to 15.07 ms; four of seven scenarios exceed 14 ms.

### Targets

| Target                                                  | Ratio 1                            | Ratio 2                                           |
| ------------------------------------------------------- | ---------------------------------- | ------------------------------------------------- |
| No frame interval above 20 ms during a `particles` move | Met in the main run (max 17.8 ms)  | Met in the main run (max 18.7 ms)                 |
| GPU p95 at rest                                         | Met: 3.67 ms (target 12 ms)        | Met in the main run: 12.98 ms (target 14 ms)      |
| Under machine load                                      | `particles` max 32.2 ms            | `particles` max 101.2 ms; GPU p95 up to 15.07 ms |

## Checks

### 1. The cover with the `aurora` background and the header

- Automated: pass at ratios 1 and 2. The deck opens on `#/1` (the cover), and the screenshots show the animated aurora bands behind the cover wordmark. The header shows the wordmark "Launching Example Notes", the slide indicator with six entries and the Keynote and Monolith switch.
- By eye: pending the maintainer.

### 2. `?transition=particles`

- Automated: pass at ratios 1 and 2. Six moves (→ → ← ← → →) end on the expected slides with `data-last-transition` `particles`. Frames frozen at progress 0.25, 0.5 and 0.75 and the screencast frames of one move show the card breaking into particles that fly with the camera and gather into the next card.
- Ends: at ratio 1 the frame at progress 0 matches the rest frame before the move, and the frame at progress 1 matches the rest frame after it, within the frame-to-frame noise of the animated background (no pixel differs by more than 0.1 in luminance). At ratio 2, 0.3% of the pixels differ at both ends, all on glyph edges: the move draws the cards from targets of 1.5 texels per CSS px (`TRANSITION_MAX_PIXEL_RATIO`), so the text softens one step when the move starts and sharpens when it ends. The screencast shows no single-frame change in brightness at either end.
- By eye: pending the maintainer. The maintainer judges whether the sharpness step at ratio 2 reads as a flicker.

### 3. `?transition=` with each of the six screen-space transitions

- Automated: pass at ratios 1 and 2. `neon-burn`, `pixel-disintegrate`, `glitch-slit`, `page-curl`, `liquid-ripple` and `scanline-wipe` each play (frozen frames at progress 0.25, 0.5 and 0.75, and screencast frames of one move) and end on slide 2 with the hash `#/2` and the matching `data-last-transition`. The ends match the rest frames as in check 2.
- By eye: pending the maintainer.

### 4. Ten consecutive → presses without `?transition=`

- Automated: pass at ratios 1 and 2. From the cover, ten → presses reach the end slide after seven moves; the last three presses do nothing. The picker chose four page moves per run, and no choice repeats the previous one:

  | Seed                | Page moves chosen by the picker                                |
  | ------------------- | -------------------------------------------------------------- |
  | `?seed=11`          | `glitch-slit`, `page-curl`, `scanline-wipe`, `particles`       |
  | `?seed=22`          | `page-curl`, `neon-burn`, `glitch-slit`, `pixel-disintegrate`  |
  | `?seed=33`          | `glitch-slit`, `page-curl`, `pixel-disintegrate`, `neon-burn`  |
  | Config `seed: 2026` | `glitch-slit`, `page-curl`, `particles`, `liquid-ripple`       |

- The fixed moves between them (`step-descend` twice on slide 4, `grand-tour` into the end slide, `step-descend` to the recap card) are not picker choices. The sequences match a replay of the picker for the same seeds and are the same at both ratios.
- By eye: pending the maintainer.

### 5. A slide with `<!-- step -->`

- Automated: pass at ratios 1 and 2. On slide 4, → → descend to `#/4/2` and `#/4/3` with `step-descend`, and ← ← return to `#/4/2` and `#/4`.
- By eye: pending the maintainer.

### 6. `L`, `O`, and leaving the overview

- Automated: pass at ratios 1 and 2.
  - `L` on slide 2 flips the card to Monolith (`data-layout="monolith"`, the switch follows) and back. Frames frozen at progress 0.3, 0.6 and 0.9 and the end frames show no mirrored text.
  - `O` on slide 3 shows the overview with all nine step cards (`data-thumbnails="9/9"`: one card each for slides 1, 2, 3 and 5, three for slide 4, the end slide and its recap card).
  - `O` and Escape return to `#/3`. ← from the overview entered on `#/3` leaves to `#/2`; → from the overview entered on `#/2` leaves to `#/3`; the hash follows each time.
- By eye: pending the maintainer.

### 7. The slide text at rest against the slide DOM outside the canvas

- Automated: pass at ratios 1 and 2, for `#/1`, `#/2`, `#/3`, `#/4`, `#/4/3` and `#/5`, in both variants. The run screenshots the canvas at rest, places a clone of the slide DOM in a box of the canvas CSS size at the canvas position, hides the canvas and screenshots again. Inside the text boxes outside `.slab-stage` and `.decor`:
  - Masks thresholded at luminance 0.5 differ in at most 0.13% of the pixels at ratio 1 and 0.08% at ratio 2.
  - The best alignment over shifts of up to 3 device px in each direction is zero in every case: the text is not displaced.
  - The mean luminance gradient of the canvas text is between 95% and 105% of the DOM's: the text is as sharp.
- By eye: pending the maintainer.

## Other observations

- Every page load logs a 404 for `/favicon.ico`.
- The back of the curled page in `page-curl` shows the outgoing card's text mirrored. Check 6 covers the card flip only.
- The chosen variant persists across page loads, so a session that has pressed `L` opens later slides in Monolith.
