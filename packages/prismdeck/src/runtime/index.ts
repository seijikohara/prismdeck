/**
 * The browser runtime. `mountDeck` chooses the rendering mode, builds the header, the HUD,
 * the key list and the stage in the deck root, and connects the keyboard, the URL hash and
 * the variant switch to the navigator. Destinations are computed from `navigator.target`
 * (the latest request), so key presses during a move chain from its destination.
 *
 * In the canvas and static modes the deck joins its presenter channel (spec §8): it posts
 * `hello` when it opens, posts the position or the variant that its own input requests, and
 * follows the positions and variants that other windows post with its usual moves. The
 * audience window that the presenter opens also asks for full screen.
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
import { loadVariant, otherVariant, saveVariant } from './deck/settings.ts';
import { chooseMode, detectEnvironment, type ModeEnvironment } from './detect.ts';
import { showNotice } from './fallback/notice.ts';
import { StaticDisplay } from './fallback/static-display.ts';
import {
  audienceBasePath,
  channelName,
  DeckChannel,
  type ChannelFactory,
  type SyncMessage,
} from './presenter/channel.ts';
import { AUDIENCE_WINDOW_NAME, mountFullscreenPrompt } from './presenter/screens.ts';
import { report } from './report.ts';
import { createCanvasRenderer } from './stage/canvas-renderer.ts';
import { FailoverRenderer } from './stage/failover-renderer.ts';
import type { CanvasRendererFactory, Renderer, ViewState } from './stage/types.ts';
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

/** The storage of `view`, read inside the callers' guards because the accessor can throw. */
function storageOf(view: Window): Pick<Storage, 'getItem' | 'setItem'> {
  return {
    getItem: (key) => view.localStorage.getItem(key),
    setItem: (key, value) => {
      view.localStorage.setItem(key, value);
    },
  };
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

/** Whether the page can join a presenter channel through `factory` or `BroadcastChannel`. */
function canSync(factory: ChannelFactory | undefined): boolean {
  // The DOM types declare `BroadcastChannel` as always present; older browsers lack it.
  const channel: typeof BroadcastChannel | undefined = globalThis.BroadcastChannel;
  return factory !== undefined || channel !== undefined;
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
  const stage = document.createElement('div');
  stage.className = STAGE_CLASS;
  root.append(stage);

  const staticDisplay = (): Renderer => new StaticDisplay(stage, deck);
  const factory = options.createCanvasRenderer ?? createCanvasRenderer;
  const renderer: Renderer =
    mode === 'canvas'
      ? new FailoverRenderer({
          primary: (fail) =>
            factory({ deck, root: stage, view, params: parseDevParams(params), fail }),
          fallback: staticDisplay,
        })
      : staticDisplay();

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
      for (const listener of listeners) {
        try {
          listener(changed);
        } catch (error) {
          report(error);
        }
      }
    },
  });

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

  function goTo(position: Position | null): void {
    if (position === null) {
      return;
    }
    const target = navigator.target;
    navigator.request(
      { ...position, variant: target.variant },
      position.slide === target.slide ? 'step' : 'page',
    );
  }

  /** Posts the latest requested position, so the other windows of the deck follow it. */
  function sharePosition(): void {
    const { slide, step } = navigator.target;
    channel?.post({ type: 'position', position: { slide, step } });
  }

  /** Moves to `position` on this window's input and posts it to the other windows. */
  function moveAndShare(position: Position | null): void {
    if (position !== null) {
      goTo(position);
      sharePosition();
    }
  }

  /** → and ←; in the overview, they leave it for a neighbor of the slide it was entered from. */
  function stepBy(command: 'next' | 'prev'): void {
    const target = navigator.target;
    if (navigator.overview) {
      moveAndShare(overviewTarget(command, target, deck));
    } else {
      moveAndShare(command === 'next' ? next(target, deck) : prev(target, deck));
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
      moveAndShare(destination);
    }
  }

  const commands: Readonly<Record<Command, () => void>> = {
    next: () => stepBy('next'),
    prev: () => stepBy('prev'),
    first: () => moveAndShare({ slide: 0, step: 0 }),
    last: () => moveAndShare({ slide: deck.slides.length - 1, step: 0 }),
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

  /** Follows a position or a variant that another window of the deck posted. */
  function follow(message: SyncMessage): void {
    if (message.type === 'position') {
      goTo(clampPosition(message.position, deck));
    } else if (message.type === 'variant') {
      requestVariant(message.variant);
    }
  }

  /** Joins the channel of the current deck; `hello` asks the presenter for its position. */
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
        goTo(clampPosition(position, deck));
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
      sharePosition();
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
