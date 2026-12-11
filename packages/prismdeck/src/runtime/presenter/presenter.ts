/**
 * The presenter screen (spec §8): the current view, the next view, the notes of the current
 * slide, the elapsed time and the slide list, with the controls that open the audience window.
 *
 * The slide list nests the steps of each slide of two or more steps under it, and a strip
 * under the current view shows every step of the current slide. The label of the current view
 * names its step; the label of the next view says whether the next key shows a step of the
 * same slide, the next slide, or nothing, and a next view of another slide takes that slide's
 * accent as its frame.
 *
 * The views are the slides' static DOM, laid out at the fixed stage size and scaled with a CSS
 * transform to the width of their box; the presenter uses no WebGPU. Keys and picks from the
 * slide list and the strip move the presenter at once and post the new position on the deck's
 * channel, as a jump for Home, End, a hash change and a pick; the presenter follows the
 * positions and variants that other windows post, including the answers to its own `hello`,
 * and answers `hello` with its position and variant. The
 * position also lives in the presenter page's URL hash, so a reload keeps it, and a change of
 * the hash, such as an edit in the address bar, moves the presenter and posts the position as
 * a key does. A development remount passes the latest position that the presenter it replaces
 * was asked for, which another window of the new deck may have posted past the end of the old
 * deck, clamped only to the new deck.
 */
import {
  stepCount,
  type DeckData,
  type NotesData,
  type SlideData,
  type Variant,
} from '../../deck-data.ts';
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
   * A development remount passes the requested position of the presenter it replaces
   * (`PresenterHandle.requestedPosition`), so a deck that lost its last slides shows its new
   * last slide, as the audience does.
   */
  readonly position?: Position;
}

/** The control of a mounted presenter. */
export interface PresenterHandle {
  /** The position that the presenter shows. */
  readonly position: Position;
  /**
   * The latest position that a key, a pick, the URL hash or another window asked for, before
   * the presenter clamped it to its deck. A window that got a newer deck first, such as the
   * audience after a hot update, can post a slide past the last slide of this deck; a
   * development remount with the new deck passes this position, so the new presenter shows
   * the slide that the talk is on.
   */
  readonly requestedPosition: Position;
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
const NEXT_SLIDE_LABEL = 'Next slide';
const END_OF_DECK_LABEL = 'End of the deck';
const STRIP_LABEL = 'Steps of the current slide';
/** The name of a recap step in the slide list; the step has no Markdown of its own. */
const RECAP_STEP_LABEL = 'Recap';
/** Joins the parts of a label, such as `Current · Step 2 / 3`. */
const LABEL_SEPARATOR = ' · ';
/** The headings whose text names a step in the slide list. */
const STEP_HEADINGS = 'h1, h2, h3, h4';

/** `aria-current` of the slide of the current view in the slide list. */
const CURRENT_SLIDE = 'true';
/** `aria-current` of the step of the current view in the slide list and the strip. */
const CURRENT_STEP = 'step';
/** The class of the next view when the next key leaves the current slide. */
const NEW_SLIDE_CLASS = 'presenter-view-new-slide';
/** The custom properties of a slide's two accent colors. */
const ACCENT_A_PROPERTY = '--acc-a';
const ACCENT_B_PROPERTY = '--acc-b';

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

/** `Step <n> / <steps>` of `position`, one-based. */
function stepText(position: Position, deck: DeckData): string {
  const slide = deck.slides[position.slide];
  const steps = slide === undefined ? 0 : stepCount(slide);
  return `Step ${position.step + 1} / ${steps}`;
}

/** `Slide <n> / <slides> · Step <n> / <steps>`, one-based. */
function positionText(position: Position, deck: DeckData): string {
  return `Slide ${position.slide + 1} / ${deck.slides.length}${LABEL_SEPARATOR}${stepText(position, deck)}`;
}

/** The label of the current view: `Current · Step <n> / <steps>`. */
function currentLabel(position: Position, deck: DeckData): string {
  return `${CURRENT_LABEL}${LABEL_SEPARATOR}${stepText(position, deck)}`;
}

/**
 * The label of the next view: `Next · Step <n> / <steps>` for a step of the same slide,
 * `Next slide · <n> <title>` for the next slide, `Next · End of the deck` after the last step.
 */
function nextLabel(position: Position, deck: DeckData): string {
  const destination = next(position, deck);
  if (destination === null) {
    return `${NEXT_LABEL}${LABEL_SEPARATOR}${END_OF_DECK_LABEL}`;
  }
  if (destination.slide === position.slide) {
    return `${NEXT_LABEL}${LABEL_SEPARATOR}${stepText(destination, deck)}`;
  }
  const title = deck.slides[destination.slide]?.title ?? '';
  return `${NEXT_SLIDE_LABEL}${LABEL_SEPARATOR}${destination.slide + 1} ${title}`;
}

/**
 * The name of step `step` of `slide` in the slide list: the text of its first heading, else
 * of its first element, with each run of white space as one space. A recap step, which has
 * no Markdown, is `Recap`.
 */
function stepLabel(document: Document, slide: SlideData, step: number): string {
  const html = slide.steps[step];
  if (html === undefined) {
    return RECAP_STEP_LABEL;
  }
  const template = document.createElement('template');
  template.innerHTML = html;
  const { content } = template;
  const named = content.querySelector(STEP_HEADINGS) ?? content.firstElementChild ?? content;
  return (named.textContent ?? '').replaceAll(/\s+/g, ' ').trim();
}

/** Sets `aria-current` of `element` to `value` when `current`, else removes it. */
function markCurrent(element: Element, current: boolean, value: string): void {
  if (current) {
    element.setAttribute('aria-current', value);
  } else {
    element.removeAttribute('aria-current');
  }
}

/**
 * Scrolls `list` so that `item` sits in its middle, with the rows around it in view. Only the
 * list scrolls: in a narrow window, where the list does not scroll, the page keeps its place.
 */
function centerInList(list: HTMLElement, item: HTMLElement): void {
  const listBox = list.getBoundingClientRect();
  const itemBox = item.getBoundingClientRect();
  list.scrollTop += itemBox.top - listBox.top - (listBox.height - itemBox.height) / 2;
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
  const page = renderSlide(slide, deck, variant, box.ownerDocument);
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
  /** The latest position asked for, not clamped to the deck (`PresenterHandle`). */
  let requested: Position = position;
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

  /** A button that moves to `destination`, and leaves no focus behind after a pointer click. */
  function moveButton(
    className: string,
    children: readonly Child[],
    destination: Position,
  ): HTMLButtonElement {
    const button = h(document, 'button', className, children);
    button.type = 'button';
    button.addEventListener('click', (event) => {
      move(destination, true);
      // A pointer click would leave focus here and give Space and Enter to the button.
      if (event.detail > 0) {
        button.blur();
      }
    });
    return button;
  }

  const listButtons: HTMLButtonElement[] = [];
  /** The step buttons of each slide in the list; empty for a slide of one step. */
  const stepButtons: HTMLButtonElement[][] = [];
  const listItems = deck.slides.map((slide, index) => {
    const button = moveButton(
      'presenter-item',
      [
        h(document, 'span', 'presenter-item-number', [String(index + 1)]),
        h(document, 'span', 'presenter-item-title', [slide.title]),
      ],
      { slide: index, step: 0 },
    );
    listButtons.push(button);
    const item = h(document, 'li', '', [button]);
    // The slide's row and its step rows take its accent.
    item.style.setProperty(ACCENT_A_PROPERTY, slide.accent.a);
    item.style.setProperty(ACCENT_B_PROPERTY, slide.accent.b);
    const steps = stepCount(slide);
    const buttons =
      steps > 1
        ? Array.from({ length: steps }, (_, step) =>
            moveButton(
              'presenter-subitem',
              [
                h(document, 'span', 'presenter-subitem-number', [`${index + 1}.${step + 1}`]),
                h(document, 'span', 'presenter-subitem-title', [stepLabel(document, slide, step)]),
              ],
              { slide: index, step },
            ),
          )
        : [];
    stepButtons.push(buttons);
    if (buttons.length > 0) {
      item.append(
        h(
          document,
          'ol',
          'presenter-substeps',
          buttons.map((stepButton) => h(document, 'li', '', [stepButton])),
        ),
      );
    }
    return item;
  });
  const list = h(document, 'nav', 'presenter-list', [h(document, 'ol', '', listItems)]);
  list.setAttribute('aria-label', LIST_LABEL);

  const currentBox = viewBox(document);
  const nextBox = viewBox(document);
  const currentHeading = h(document, 'h2', 'presenter-label', [CURRENT_LABEL]);
  const nextHeading = h(document, 'h2', 'presenter-label', [NEXT_LABEL]);
  /** The steps of the current slide, each a small view that moves to it. */
  const strip = h(document, 'ol', 'presenter-strip');
  strip.setAttribute('aria-label', STRIP_LABEL);
  /** The slide and the variant that the strip shows; the strip is rebuilt when either changes. */
  let stripSlide: number | null = null;
  let stripVariant: Variant | null = null;
  let stripButtons: HTMLButtonElement[] = [];
  let stripBoxes: HTMLElement[] = [];
  const notesBody = h(document, 'div', 'presenter-notes-body');
  const screen = h(document, 'div', 'presenter', [
    bar,
    list,
    h(document, 'section', 'presenter-current', [currentHeading, currentBox, strip]),
    h(document, 'section', 'presenter-next', [nextHeading, nextBox]),
    panel(document, 'presenter-notes', NOTES_LABEL, notesBody),
  ]);
  root.replaceChildren(screen);

  const boxes = (): HTMLElement[] => [currentBox, nextBox, ...stripBoxes];
  // The DOM types declare `ResizeObserver` as always present; some test environments lack it.
  const Observer: typeof ResizeObserver | undefined = globalThis.ResizeObserver;
  const resizeObserver = Observer === undefined ? null : new Observer(() => fitViews(boxes()));
  for (const box of [currentBox, nextBox]) {
    resizeObserver?.observe(box);
  }

  /** Rebuilds the step strip when the slide or the variant changed, and marks the step. */
  function renderStrip(): void {
    const slide = deck.slides[position.slide];
    if (slide === undefined) {
      return;
    }
    if (stripSlide !== position.slide || stripVariant !== variant) {
      stripSlide = position.slide;
      stripVariant = variant;
      strip.style.setProperty(ACCENT_A_PROPERTY, slide.accent.a);
      stripBoxes = [];
      stripButtons = Array.from({ length: stepCount(slide) }, (_, step) => {
        const box = viewBox(document);
        showView(box, { slide: position.slide, step }, deck, variant);
        stripBoxes.push(box);
        return moveButton(
          'presenter-strip-step',
          [box, h(document, 'span', 'presenter-strip-number', [`Step ${step + 1}`])],
          { slide: position.slide, step },
        );
      });
      strip.replaceChildren(...stripButtons.map((button) => h(document, 'li', '', [button])));
    }
    stripButtons.forEach((button, step) => {
      markCurrent(button, step === position.step, CURRENT_STEP);
    });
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
    const destination = next(position, deck);
    showView(nextBox, destination, deck, variant);
    currentHeading.textContent = currentLabel(position, deck);
    nextHeading.textContent = nextLabel(position, deck);
    const nextSlide =
      destination === null || destination.slide === position.slide
        ? undefined
        : deck.slides[destination.slide];
    nextBox.classList.toggle(NEW_SLIDE_CLASS, nextSlide !== undefined);
    if (nextSlide === undefined) {
      nextBox.style.removeProperty(ACCENT_A_PROPERTY);
    } else {
      nextBox.style.setProperty(ACCENT_A_PROPERTY, nextSlide.accent.a);
    }
    renderStrip();
    const html = notes.notes[position.slide] ?? null;
    if (html === null) {
      notesBody.textContent = NO_NOTES;
    } else {
      notesBody.innerHTML = html;
    }
    notesBody.classList.toggle('presenter-notes-empty', html === null);
    listButtons.forEach((button, index) => {
      markCurrent(button, index === position.slide, CURRENT_SLIDE);
    });
    stepButtons.forEach((buttons, index) => {
      buttons.forEach((button, step) => {
        markCurrent(button, index === position.slide && step === position.step, CURRENT_STEP);
      });
    });
    // The row of the current step, or of the current slide when it has one step.
    const currentRow = stepButtons[position.slide]?.[position.step] ?? listButtons[position.slide];
    if (currentRow !== undefined) {
      centerInList(list, currentRow);
    }
    status.textContent = positionText(position, deck);
    const hash = toHash(position);
    if (view.location.hash !== hash) {
      view.history.replaceState(null, '', hash);
    }
    fitViews(boxes());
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

  /**
   * Moves to `destination` on this window's input and posts it to the other windows, with
   * `jump` for Home, End, a hash change and a pick from the slide list or the strip.
   */
  function move(destination: Position | null, jump: boolean): void {
    if (destination === null || disposed) {
      return;
    }
    requested = destination;
    show(destination);
    channel?.post({ type: 'position', position, jump });
  }

  function applyVariant(chosen: Variant): void {
    if (chosen !== variant) {
      variant = chosen;
      render();
    }
  }

  const commands: Readonly<Partial<Record<Command, () => void>>> = {
    next: () => move(next(position, deck), false),
    prev: () => move(prev(position, deck), false),
    first: () => move({ slide: 0, step: 0 }, true),
    last: () => move({ slide: deck.slides.length - 1, step: 0 }, true),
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

  /**
   * Moves to the position of the URL hash after a change of the hash, read as at the mount
   * (a hash that names no slide of the deck is the first slide), and posts it. A hash of the
   * position on show, such as the one that `render` writes, moves nothing and posts nothing.
   */
  function onHashChange(): void {
    const destination = parseHash(view.location.hash, deck);
    if (!samePosition(destination, position)) {
      move(destination, true);
    }
  }

  function follow(message: SyncMessage): void {
    switch (message.type) {
      case 'position':
        // Kept as posted: a window of a newer deck can post a slide that this deck lacks.
        requested = message.position;
        show(clampPosition(message.position, deck));
        break;
      case 'variant':
        applyVariant(message.variant);
        break;
      case 'hello':
        channel?.post({ type: 'position', position, jump: false });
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
  view.addEventListener('hashchange', onHashChange);
  const clock = setInterval(renderClock, ELAPSED_REFRESH_MS);
  render();
  renderClock();
  channel?.post({ type: 'hello' });

  return {
    get position(): Position {
      return position;
    },
    get requestedPosition(): Position {
      return requested;
    },
    dispose(): void {
      if (disposed) {
        return;
      }
      disposed = true;
      clearInterval(clock);
      resizeObserver?.disconnect();
      view.document.removeEventListener('keydown', onKeyDown);
      view.removeEventListener('hashchange', onHashChange);
      channel?.close();
      root.replaceChildren();
    },
  };
}
