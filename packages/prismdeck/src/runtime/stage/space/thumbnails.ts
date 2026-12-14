/**
 * Thumbnails of the spatial deck: a small mipmapped image of every card, step cards included,
 * from which a move draws the cards other than its live ones.
 *
 * A thumbnail is a card target (cardFrame) whose stage rectangle fits into THUMBNAIL_SIZE,
 * with the bleed of a live card around it and faded across it alike, so a thumbnail covers
 * the quad of a live card of the same step. When every card's thumbnail together would take
 * more than THUMBNAIL_BUDGET_BYTES of GPU memory, the size shrinks by sqrt(budget / needed),
 * down to THUMBNAIL_MIN_SIZE (thumbnailStageSize).
 *
 * A card is captured from a copy of its slide laid out over the stage on a shelf inside the
 * stage canvas (`div.thumbnail-shelf`, inert and hidden from assistive technology): a
 * drawable element need not be a direct child of the canvas, and the slide shown stays the
 * only slide among the canvas's children.
 *
 * Captures start once the deck's fonts have been prefetched (`start`) and run one card at a
 * time while the stage rests (the overview too), the card nearest the one the stage rests on
 * first. A timer of the window (CAPTURE_GAP_MS) puts the next card's slide on the shelf; the
 * paint that has painted every drawable of it, with no web font loading, uploads it, composes
 * the card into its thumbnail as the still frame shows it, and takes the slide off the shelf,
 * freeing its textures. A card whose snapshot did not upload is left uncaptured until the
 * stage rests again. Fonts that finish loading without repainting the shelf get it painted
 * again (`requestPaint`). The shelf's paints are kept out of what the stage counts as
 * changed (`notePaint`). A move or a slide being prepared drops the capture in progress
 * (`hold`). The canvas carries `data-thumbnails="<done>/<total>"`.
 *
 * Captured again: every card after a lost device (`lose`) or a change of the stage's CSS size
 * (`resize`); after a change of variant, each card as the captures reach it, its thumbnail in
 * the other variant drawn until then.
 */
import { type DeckData, type Variant, stepCount } from '../../../deck-data.ts';
import type { Position } from '../../deck/position.ts';
import type { Box, CssSize, ElementTextureStore, PassRecorder, Target } from '../backend.ts';
import {
  CARD_BLEED,
  THUMBNAIL_BUDGET_BYTES,
  THUMBNAIL_MIN_SIZE,
  THUMBNAIL_SIZE,
} from '../constants.ts';
import type { EffectColors } from '../hero-effects.ts';
import { PageLayer } from '../page-layer.ts';
import { type TexelSize, mipLevels } from '../texels.ts';
import type { ViewState } from '../types.ts';
import type { DeckSpace } from './arrangement.ts';
import {
  type CardFrame,
  CardList,
  type DeckCamera,
  type DrawnCard,
  Records,
  cardFrame,
  viewCard,
} from './card-pass.ts';
import { type Pose, length, subtract } from './math.ts';

export const THUMBNAIL_SHELF_CLASS = 'thumbnail-shelf';
/** `<done>/<total>` on the stage canvas: the cards captured in the current variant. */
export const THUMBNAILS_ATTRIBUTE = 'data-thumbnails';

/**
 * Wait before each capture, at rest: a capture uploads a slide and composes a thumbnail in
 * one paint, and the frames between two captures draw nothing else.
 */
const CAPTURE_GAP_MS = 100;
/** Bytes per texel of a thumbnail: rgba8unorm. */
const THUMBNAIL_TEXEL_BYTES = 4;
/**
 * The share a thumbnail's scale shrinks by while the bleed and the mip chain, which do not
 * scale exactly with the area, keep the thumbnails over the budget.
 */
const BUDGET_SHRINK = 0.995;

/** The scale that fits `css` into `box`. */
function fitInto(css: CssSize, box: TexelSize): number {
  return Math.min(box.width / css.width, box.height / css.height);
}

function stageTexels(css: CssSize, scale: number): TexelSize {
  return {
    width: Math.max(1, Math.round(css.width * scale)),
    height: Math.max(1, Math.round(css.height * scale)),
  };
}

/**
 * Bytes of GPU memory a thumbnail whose stage rectangle is `size` texels takes: its target,
 * the rectangle with the bleed around it, with a full mip chain, at 4 bytes per texel.
 */
export function thumbnailBytes(size: TexelSize): number {
  const bleed = Math.round(CARD_BLEED * size.height);
  const width = size.width + 2 * bleed;
  const height = size.height + 2 * bleed;
  let texels = 0;
  for (let level = 0; level < mipLevels(width, height); level += 1) {
    texels += Math.max(1, width >> level) * Math.max(1, height >> level);
  }
  return texels * THUMBNAIL_TEXEL_BYTES;
}

/** Texels per CSS px of the thumbnails of `cardCount` cards on a stage of `css` CSS px. */
function thumbnailScale(css: CssSize, cardCount: number): number {
  const fit = fitInto(css, THUMBNAIL_SIZE);
  const floor = fitInto(css, THUMBNAIL_MIN_SIZE);
  const needed = thumbnailBytes(stageTexels(css, fit)) * cardCount;
  if (needed <= THUMBNAIL_BUDGET_BYTES) {
    return fit;
  }
  let scale = fit * Math.sqrt(THUMBNAIL_BUDGET_BYTES / needed);
  while (
    scale > floor &&
    thumbnailBytes(stageTexels(css, scale)) * cardCount > THUMBNAIL_BUDGET_BYTES
  ) {
    scale *= BUDGET_SHRINK;
  }
  return Math.max(scale, floor);
}

/**
 * The texels of a thumbnail's stage rectangle on a stage of `css` CSS px, for a deck of
 * `cardCount` cards (every step card of every slide): the stage fitted into THUMBNAIL_SIZE,
 * scaled by sqrt(budget / needed) while the cards would need more than
 * THUMBNAIL_BUDGET_BYTES, never below the stage fitted into THUMBNAIL_MIN_SIZE.
 */
export function thumbnailStageSize(css: CssSize, cardCount: number): TexelSize {
  if (css.width <= 0 || css.height <= 0) {
    return { width: 1, height: 1 };
  }
  return stageTexels(css, thumbnailScale(css, cardCount));
}

/** How a thumbnail's target holds its card: cardFrame at the thumbnail's scale. */
export function thumbnailFrame(css: CssSize, cardCount: number): CardFrame {
  if (css.width <= 0 || css.height <= 0) {
    return cardFrame(css, 1);
  }
  return cardFrame(css, thumbnailScale(css, cardCount));
}

/**
 * Every card of `space`, `{ slide, step }`, from the nearest to the card at `from` out: the
 * earlier slide, then the earlier step, first on a tie.
 */
export function captureOrder(space: DeckSpace, from: Pose): readonly Position[] {
  const cards = space.cards.flatMap((stack, slide) =>
    stack.map((pose, step) => ({
      slide,
      step,
      distance: length(subtract(pose.position, from.position)),
    })),
  );
  return cards
    .toSorted((a, b) => a.distance - b.distance || a.slide - b.slide || a.step - b.step)
    .map(({ slide, step }) => ({ slide, step }));
}

/** The thumbnails of the deck's cards, as a move draws them. */
export interface ThumbnailSet {
  /** The thumbnail of `step` of `slide`; null when not captured yet. */
  texture(slide: number, step: number): GPUTexture | null;
  /** Cards captured in the current variant. */
  readonly done: number;
  /** Cards of the deck: every step card of every slide (stepCount), recap cards included. */
  readonly total: number;
}

/** A card a move draws from its thumbnail. */
export interface ThumbnailCard {
  readonly pose: Pose;
  readonly texture: GPUTexture;
  /** Its slide's gradient, which its edge glows with. */
  readonly gradient: EffectColors;
}

/** A ThumbnailCard that a ThumbnailList writes again each frame. */
interface WritableThumbnailCard extends ThumbnailCard {
  pose: Pose;
  texture: GPUTexture;
  gradient: EffectColors;
}

/**
 * The thumbnail cards of a frame, in a list refilled frame after frame: `clear` empties it,
 * and each card added is written into a record kept from an earlier frame (Records), so a
 * frame that holds no more cards than one before it makes none. `cards` lists them in the
 * order added. Records beyond a frame's count keep their last references until a larger
 * frame writes them, bounded by the largest frame.
 */
export class ThumbnailList {
  readonly cards: ThumbnailCard[] = [];
  readonly #records = new Records<WritableThumbnailCard>();

  /** Empties the list for the next frame: the cards handed out before are void then. */
  clear(): void {
    this.cards.length = 0;
    this.#records.reset();
  }

  /**
   * Adds the card at `pose` drawn from `texture`, its edge glowing in `gradient`. Returns the
   * card's record.
   */
  add(pose: Pose, texture: GPUTexture, gradient: EffectColors): ThumbnailCard {
    const card = this.#records.next() ?? this.#records.keep({ pose, texture, gradient });
    card.pose = pose;
    card.texture = texture;
    card.gradient = gradient;
    this.cards.push(card);
    return card;
  }
}

/** The poses of a slide missing from the space: none. */
const NO_POSES: readonly Pose[] = [];

/** Whether `live` holds step `step` of slide `slide`. */
function isLive(live: readonly Position[], slide: number, step: number): boolean {
  for (let index = 0; index < live.length; index += 1) {
    const card = live[index];
    if (card !== undefined && card.slide === slide && card.step === step) {
      return true;
    }
  }
  return false;
}

/**
 * The cards of `space` that have a thumbnail in `set`, but `live` (a move's live cards), each
 * with its slide's gradient in `gradients` (slideGradient, one per slide). Added to `into`, a
 * new list when it is not given, whose cards are returned.
 */
export function thumbnailCards(
  set: Pick<ThumbnailSet, 'texture'>,
  space: DeckSpace,
  live: readonly Position[],
  gradients: readonly EffectColors[],
  into: ThumbnailList = new ThumbnailList(),
): readonly ThumbnailCard[] {
  const stacks = space.cards;
  for (let slide = 0; slide < stacks.length; slide += 1) {
    const stack = stacks[slide] ?? NO_POSES;
    for (let step = 0; step < stack.length; step += 1) {
      const pose = stack[step];
      if (pose === undefined || isLive(live, slide, step)) {
        continue;
      }
      const texture = set.texture(slide, step);
      const gradient = gradients[slide];
      if (texture !== null && gradient !== undefined) {
        into.add(pose, texture, gradient);
      }
    }
  }
  return into.cards;
}

/**
 * `cards` as `camera` sees them, drawn over `box` (thumbnailFrame's quad), face and back at
 * `opacity`, the edge of each glowing with its gradient at `energy`, the move's energy; a card
 * out of view is left out. Added to `into`, a new list when it is not given, whose cards are
 * returned.
 */
export function thumbnailDraws(
  camera: DeckCamera,
  cards: readonly ThumbnailCard[],
  box: Box,
  opacity: number,
  energy: number,
  into: CardList = new CardList(),
): readonly DrawnCard[] {
  for (let index = 0; index < cards.length; index += 1) {
    const card = cards[index];
    const view = card === undefined ? null : viewCard(camera, card.pose, box);
    if (card !== undefined && view !== null) {
      into.add(view, card.texture, box, opacity, opacity, energy, card.gradient);
    }
  }
  return into.cards;
}

/** The GPU side of a capture, on the stage backend (`studio.ts`). */
export interface ThumbnailStudio {
  /** The store the shelved slide's drawables upload into. */
  readonly store: ElementTextureStore;
  /**
   * Copies the snapshot of every drawable of `layer` into its texture; returns the steps whose
   * texture holds a snapshot now.
   */
  upload(layer: PageLayer): ReadonlySet<number>;
  /** A mipmapped target of `size` texels. */
  createTarget(size: TexelSize): Target;
  deleteTarget(target: Target): void;
  /**
   * Draws `draw` into `target` over transparency, fades it across the bleed of `frame` and
   * fills its mip chain, in one frame.
   */
  compose(target: Target, frame: CardFrame, draw: (pass: PassRecorder) => void): void;
  /** Frees the textures of `layer` and takes it out of the DOM. */
  release(layer: PageLayer): void;
}

/**
 * Draws step `step` of `layer` into a pass over a card target laid out as `frame`, whose CSS
 * size is `frame.css`, as the still frame shows it: the stage rectangle starts at
 * `frame.bleedPx`.
 */
export type CardComposer = (
  pass: PassRecorder,
  layer: PageLayer,
  step: number,
  frame: CardFrame,
) => void;

export interface ThumbnailsOptions {
  readonly deck: DeckData;
  /** The view the stage rests on; null while anything moves, is prepared or cannot draw. */
  readonly resting: () => ViewState | null;
  /** The deck's cards on the stage as it is now. */
  readonly space: () => DeckSpace;
  /** The stage's size in CSS px. */
  readonly stage: () => CssSize;
  /** The studio of the device; null while it is lost. */
  readonly studio: () => ThumbnailStudio | null;
  /** Draws a card as the still frame shows it. */
  readonly compose: CardComposer;
}

/** The window's timers that space the captures. */
export type Timers = Pick<Window, 'setTimeout' | 'clearTimeout'>;

function cardKey({ slide, step }: Position): string {
  return `${slide}/${step}`;
}

/** A captured card: its target and the variant it shows. */
interface Thumbnail {
  readonly target: Target;
  readonly variant: Variant;
}

/** The slide on the shelf, waiting for the paint of every drawable. */
interface Shelf {
  readonly element: HTMLElement;
  readonly layer: PageLayer;
  readonly card: Position;
  readonly variant: Variant;
  readonly painted: Set<Element>;
}

/** Captures and keeps the thumbnails of the deck (see the module comment). */
export class Thumbnails implements ThumbnailSet {
  readonly total: number;
  readonly #options: ThumbnailsOptions;
  /**
   * The captured cards by slide, then by step; null where none is captured. Made once for the
   * deck, so a frame looks a card up without building a key.
   */
  readonly #cards: (Thumbnail | null)[][];
  #canvas: HTMLCanvasElement | null = null;
  #timers: Timers | null = null;
  #shelf: Shelf | null = null;
  #timer = 0;
  /** Whether the deck's fonts have been prefetched, so captures may run. */
  #started = false;
  /** The variant of the latest view the stage rested on, which `done` counts. */
  #variant: Variant | null = null;
  /** Cards that did not upload while the stage rests; taken again at the next rest. */
  readonly #missed = new Set<string>();
  /** The shelf that waits for the web fonts loading now, to be painted again after them. */
  #fontsAwaited: Shelf | null = null;

  constructor(options: ThumbnailsOptions) {
    this.#options = options;
    this.total = options.deck.slides.reduce((count, slide) => count + stepCount(slide), 0);
    this.#cards = options.deck.slides.map((slide) =>
      Array.from({ length: stepCount(slide) }, () => null),
    );
  }

  get done(): number {
    let done = 0;
    for (const stack of this.#cards) {
      for (const card of stack) {
        if (card !== null && card.variant === this.#variant) {
          done += 1;
        }
      }
    }
    return done;
  }

  texture(slide: number, step: number): GPUTexture | null {
    return this.#cards[slide]?.[step]?.target.texture ?? null;
  }

  /** Shelves slides in `canvas` and spaces the captures with `timers`. */
  attach(canvas: HTMLCanvasElement, timers: Timers): void {
    this.#canvas = canvas;
    this.#timers = timers;
    this.#publish();
  }

  /** Lets the captures run: the deck's fonts have been prefetched. */
  start(): void {
    this.#started = true;
    this.wake();
  }

  /**
   * Schedules the next capture when the stage rests and a card is not captured in its
   * variant yet. The stage calls it whenever it may have come to rest.
   */
  wake(): void {
    const view = this.#options.resting();
    if (view !== null && view.variant !== this.#variant) {
      this.#variant = view.variant;
      this.#publish();
    }
    const timers = this.#timers;
    if (
      !this.#started ||
      view === null ||
      timers === null ||
      this.#timer !== 0 ||
      this.#shelf !== null ||
      this.#nextCard(view) === null
    ) {
      return;
    }
    this.#timer = timers.setTimeout(this.#onTimer, CAPTURE_GAP_MS);
  }

  /**
   * Stops the captures (a move starts, a slide is prepared) and empties the shelf. The cards
   * that did not upload are taken again once the stage rests.
   */
  hold(): void {
    this.#clearTimer();
    this.#dropShelf(this.#options.studio());
    this.#missed.clear();
  }

  /**
   * Notes the drawables of the shelf that a `paint` event reported in `changed`, and returns
   * the others, which are the stage's.
   */
  notePaint(changed: Iterable<Element>): Set<Element> {
    const others = new Set<Element>();
    for (const element of changed) {
      if (element.closest(`.${THUMBNAIL_SHELF_CLASS}`) === null) {
        others.add(element);
      } else {
        this.#shelf?.painted.add(element);
      }
    }
    return others;
  }

  /**
   * Captures the card on the shelf once every drawable of its slide has been painted and no
   * web font loads (once they have loaded, the shelf is painted again), then takes the slide
   * off the shelf and schedules the next card. A card whose snapshot did not upload keeps the
   * thumbnail it had, if any, and is not counted. Called in a `paint` event, after notePaint.
   * Returns whether it captured the card.
   */
  capture(): boolean {
    const shelf = this.#shelf;
    const studio = this.#options.studio();
    const canvas = this.#canvas;
    if (shelf === null || studio === null || canvas === null) {
      return false;
    }
    if (!shelf.layer.drawables.every((element) => shelf.painted.has(element))) {
      return false;
    }
    if (canvas.ownerDocument.fonts.status === 'loading') {
      this.#repaintAfterFonts(canvas, shelf);
      return false;
    }
    const { card } = shelf;
    const captured = studio.upload(shelf.layer).has(card.step);
    if (captured) {
      const frame = thumbnailFrame(this.#options.stage(), this.total);
      let target = this.#card(card)?.target;
      if (
        target === undefined ||
        target.width !== frame.target.width ||
        target.height !== frame.target.height
      ) {
        if (target !== undefined) {
          studio.deleteTarget(target);
        }
        target = studio.createTarget(frame.target);
      }
      // Kept before composing, so a failing composition still frees the target later.
      this.#setCard(card, { target, variant: shelf.variant });
      const { layer } = shelf;
      studio.compose(target, frame, (pass) => {
        this.#options.compose(pass, layer, card.step, frame);
      });
    } else {
      this.#missed.add(cardKey(card));
    }
    this.#dropShelf(studio);
    this.#publish();
    this.wake();
    return captured;
  }

  /** The stage changed its CSS size: every thumbnail shows the old layout of its card. */
  resize(): void {
    this.hold();
    const studio = this.#options.studio();
    if (studio !== null) {
      for (const stack of this.#cards) {
        for (const card of stack) {
          if (card !== null) {
            studio.deleteTarget(card.target);
          }
        }
      }
    }
    this.#clearCards();
    this.#publish();
  }

  /** Forgets every thumbnail and the capture in progress: the device took their textures. */
  lose(): void {
    this.#clearTimer();
    this.#dropShelf(null);
    this.#clearCards();
    this.#missed.clear();
    this.#publish();
  }

  /** Frees every thumbnail and stops for good. */
  dispose(): void {
    this.#started = false;
    this.resize();
    this.#canvas = null;
    this.#timers = null;
  }

  readonly #onTimer = (): void => {
    this.#timer = 0;
    const view = this.#options.resting();
    const canvas = this.#canvas;
    const studio = this.#options.studio();
    if (view === null || canvas === null || studio === null || this.#shelf !== null) {
      return;
    }
    const card = this.#nextCard(view);
    if (card === null) {
      return;
    }
    const element = canvas.ownerDocument.createElement('div');
    element.className = THUMBNAIL_SHELF_CLASS;
    element.inert = true;
    element.setAttribute('aria-hidden', 'true');
    canvas.append(element);
    const layer = new PageLayer({
      canvas,
      deck: this.#options.deck,
      view: { ...card, variant: view.variant },
      store: studio.store,
    });
    element.append(layer.root);
    this.#shelf = { element, layer, card, variant: view.variant, painted: new Set() };
  };

  /**
   * The nearest card to `view` not captured in its variant, but for the cards that did not
   * upload in this rest; null when none.
   */
  #nextCard(view: ViewState): Position | null {
    const space = this.#options.space();
    const stack = space.cards[view.slide];
    const from = stack?.[view.step] ?? stack?.[0];
    if (from === undefined) {
      return null;
    }
    for (const card of captureOrder(space, from)) {
      if (this.#card(card)?.variant !== view.variant && !this.#missed.has(cardKey(card))) {
        return card;
      }
    }
    return null;
  }

  /**
   * Paints the shelf again once the web fonts loading now have loaded: they may change none of
   * its drawables, and then no paint would come to capture it.
   */
  #repaintAfterFonts(canvas: HTMLCanvasElement, shelf: Shelf): void {
    if (this.#fontsAwaited === shelf) {
      return;
    }
    this.#fontsAwaited = shelf;
    const repaint = (): void => {
      if (this.#fontsAwaited === shelf) {
        this.#fontsAwaited = null;
      }
      if (this.#shelf === shelf && this.#canvas === canvas) {
        canvas.requestPaint();
      }
    };
    canvas.ownerDocument.fonts.ready.then(repaint, repaint);
  }

  /** Takes the slide off the shelf; frees its textures through `studio` when given. */
  #dropShelf(studio: ThumbnailStudio | null): void {
    const shelf = this.#shelf;
    if (shelf === null) {
      return;
    }
    this.#shelf = null;
    if (studio === null) {
      // The device is lost: its textures went with it.
      shelf.layer.root.remove();
    } else {
      studio.release(shelf.layer);
    }
    shelf.element.remove();
  }

  /** The captured card at `card`; null when none is. */
  #card({ slide, step }: Position): Thumbnail | null {
    return this.#cards[slide]?.[step] ?? null;
  }

  #setCard({ slide, step }: Position, thumbnail: Thumbnail): void {
    const stack = this.#cards[slide];
    if (stack !== undefined) {
      stack[step] = thumbnail;
    }
  }

  /** Forgets every captured card, keeping the arrays. */
  #clearCards(): void {
    for (const stack of this.#cards) {
      stack.fill(null);
    }
  }

  #clearTimer(): void {
    if (this.#timer !== 0) {
      this.#timers?.clearTimeout(this.#timer);
      this.#timer = 0;
    }
  }

  #publish(): void {
    this.#canvas?.setAttribute(THUMBNAILS_ATTRIBUTE, `${this.done}/${this.total}`);
  }
}
