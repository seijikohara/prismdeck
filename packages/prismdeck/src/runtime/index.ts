/**
 * The browser runtime. `mountDeck` chooses the rendering mode, builds the header, the HUD,
 * the key list and the stage in the deck root, and connects the keyboard, the URL hash and
 * the variant switch to the navigator. Destinations are computed from `navigator.target`
 * (the latest request), so key presses during a move chain from its destination.
 *
 * In the canvas and static modes the deck joins its presenter channel (spec §8): it posts
 * `hello` when it opens, posts the position or the variant that its own input requests,
 * answers the `hello` of another window with its position and variant, and follows the
 * positions and variants that other windows post with its usual moves. Home, End, a hash
 * change and a posted jump move as jumps, with the destination slide's effect. The audience
 * window that the presenter opens also asks for full screen.
 */
import type { DeckData, Variant } from '../deck-data.ts';
import { commandForKey, leavesKeyToTarget, type Command } from './deck/keys.ts';
import { Navigator } from './deck/navigator.ts';
import { parseDevParams } from './deck/params.ts';
import {
  clampPosition,
  next,
  overviewTarget,
  parseHash,
  prev,
  samePosition,
  toHash,
  type Position,
} from './deck/position.ts';
import { loadVariant, otherVariant, saveVariant, storageOf } from './deck/settings.ts';
import { chooseMode, detectEnvironment, type ModeEnvironment } from './detect.ts';
import { showNotice } from './fallback/notice.ts';
import { StaticDisplay } from './fallback/static-display.ts';
import {
  audienceBasePath,
  canSync,
  channelName,
  DeckChannel,
  type ChannelFactory,
  type SyncMessage,
} from './presenter/channel.ts';
import { AUDIENCE_WINDOW_NAME, mountFullscreenPrompt } from './presenter/screens.ts';
import { report } from './report.ts';
import { createCanvasRenderer } from './stage/canvas-renderer.ts';
import { FailoverRenderer } from './stage/failover-renderer.ts';
import type { CanvasRendererFactory, Renderer, TransitionKind, ViewState } from './stage/types.ts';
import { toggleFullscreen } from './ui/fullscreen.ts';
import { mountHeader, type Header } from './ui/header.ts';
import { mountHelp } from './ui/help.ts';
import { HUD_CLASS, mountHud } from './ui/hud.ts';

export type { ModeEnvironment } from './detect.ts';
export {
  mountPresenter,
  type MountPresenterOptions,
  type PresenterHandle,
} from './presenter/index.ts';
export type { Position } from './deck/position.ts';
export type { ChannelFactory, ChannelPort } from './presenter/channel.ts';
export type {
  CanvasRendererArgs,
  CanvasRendererFactory,
  Renderer,
  TransitionKind,
  ViewState,
} from './stage/types.ts';

/** The control of a mounted deck, for the page entry, the presenter sync and HMR. */
export interface DeckHandle {
  /** The view last reached; it changes when a change of view completes. */
  readonly view: ViewState;
  /** Moves to `position`, clamped to the deck, in the current variant. */
  go(position: Position): void;
  setVariant(variant: Variant): void;
  /** Calls `listener` after each completed change of view; returns the unsubscribe call. */
  onViewChange(listener: (view: ViewState) => void): () => void;
  /**
   * Shows `deck` in place of the current deck, on the slide with the same `id`, else at
   * the same index clamped to the new deck.
   */
  updateDeck(deck: DeckData): void;
  /** Removes the deck from its root and stops listening to the page. */
  dispose(): void;
}

export interface MountDeckOptions {
  readonly deck: DeckData;
  /** The element the deck fills; its content is replaced. */
  readonly root: HTMLElement;
  /** The window whose URL, keys and storage the deck uses; `window` by default. */
  readonly view?: Window;
  /** What the browser offers; `detectEnvironment(view)` by default. */
  readonly environment?: ModeEnvironment;
  /** Creates the canvas mode's renderer; `createCanvasRenderer` of the stage by default. */
  readonly createCanvasRenderer?: CanvasRendererFactory;
  /** Opens the port of the presenter channel; a `BroadcastChannel` by default. */
  readonly channelFactory?: ChannelFactory;
}

/** Commands that only the canvas mode, which has an overview, acts on. */
const OVERVIEW_COMMANDS: ReadonlySet<Command> = new Set<Command>([
  'toggleOverview',
  'leaveOverview',
]);

const STAGE_CLASS = 'deck-stage';

/** The kind of the move from `from` to `to`: a step within a slide, else a jump or a page move. */
function moveKind(from: Position, to: Position, jump: boolean): TransitionKind {
  if (from.slide === to.slide) {
    return 'step';
  }
  return jump ? 'jump' : 'page';
}

/**
 * `renderer` with every move held until `mounted` settles, so the navigator never starts a
 * move before the first view shows.
 */
function afterMount(renderer: Renderer, mounted: Promise<void>): Renderer {
  return {
    get mode() {
      return renderer.mode;
    },
    mount: (view) => renderer.mount(view),
    show: async (view, kind) => {
      await mounted;
      await renderer.show(view, kind);
    },
    setOverview: async (on, leaveTo) => {
      await mounted;
      await renderer.setOverview(on, leaveTo);
    },
    updateDeck: async (deck, view) => {
      await mounted;
      await renderer.updateDeck(deck, view);
    },
    dispose: () => {
      renderer.dispose();
    },
  };
}

/** The handle of a deck that shows only the unsupported notice. */
function noticeHandle(root: HTMLElement, view: ViewState): DeckHandle {
  return {
    view,
    go: () => undefined,
    setVariant: () => undefined,
    onViewChange: () => () => undefined,
    updateDeck: () => undefined,
    dispose: () => {
      root.replaceChildren();
    },
  };
}

/**
 * Mounts `deck` into `root`. An unsupported browser gets the notice only; the static mode
 * gets the static display; the canvas mode gets the renderer of `createCanvasRenderer`,
 * which gives way to the static display for good when it fails.
 */
export function mountDeck(options: MountDeckOptions): DeckHandle {
  const { root } = options;
  const view = options.view ?? window;
  let deck = options.deck;
  const params = new URLSearchParams(view.location.search);
  const mode = chooseMode(params, options.environment ?? detectEnvironment(view));
  const storage = storageOf(view);
  const initial: ViewState = {
    ...parseHash(view.location.hash, deck),
    variant: loadVariant(deck.settings.variant, storage),
  };
  if (mode === 'unsupported') {
    showNotice(root);
    return noticeHandle(root, initial);
  }

  root.replaceChildren();
  const stage = root.ownerDocument.createElement('div');
  stage.className = STAGE_CLASS;
  root.append(stage);

  const staticDisplay = (): Renderer => new StaticDisplay(stage, deck, { onScroll: followScroll });
  const factory = options.createCanvasRenderer ?? createCanvasRenderer;
  const failover =
    mode === 'canvas'
      ? new FailoverRenderer({
          primary: (fail) =>
            factory({ deck, root: stage, view, params: parseDevParams(params), fail }),
          fallback: staticDisplay,
        })
      : null;
  const renderer: Renderer = failover ?? staticDisplay();

  const listeners = new Set<(view: ViewState) => void>();
  let disposed = false;
  /** The deck's presenter channel, joined once the deck is set up; null without sync. */
  let channel: DeckChannel | null = null;

  let header: Header = mountHeader(root, { deck, onVariant: chooseVariant });
  const hud = mountHud(header.element, () => view.performance.now());
  const help = mountHelp(root);

  const navigator = new Navigator({
    renderer: afterMount(renderer, renderer.mount(initial).catch(report)),
    deck,
    initial,
    onChange(changed) {
      if (disposed) {
        return;
      }
      // A view that a later request has already replaced gets no history entry: after a
      // back press during its move, the entry would cut off the forward history.
      if (samePosition(changed, navigator.target)) {
        pushHash(changed);
      }
      updateHeader(changed);
      hud.startAt(changed);
      notify(changed);
    },
  });
  // The static display has no overview, and O and Escape act only in the canvas mode: the
  // switch to it leaves the overview, or the request to enter it that runs or waits.
  failover?.onFailOver(() => {
    navigator.leaveOverview();
  });

  /** Calls the view listeners with `changed`. */
  function notify(changed: ViewState): void {
    for (const listener of listeners) {
      try {
        listener(changed);
      } catch (error) {
        report(error);
      }
    }
  }

  /**
   * Takes the card that the static display scrolled to, by the reader or the browser, as the
   * view: the header, the HUD and the listeners follow, and the hash is rewritten in place, so
   * the scroll adds no history entry, fires no `hashchange` and moves nothing back. Other
   * windows of the deck keep their position. Ignored while a move runs or waits.
   */
  function followScroll(position: Position): void {
    if (disposed) {
      return;
    }
    const changed: ViewState = { ...position, variant: navigator.current.variant };
    if (navigator.adopt(changed)) {
      replaceHash(changed);
      updateHeader(changed);
      hud.startAt(changed);
      notify(changed);
    }
  }

  /** Shows `shown` in the header with the latest requested variant, which may be pending. */
  function updateHeader(shown: ViewState): void {
    header.update({ ...shown, variant: navigator.target.variant });
  }

  /** Adds a history entry with the hash of `position`. */
  function pushHash(position: Position): void {
    const hash = toHash(position);
    if (view.location.hash !== hash) {
      view.history.pushState(null, '', hash);
    }
  }

  /** Rewrites the current history entry to the hash of `position`. */
  function replaceHash(position: Position): void {
    const hash = toHash(position);
    if (view.location.hash !== hash) {
      view.history.replaceState(null, '', hash);
    }
  }

  /**
   * Requests `position` in the latest requested variant; `jump` marks Home, End, a hash
   * change and a pick from the presenter, which take the destination slide's effect.
   */
  function goTo(position: Position | null, jump: boolean): void {
    if (position === null) {
      return;
    }
    const target = navigator.target;
    navigator.request({ ...position, variant: target.variant }, moveKind(target, position, jump));
  }

  /** Posts the latest requested position, so the other windows of the deck follow it. */
  function sharePosition(jump: boolean): void {
    const { slide, step } = navigator.target;
    channel?.post({ type: 'position', position: { slide, step }, jump });
  }

  /** Moves to `position` on this window's input and posts it to the other windows. */
  function moveAndShare(position: Position | null, jump: boolean): void {
    if (position !== null) {
      goTo(position, jump);
      sharePosition(jump);
    }
  }

  /** → and ←; in the overview, they leave it for a neighbor of the slide it was entered from. */
  function stepBy(command: 'next' | 'prev'): void {
    const target = navigator.target;
    if (navigator.overview) {
      moveAndShare(overviewTarget(command, target, deck), false);
    } else {
      moveAndShare(command === 'next' ? next(target, deck) : prev(target, deck), false);
    }
  }

  /** Requests `variant` without storing it. */
  function requestVariant(variant: Variant): void {
    if (disposed) {
      return;
    }
    navigator.request({ ...navigator.target, variant }, 'variant');
    updateHeader(navigator.current);
  }

  function setVariant(variant: Variant): void {
    requestVariant(variant);
    saveVariant(variant, storage);
  }

  /** Switches to `variant` on this window's input and posts it to the other windows. */
  function chooseVariant(variant: Variant): void {
    if (!disposed) {
      setVariant(variant);
      channel?.post({ type: 'variant', variant });
    }
  }

  /** Follows back, forward and edits of the hash; ignores the position already requested. */
  function followHash(): void {
    const destination = parseHash(view.location.hash, deck);
    replaceHash(destination);
    if (!samePosition(destination, navigator.target)) {
      moveAndShare(destination, true);
    }
  }

  const commands: Readonly<Record<Command, () => void>> = {
    next: () => stepBy('next'),
    prev: () => stepBy('prev'),
    first: () => moveAndShare({ slide: 0, step: 0 }, true),
    last: () => moveAndShare({ slide: deck.slides.length - 1, step: 0 }, true),
    toggleVariant: () => chooseVariant(otherVariant(navigator.target.variant)),
    toggleHud: () => hud.toggle(),
    toggleHelp: () => help.toggle(),
    fullscreen: () => {
      toggleFullscreen(view.document).catch(report);
    },
    toggleOverview: () => navigator.toggleOverview(),
    leaveOverview: () => navigator.leaveOverview(),
  };

  function onKeyDown(event: KeyboardEvent): void {
    // A key that another handler, such as the open key list, has acted on is done.
    if (event.defaultPrevented || event.isComposing || leavesKeyToTarget(event)) {
      return;
    }
    const command = commandForKey(event);
    if (command === null || (help.open && command !== 'toggleHelp')) {
      return;
    }
    if (OVERVIEW_COMMANDS.has(command) && renderer.mode !== 'canvas') {
      return;
    }
    event.preventDefault();
    commands[command]();
  }

  /** Builds the header for the current deck in place of the old one, keeping the HUD. */
  function rebuildHeader(): void {
    const old = header;
    header = mountHeader(root, { deck, onVariant: chooseVariant });
    header.element.append(
      ...[...old.element.children].filter((child) => child.classList.contains(HUD_CLASS)),
    );
    old.element.remove();
  }

  /**
   * Follows a position or a variant that another window of the deck posted, and answers the
   * `hello` of a window that opens, such as a presenter reopened mid-talk, with the latest
   * requested position and variant.
   */
  function follow(message: SyncMessage): void {
    switch (message.type) {
      case 'position':
        goTo(clampPosition(message.position, deck), message.jump);
        break;
      case 'variant':
        requestVariant(message.variant);
        break;
      case 'hello':
        sharePosition(false);
        channel?.post({ type: 'variant', variant: navigator.target.variant });
        break;
    }
  }

  /** Joins the channel of the current deck; `hello` asks the other windows for their position. */
  function joinChannel(greet: boolean): DeckChannel | null {
    if (!canSync(options.channelFactory)) {
      return null;
    }
    const joined = new DeckChannel(
      channelName(deck.title, audienceBasePath(view.location.href)),
      options.channelFactory,
    );
    joined.onMessage(follow);
    if (greet) {
      joined.post({ type: 'hello' });
    }
    return joined;
  }

  view.document.addEventListener('keydown', onKeyDown);
  view.addEventListener('hashchange', followHash);
  view.addEventListener('popstate', followHash);
  replaceHash(initial);
  updateHeader(initial);
  channel = joinChannel(true);
  const fullscreenPrompt =
    view.name === AUDIENCE_WINDOW_NAME ? mountFullscreenPrompt(root, view.document) : null;

  return {
    get view(): ViewState {
      return navigator.current;
    },
    go(position: Position): void {
      if (!disposed) {
        goTo(clampPosition(position, deck), false);
      }
    },
    setVariant,
    onViewChange(listener: (view: ViewState) => void): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    updateDeck(updated: DeckData): void {
      if (disposed) {
        return;
      }
      const titleChanged = updated.title !== deck.title;
      deck = updated;
      rebuildHeader();
      navigator.replaceDeck(updated);
      updateHeader(navigator.target);
      if (titleChanged) {
        // The channel name holds the title. The deck's own position goes out below, so the
        // new channel gets no `hello`, whose answer could carry the old deck's position.
        channel?.close();
        channel = joinChannel(false);
      }
      // `target` is already the position in the new deck, even while a move of the old
      // deck still runs.
      sharePosition(false);
    },
    dispose(): void {
      if (disposed) {
        return;
      }
      disposed = true;
      view.document.removeEventListener('keydown', onKeyDown);
      view.removeEventListener('hashchange', followHash);
      view.removeEventListener('popstate', followHash);
      listeners.clear();
      channel?.close();
      fullscreenPrompt?.dispose();
      renderer.dispose();
      root.replaceChildren();
    },
  };
}
