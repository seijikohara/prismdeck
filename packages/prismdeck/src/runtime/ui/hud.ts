/**
 * The HUD (key T): the time elapsed in the talk, in the header. The clock starts at the
 * first view away from slide 1 or when the HUD first shows, whichever comes first. While
 * the HUD shows, it rewrites the clock once per second; while it is hidden or removed from
 * the document, nothing runs.
 */
import type { ViewState } from '../stage/types.ts';

/** Class of the HUD element inside the header. */
export const HUD_CLASS = 'hud';

/** How often the shown HUD rewrites its clock. */
const HUD_REFRESH_MS = 1000;

const SECOND_MS = 1000;
const SECONDS_PER_MINUTE = 60;
const MINUTES_PER_HOUR = 60;
const SECONDS_PER_HOUR = SECONDS_PER_MINUTE * MINUTES_PER_HOUR;
/** Digits of the minutes after an hour and of the seconds. */
const CLOCK_FIELD_DIGITS = 2;

const HUD_LABEL = 'Elapsed time';
const ELAPSED_LABEL = 'Elapsed';

export interface Hud {
  /** Shows the HUD when hidden and hides it when shown; showing starts the clock. */
  toggle(): void;
  /** Follows a completed change of view; the first view away from slide 1 starts the clock. */
  startAt(view: ViewState): void;
}

function twoDigits(value: number): string {
  return String(value).padStart(CLOCK_FIELD_DIGITS, '0');
}

/** `ms` as `m:ss`, or as `h:mm:ss` from one hour; the seconds are rounded down. */
export function formatElapsed(ms: number): string {
  const totalSeconds = Math.floor(ms / SECOND_MS);
  const hours = Math.floor(totalSeconds / SECONDS_PER_HOUR);
  const minutes = Math.floor(totalSeconds / SECONDS_PER_MINUTE) % MINUTES_PER_HOUR;
  const seconds = twoDigits(totalSeconds % SECONDS_PER_MINUTE);
  return hours > 0 ? `${hours}:${twoDigits(minutes)}:${seconds}` : `${minutes}:${seconds}`;
}

/**
 * Builds the HUD, hidden, at the end of `header`, with the elements of `header`'s document.
 * `clock` returns milliseconds on a monotonic clock, such as `performance.now()`.
 */
export function mountHud(header: HTMLElement, clock: () => number): Hud {
  const document = header.ownerDocument;
  const element = document.createElement('div');
  element.className = HUD_CLASS;
  element.hidden = true;
  element.setAttribute('role', 'timer');
  element.setAttribute('aria-label', HUD_LABEL);

  const label = document.createElement('span');
  label.className = 'hud-label';
  label.textContent = ELAPSED_LABEL;
  const value = document.createElement('span');
  value.className = 'hud-value';
  element.append(label, value);
  header.append(element);

  let startedAt: number | null = null;
  let timer: ReturnType<typeof setInterval> | undefined;

  function start(): void {
    startedAt ??= clock();
  }

  function render(): void {
    // A HUD removed with its deck stops its clock.
    if (!element.isConnected) {
      hide();
      return;
    }
    value.textContent = formatElapsed(startedAt === null ? 0 : clock() - startedAt);
  }

  function show(): void {
    start();
    element.hidden = false;
    render();
    timer = setInterval(render, HUD_REFRESH_MS);
  }

  function hide(): void {
    element.hidden = true;
    clearInterval(timer);
    timer = undefined;
  }

  return {
    toggle(): void {
      if (element.hidden) {
        show();
      } else {
        hide();
      }
    },
    startAt(view: ViewState): void {
      if (view.slide !== 0) {
        start();
      }
    },
  };
}
