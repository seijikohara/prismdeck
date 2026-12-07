/**
 * The presenter screen (spec §8): the current view, the next view, the notes of the current
 * slide, the elapsed time and the slide list, with the controls that open the audience window.
 *
 * The views are the slides' static DOM, laid out at the fixed stage size and scaled with a CSS
 * transform to the width of their box; the presenter uses no WebGPU. Keys and picks from the
 * slide list move the presenter at once and post the new position on the deck's channel; the
 * presenter follows the positions and variants that other windows post, including the answers
 * to its own `hello`, and answers `hello` with its position and variant. The position also
 * lives in the presenter page's URL hash, so a reload keeps it; a development remount passes
 * the position of the presenter it replaces, clamped to the new deck.
 */
import { stepCount, type DeckData, type NotesData, type Variant } from '../../deck-data.ts';
import { commandForKey, leavesKeyToTarget, type Command } from '../deck/keys.ts';
import { STAGE_PARAM } from '../deck/params.ts';
import {
  clampPosition,
  next,
  parseHash,
  prev,
  samePosition,
  toHash,
  type Position,
} from '../deck/position.ts';
import { loadVariant, otherVariant, saveVariant, storageOf } from '../deck/settings.ts';
import { renderSlide, setStep } from '../dom/slide-dom.ts';
import { report } from '../report.ts';
import { FIXED_STAGE, FIXED_STAGE_SIZE } from '../stage/constants.ts';
import { formatElapsed } from '../ui/hud.ts';
import {
  canSync,
  channelName,
  DeckChannel,
  presenterBasePath,
  type ChannelFactory,
  type SyncMessage,
} from './channel.ts';
import { createAudienceLauncher } from './screens.ts';

export interface MountPresenterOptions {
  readonly deck: DeckData;
  readonly notes: NotesData;
  /** The element the presenter fills; its content is replaced. */
  readonly root: HTMLElement;
  /** The window of the presenter page; `window` by default. */
  readonly view?: Window;
  /** Opens the port of the deck's channel; a `BroadcastChannel` by default. */
  readonly channelFactory?: ChannelFactory;
  /**
   * The position to show first, clamped to the deck; the position of the URL hash by default.
   * A development remount passes the position of the presenter it replaces, so a deck that
   * lost its last slides shows its new last slide, as the audience does.
   */
  readonly position?: Position;
}

/** The control of a mounted presenter. */
export interface PresenterHandle {
  /** The position that the presenter shows. */
  readonly position: Position;
  /** Removes the presenter from its root, leaves the channel and stops listening to the page. */
  dispose(): void;
}

/** The audience page relative to the presenter page. */
const AUDIENCE_PAGE = '../index.html';

const OPEN_AUDIENCE_LABEL = 'Open audience window';
const FIXED_STAGE_LABEL = `Fixed ${FIXED_STAGE_SIZE.width}×${FIXED_STAGE_SIZE.height} stage`;
const CURRENT_LABEL = 'Current';
const NEXT_LABEL = 'Next';
const NOTES_LABEL = 'Notes';
const LIST_LABEL = 'Slides';
const ELAPSED_LABEL = 'Elapsed time';
const NO_NOTES = 'No notes for this slide.';
const POPUP_BLOCKED_MESSAGE =
  'The browser blocked the audience window. Allow pop-ups for this page and try again.';

/** How often the elapsed time is rewritten. */
const ELAPSED_REFRESH_MS = 1000;

/** The custom property that scales a view's stage to the width of the view. */
const SCALE_PROPERTY = '--preview-scale';

/** The commands the presenter acts on; the others belong to the audience window. */
const PRESENTER_COMMANDS: ReadonlySet<Command> = new Set<Command>([
  'next',
  'prev',
  'first',
  'last',
  'toggleVariant',
]);

type Child = Node | string;

function h<K extends keyof HTMLElementTagNameMap>(
  document: Document,
  tag: K,
  className: string,
  children: readonly Child[] = [],
): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  element.className = className;
  element.append(...children);
  return element;
}

/** `Slide <n> / <slides> · Step <n> / <steps>`, one-based. */
function positionText(position: Position, deck: DeckData): string {
  const slide = deck.slides[position.slide];
  const steps = slide === undefined ? 0 : stepCount(slide);
  return `Slide ${position.slide + 1} / ${deck.slides.length} · Step ${position.step + 1} / ${steps}`;
}

/** A labelled section of the presenter screen around `body`. */
function panel(
  document: Document,
  className: string,
  label: string,
  body: HTMLElement,
): HTMLElement {
  return h(document, 'section', className, [h(document, 'h2', 'presenter-label', [label]), body]);
}

/** The box of a view: inert, because the slide inside it is a picture of the stage. */
function viewBox(document: Document): HTMLElement {
  const box = h(document, 'div', 'presenter-view');
  box.inert = true;
  return box;
}

/**
 * Fills `box` with the slide DOM of `position` in `variant` on a stage of the fixed stage
 * size, or empties it when `position` is null.
 */
function showView(
  box: HTMLElement,
  position: Position | null,
  deck: DeckData,
  variant: Variant,
): void {
  const slide = position === null ? undefined : deck.slides[position.slide];
  if (position === null || slide === undefined) {
    box.replaceChildren();
    return;
  }
  const page = renderSlide(slide, deck, variant);
  setStep(page, position.step);
  const stage = h(box.ownerDocument, 'div', 'presenter-stage', [page]);
  stage.style.width = `${FIXED_STAGE_SIZE.width}px`;
  stage.style.height = `${FIXED_STAGE_SIZE.height}px`;
  box.replaceChildren(stage);
}

/** Sets the scale of the stage in each of `boxes` to the box's width over the stage width. */
function fitViews(boxes: readonly HTMLElement[]): void {
  for (const box of boxes) {
    box.style.setProperty(SCALE_PROPERTY, String(box.clientWidth / FIXED_STAGE_SIZE.width));
  }
}

/** Mounts the presenter screen into `options.root`. */
export function mountPresenter(options: MountPresenterOptions): PresenterHandle {
  const { deck, notes, root } = options;
  const view = options.view ?? window;
  const { document } = view;

  const storage = storageOf(view);
  let position: Position =
    options.position === undefined
      ? parseHash(view.location.hash, deck)
      : clampPosition(options.position, deck);
  let variant: Variant = loadVariant(deck.settings.variant, storage);
  // A presenter that mounts after the first slide, such as on a reload mid-talk, counts from
  // the mount.
  let startedAt: number | null = position.slide === 0 ? null : view.performance.now();
  let disposed = false;

  const title = h(document, 'h1', 'presenter-title', [deck.title]);
  const status = h(document, 'p', 'presenter-position');
  const elapsed = h(document, 'p', 'presenter-elapsed');
  elapsed.setAttribute('role', 'timer');
  elapsed.setAttribute('aria-label', ELAPSED_LABEL);

  const fixedStage = document.createElement('input');
  fixedStage.type = 'checkbox';
  const fixedLabel = h(document, 'label', 'presenter-fixed', [fixedStage, FIXED_STAGE_LABEL]);
  const openButton = h(document, 'button', 'presenter-open', [OPEN_AUDIENCE_LABEL]);
  openButton.type = 'button';
  const controls = h(document, 'div', 'presenter-controls', [fixedLabel, openButton]);
  const popupBlocked = h(document, 'p', 'presenter-popup-blocked', [POPUP_BLOCKED_MESSAGE]);
  popupBlocked.setAttribute('role', 'alert');
  popupBlocked.hidden = true;
  const bar = h(document, 'header', 'presenter-bar', [
    title,
    status,
    elapsed,
    controls,
    popupBlocked,
  ]);

  const listButtons = deck.slides.map((slide, index) => {
    const button = h(document, 'button', 'presenter-item', [
      h(document, 'span', 'presenter-item-number', [String(index + 1)]),
      h(document, 'span', 'presenter-item-title', [slide.title]),
    ]);
    button.type = 'button';
    button.style.setProperty('--acc-a', slide.accent.a);
    button.style.setProperty('--acc-b', slide.accent.b);
    button.addEventListener('click', (event) => {
      move({ slide: index, step: 0 });
      // A pointer click would leave focus here and give Space and Enter to the button.
      if (event.detail > 0) {
        button.blur();
      }
    });
    return button;
  });
  const list = h(document, 'nav', 'presenter-list', [
    h(
      document,
      'ol',
      '',
      listButtons.map((button) => h(document, 'li', '', [button])),
    ),
  ]);
  list.setAttribute('aria-label', LIST_LABEL);

  const currentBox = viewBox(document);
  const nextBox = viewBox(document);
  const notesBody = h(document, 'div', 'presenter-notes-body');
  const screen = h(document, 'div', 'presenter', [
    bar,
    list,
    panel(document, 'presenter-current', CURRENT_LABEL, currentBox),
    panel(document, 'presenter-next', NEXT_LABEL, nextBox),
    panel(document, 'presenter-notes', NOTES_LABEL, notesBody),
  ]);
  root.replaceChildren(screen);

  const boxes = [currentBox, nextBox];
  // The DOM types declare `ResizeObserver` as always present; some test environments lack it.
  const Observer: typeof ResizeObserver | undefined = globalThis.ResizeObserver;
  const resizeObserver = Observer === undefined ? null : new Observer(() => fitViews(boxes));
  for (const box of boxes) {
    resizeObserver?.observe(box);
  }

  // Without `BroadcastChannel` the presenter works alone, without sync.
  const channel = canSync(options.channelFactory)
    ? new DeckChannel(
        channelName(deck.title, presenterBasePath(view.location.href)),
        options.channelFactory,
      )
    : null;
  const launcher = createAudienceLauncher(view);

  function renderClock(): void {
    elapsed.textContent = formatElapsed(
      startedAt === null ? 0 : view.performance.now() - startedAt,
    );
  }

  function render(): void {
    showView(currentBox, position, deck, variant);
    showView(nextBox, next(position, deck), deck, variant);
    const html = notes.notes[position.slide] ?? null;
    if (html === null) {
      notesBody.textContent = NO_NOTES;
    } else {
      notesBody.innerHTML = html;
    }
    notesBody.classList.toggle('presenter-notes-empty', html === null);
    listButtons.forEach((button, index) => {
      if (index === position.slide) {
        button.setAttribute('aria-current', 'true');
      } else {
        button.removeAttribute('aria-current');
      }
    });
    status.textContent = positionText(position, deck);
    const hash = toHash(position);
    if (view.location.hash !== hash) {
      view.history.replaceState(null, '', hash);
    }
    fitViews(boxes);
  }

  /** Shows `destination`; the clock starts at the first slide after the first, at the latest. */
  function show(destination: Position): void {
    if (destination.slide !== 0) {
      startedAt ??= view.performance.now();
    }
    if (samePosition(destination, position)) {
      return;
    }
    position = destination;
    render();
    renderClock();
  }

  /** Moves to `destination` on this window's input and posts it to the other windows. */
  function move(destination: Position | null): void {
    if (destination === null || disposed) {
      return;
    }
    show(destination);
    channel?.post({ type: 'position', position });
  }

  function applyVariant(chosen: Variant): void {
    if (chosen !== variant) {
      variant = chosen;
      render();
    }
  }

  const commands: Readonly<Partial<Record<Command, () => void>>> = {
    next: () => move(next(position, deck)),
    prev: () => move(prev(position, deck)),
    first: () => move({ slide: 0, step: 0 }),
    last: () => move({ slide: deck.slides.length - 1, step: 0 }),
    toggleVariant: () => {
      applyVariant(otherVariant(variant));
      saveVariant(variant, storage);
      channel?.post({ type: 'variant', variant });
    },
  };

  function onKeyDown(event: KeyboardEvent): void {
    if (event.defaultPrevented || event.isComposing || leavesKeyToTarget(event)) {
      return;
    }
    const command = commandForKey(event);
    if (command === null || !PRESENTER_COMMANDS.has(command)) {
      return;
    }
    event.preventDefault();
    commands[command]?.();
  }

  function follow(message: SyncMessage): void {
    switch (message.type) {
      case 'position':
        show(clampPosition(message.position, deck));
        break;
      case 'variant':
        applyVariant(message.variant);
        break;
      case 'hello':
        channel?.post({ type: 'position', position });
        channel?.post({ type: 'variant', variant });
        break;
    }
  }

  /** The audience page with the presenter's position and, when checked, the fixed stage. */
  function audienceUrl(): string {
    const url = new URL(AUDIENCE_PAGE, view.location.href);
    if (fixedStage.checked) {
      url.searchParams.set(STAGE_PARAM, FIXED_STAGE);
    }
    url.hash = toHash(position);
    return url.href;
  }

  openButton.addEventListener('click', () => {
    launcher.open(audienceUrl()).then((audience) => {
      popupBlocked.hidden = audience !== null || disposed;
    }, report);
  });

  channel?.onMessage(follow);
  view.document.addEventListener('keydown', onKeyDown);
  const clock = setInterval(renderClock, ELAPSED_REFRESH_MS);
  render();
  renderClock();
  channel?.post({ type: 'hello' });

  return {
    get position(): Position {
      return position;
    },
    dispose(): void {
      if (disposed) {
        return;
      }
      disposed = true;
      clearInterval(clock);
      resizeObserver?.disconnect();
      view.document.removeEventListener('keydown', onKeyDown);
      channel?.close();
      root.replaceChildren();
    },
  };
}
