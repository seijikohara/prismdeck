/**
 * The cards of the spatial deck: where a card lands on the stage as a camera sees it, which
 * of its sides faces the camera, how strongly it shows, and the draws the backend records
 * for it (`PassRecorder.cards`).
 *
 * Every card is the size of the stage, and its pose is that of the stage's rectangle. Its page
 * is composed into a card target with a bleed of CARD_BLEED stage heights around that
 * rectangle (cardFrame), so what runs past the stage (the hero slab and its bloom) is kept,
 * and the target's alpha fades to 0 across the bleed (`FrameRecorder.fadeBleed`), so a card in
 * flight ends in a fade rather than on a straight line. The target keeps a mip chain, so a
 * card seen small or at a slant stays smooth, and its face is drawn through cardTransform over
 * the stage rectangle grown by the bleed.
 *
 * A card seen from behind shows its back: a dark glass plate the size of the stage rectangle
 * with a faint rim, whose light fades out across the bleed, never its page mirrored. A card
 * that turns over (a change of variant, `cardFlipFaces`) carries a page on each side, and the
 * one that faces the eye is drawn over the plate.
 *
 * During a move, a card's edge glows with its slide's gradient (slideGradient) in proportion to
 * the move's energy, which is 0 at both ends, so a card at rest shows no glow: the glow lies
 * across the bleed, strongest at the card's edge, under the page's own fade there.
 *
 * A card with a corner of its drawn quad nearer the eye than CAMERA_NEAR_W, or behind it, is
 * not drawn (viewCard returns null), and one whose nearest corner is nearer than NEAR_FADE_W
 * fades out toward that limit (nearFade), so a card that comes near the eye fades rather than
 * pops. No depth buffer orders the cards: the caller draws them back to front (byDepth).
 *
 * A frame reuses the objects it hands the backend: a camera made on DeckCameraStorage writes
 * each card's view into a record kept with its own matrix, a CardList writes the cards of a
 * frame into records it keeps, and a DrawList writes their draws, glows included, into
 * records it keeps. Each is refilled from its first record frame after frame and grows only
 * when a frame holds more than any frame before it, so a frame allocates none of them. The
 * records of a frame are void once the next frame refills them; the backend reads them during
 * its call only (`PassRecorder.cards`).
 */
import { PRESETS } from '../../../config/presets.ts';
import type { PageMoveId, SlideData } from '../../../deck-data.ts';
import type { FixedMoveId } from '../../deck/moves.ts';
import type { Box, CssSize, StageBackend, Target } from '../backend.ts';
import { hexToSrgb } from '../color.ts';
import { CAMERA_NEAR_W, CARD_BLEED } from '../constants.ts';
import type { EffectColors } from '../hero-effects.ts';
import type { TexelSize } from '../texels.ts';
import { deckPerspectivePx } from './arrangement.ts';
import { smootherstep } from './flights.ts';
import {
  type CameraView,
  type Mat4,
  type Pose,
  type Vec3,
  NO_TURN,
  cameraView,
  cardTransform,
  screenProjection,
} from './math.ts';

/** Any move the camera can make. */
type MoveId = PageMoveId | FixedMoveId;

/** The pose a camera's storage starts from, before its first frame writes it. */
const ORIGIN: Pose = { position: [0, 0, 0], rotation: NO_TURN, scale: 1 };

/** The unit square a card's transform maps onto the stage: the stage rectangle of a card. */
const UNIT_BOX: Box = { x: 0, y: 0, width: 1, height: 1 };

/** The plate of a card's back: dark glass, its color and opacity (premultiplied to draw). */
export const CARD_BACK_RGB: Vec3 = [0.04, 0.05, 0.07];
export const CARD_BACK_ALPHA = 0.78;
/** The rim of a card's back: a faint light line around the plate. */
export const CARD_BACK_RIM_RGB: Vec3 = [0.62, 0.66, 0.74];
export const CARD_BACK_RIM_ALPHA = 0.35;
/** The rim's width, in CSS px of the card. */
export const CARD_BACK_RIM_PX = 3;

/**
 * Perspective w of a card's nearest corner below which the card starts to fade out, down to
 * nothing at CAMERA_NEAR_W (nearFade): a card that close is magnified fourfold or more and
 * passes the screen's edge or the eye within a few frames.
 */
export const NEAR_FADE_W = 0.25;

/** Travel (0..1, eased progress) at which a move hands the view from one card to the other. */
const HANDOVER_TRAVEL = 0.5;

/** Corners of the unit square, for the depths of a card's quad. */
const CORNERS = 4;
/** Floats of a 4×4 matrix. */
const MAT4_FLOATS = 16;
/** The center of the unit square on either axis. */
const SQUARE_CENTER = 0.5;
/** Entries of a column-major 4×4 matrix's translation column. */
const TRANSLATION_X = 12;
const TRANSLATION_Y = 13;

/**
 * How much of a card shows, 0..1, for the perspective w of its nearest corner: 1 at
 * NEAR_FADE_W and farther, 0 at CAMERA_NEAR_W and nearer, a smoothstep in between.
 */
export function nearFade(nearest: number): number {
  const x = Math.min(Math.max((nearest - CAMERA_NEAR_W) / (NEAR_FADE_W - CAMERA_NEAR_W), 0), 1);
  return x * x * (3 - 2 * x);
}

/** The colors of the full spectrum, in the order slides take them. */
const SPECTRUM = PRESETS.neon.colors.spectrum;
/** The gradient of a spectrum slide: the spectrum's first color to its last. */
const SPECTRUM_GRADIENT: EffectColors = {
  a: hexToSrgb(SPECTRUM[0] ?? ''),
  b: hexToSrgb(SPECTRUM.at(-1) ?? ''),
};

/**
 * The gradient of `slide`, sRGB-encoded as CSS blends it: its accent pair, or the ends of the
 * spectrum for a slide that uses the full spectrum.
 */
export function slideGradient(slide: Pick<SlideData, 'accent' | 'spectrum'>): EffectColors {
  if (slide.spectrum) {
    return SPECTRUM_GRADIENT;
  }
  return { a: hexToSrgb(slide.accent.a), b: hexToSrgb(slide.accent.b) };
}

/** The glow along a card's edge during a move. */
export interface CardGlow {
  /** 0..1: the glow's strength, which follows the move's energy; 0 at rest. */
  readonly strength: number;
  /** The card's slide gradient (slideGradient), from the card's left edge to its right. */
  readonly gradient: EffectColors;
}

/** How a card target holds a card: the stage rectangle and the bleed around it. */
export interface CardFrame {
  /** The target's size: the stage rectangle in texels plus the bleed on each side. */
  readonly target: TexelSize;
  /** The bleed on each side, in texels of the target (a whole number). */
  readonly bleedTexels: number;
  /** The bleed on each side, in CSS px of the stage, per axis. */
  readonly bleedPx: { readonly x: number; readonly y: number };
  /** The target's size in CSS px: the stage grown by the bleed. */
  readonly css: CssSize;
  /** The drawn quad in the card's unit square: the stage rectangle grown by the bleed. */
  readonly box: Box;
}

/**
 * The card target of a stage of `stage` CSS px at `density` texels per CSS px: the stage
 * rectangle in whole texels, and CARD_BLEED stage heights around it rounded to whole texels,
 * so the rectangle's texels are those of a target without a bleed, moved.
 */
export function cardFrame(stage: CssSize, density: number): CardFrame {
  const width = Math.max(1, Math.round(stage.width * density));
  const height = Math.max(1, Math.round(stage.height * density));
  const bleedTexels = Math.round(CARD_BLEED * height);
  const bleedPx = {
    x: (bleedTexels * stage.width) / width,
    y: (bleedTexels * stage.height) / height,
  };
  const shareX = stage.width > 0 ? bleedPx.x / stage.width : 0;
  const shareY = stage.height > 0 ? bleedPx.y / stage.height : 0;
  return {
    target: { width: width + 2 * bleedTexels, height: height + 2 * bleedTexels },
    bleedTexels,
    bleedPx,
    css: { width: stage.width + 2 * bleedPx.x, height: stage.height + 2 * bleedPx.y },
    box: { x: -shareX, y: -shareY, width: 1 + 2 * shareX, height: 1 + 2 * shareY },
  };
}

/**
 * Records kept from frame to frame: `next` hands them out in order from the first after
 * `reset`, and a record made because every kept one is in use joins them (`keep`). Records
 * beyond a frame's count keep their last references (textures, gradients, views) until a
 * larger frame writes them, so what they hold is bounded by the largest frame.
 */
export class Records<T> {
  readonly #kept: T[] = [];
  #used = 0;

  /** Frees every record for the next frame: the records handed out before are void then. */
  reset(): void {
    this.#used = 0;
  }

  /** The next kept record, now in use; undefined while every kept record is in use. */
  next(): T | undefined {
    const record = this.#kept[this.#used];
    if (record !== undefined) {
      this.#used += 1;
    }
    return record;
  }

  /** Keeps `record`, made because every kept record was in use, as in use; returns it. */
  keep(record: T): T {
    this.#kept.push(record);
    this.#used += 1;
    return record;
  }
}

/** A DeckCamera whose fields deckCamera writes again each frame. */
type WritableDeckCamera = { -readonly [Key in keyof DeckCamera]: DeckCamera[Key] };

/** A CardView whose fields viewCard writes again each frame, over a matrix of its own. */
interface WritableCardView extends CardView {
  front: boolean;
  depth: number;
  nearest: number;
}

/** What a camera made every frame writes into, so that a frame allocates no matrix and no view. */
export interface DeckCameraStorage {
  readonly projection: Mat4;
  readonly view: CameraView;
  /** The camera deckCamera writes and returns, holding `projection`, `view` and `views`. */
  readonly camera: WritableDeckCamera;
  /**
   * The views that viewCard writes the cards of one frame into, each with a transform of its
   * own, reused frame after frame; deckCamera frees them for its frame. Views beyond a frame's
   * count keep their last numbers until a larger frame writes them (Records).
   */
  readonly views: Records<WritableCardView>;
}

/** Storage for deckCamera, kept by a renderer across frames. */
export function deckCameraStorage(): DeckCameraStorage {
  const projection = new Float32Array(MAT4_FLOATS);
  const view = cameraView(ORIGIN);
  const views = new Records<WritableCardView>();
  return {
    projection,
    view,
    views,
    camera: {
      pose: ORIGIN,
      stage: { width: 0, height: 0 },
      perspectivePx: 0,
      projection,
      view,
      views,
    },
  };
}

/** A camera of the deck on a stage, prepared once per frame for viewCard. */
export interface DeckCamera {
  readonly pose: Pose;
  readonly stage: CssSize;
  /** The distance of the CSS `perspective()`, in CSS px (deckPerspectivePx). */
  readonly perspectivePx: number;
  /** screenProjection of the stage. */
  readonly projection: Mat4;
  /** cameraView of the pose, shared by every card of the frame. */
  readonly view: CameraView;
  /**
   * The views viewCard writes each card into when no matrix is given; without them, it makes
   * a view and a matrix per card.
   */
  readonly views?: Records<WritableCardView>;
}

/**
 * The camera at `pose` on `stage`. With `storage`, the camera is `storage.camera`, written
 * again: it writes its projection and view into `storage` and hands viewCard its views, freed
 * for this frame; the camera and the card views of the frame before are void then.
 */
export function deckCamera(pose: Pose, stage: CssSize, storage?: DeckCameraStorage): DeckCamera {
  const perspectivePx = deckPerspectivePx(stage);
  if (storage === undefined) {
    return {
      pose,
      stage,
      perspectivePx,
      projection: screenProjection(stage, perspectivePx),
      view: cameraView(pose),
    };
  }
  storage.views.reset();
  screenProjection(stage, perspectivePx, storage.projection);
  cameraView(pose, storage.view);
  const camera = storage.camera;
  camera.pose = pose;
  camera.stage = stage;
  camera.perspectivePx = perspectivePx;
  return camera;
}

/** A card as a camera sees it. */
export interface CardView {
  /** The unit square to canvas CSS px (homogeneous): the transform its face is drawn through. */
  readonly transform: Mat4;
  /** Whether the card turns its face to the eye; otherwise its back. */
  readonly front: boolean;
  /** The perspective w at the stage rectangle's center: the larger, the farther from the eye. */
  readonly depth: number;
  /** The perspective w of the drawn quad's corner nearest the eye (nearFade). */
  readonly nearest: number;
}

/** The perspective w that `transform` gives the point (x, y) of the unit square. */
function depthAt(transform: Mat4, x: number, y: number): number {
  return (transform[3] ?? 0) * x + (transform[7] ?? 0) * y + (transform[15] ?? 0);
}

/**
 * The card at `card` (the size of the stage) as `camera` sees it, drawn over `drawn` (a box of
 * its unit square: the stage rectangle, or that grown by the bleed); null when a corner of
 * `drawn` lies nearer the eye than CAMERA_NEAR_W, or behind it. The depth is that of the stage
 * rectangle's center. With `transform`, the transform goes into it and the view is a new
 * object. Without it, a camera on reused storage writes the view, transform included, into
 * the next of its views, so it allocates nothing per frame; a camera without storage makes a
 * view and a matrix.
 */
export function viewCard(
  camera: DeckCamera,
  card: Pose,
  drawn: Box = UNIT_BOX,
  transform?: Mat4,
): CardView | null {
  const views = transform === undefined ? camera.views : undefined;
  // A view made because every kept one is in use is kept too, also for a card out of view.
  const record = views === undefined ? undefined : (views.next() ?? views.keep(blankView()));
  const matrix = cardTransform(
    camera.projection,
    camera.stage,
    camera.view,
    card,
    camera.stage,
    transform ?? record?.transform ?? new Float32Array(MAT4_FLOATS),
  );
  let nearest = Number.POSITIVE_INFINITY;
  for (let corner = 0; corner < CORNERS; corner += 1) {
    const x = drawn.x + (corner % 2) * drawn.width;
    const y = drawn.y + Math.floor(corner / 2) * drawn.height;
    nearest = Math.min(nearest, depthAt(matrix, x, y));
  }
  if (nearest < CAMERA_NEAR_W) {
    return null;
  }
  const front = facesTheEye(matrix);
  // w runs linearly over the square, so its center's is the mean of its corners'.
  const depth = depthAt(matrix, SQUARE_CENTER, SQUARE_CENTER);
  if (record === undefined) {
    return { transform: matrix, front, depth, nearest };
  }
  record.front = front;
  record.depth = depth;
  record.nearest = nearest;
  return record;
}

/** A view for a camera's storage to keep, before viewCard first writes it. */
function blankView(): WritableCardView {
  return { transform: new Float32Array(MAT4_FLOATS), front: true, depth: 0, nearest: 0 };
}

/**
 * Whether the unit square under `transform`, every corner in front of the eye, turns its face
 * to the eye: its projection keeps the square's turn on a screen whose y grows downward (the
 * cross product of its x and y edges is positive). Seen from behind, the projection is
 * mirrored; seen edge-on, it has no area.
 */
function facesTheEye(transform: Mat4): boolean {
  const xx = transform[0] ?? 0;
  const xy = transform[1] ?? 0;
  const yx = transform[4] ?? 0;
  const yy = transform[5] ?? 0;
  const tx = transform[TRANSLATION_X] ?? 0;
  const ty = transform[TRANSLATION_Y] ?? 0;
  const origin = depthAt(transform, 0, 0);
  const right = depthAt(transform, 1, 0);
  const down = depthAt(transform, 0, 1);
  const originX = tx / origin;
  const originY = ty / origin;
  const rightX = (xx + tx) / right - originX;
  const rightY = (xy + ty) / right - originY;
  const downX = (yx + tx) / down - originX;
  const downY = (yy + ty) / down - originY;
  return rightX * downY - rightY * downX > 0;
}

/** How a move is going: its eased progress and its energy. */
export interface FlightState {
  /** smootherstep of the progress: 0 at the start, 1 at the end. */
  readonly travel: number;
  readonly energy: number;
}

/**
 * Opacities of the two live cards of a move between cards. The view belongs to the card the
 * camera leaves until the middle of the move and to the card it flies to after it; the other
 * card shows with the move's energy, which is 0 at both ends, so neither card pops in or out.
 */
export function liveCardOpacities(state: FlightState): {
  readonly from: number;
  readonly to: number;
} {
  return { from: liveCardOpacity('from', state), to: liveCardOpacity('to', state) };
}

/** The opacity of the live card on `side` of a move (liveCardOpacities), allocating nothing. */
function liveCardOpacity(side: CardMaskSide, { travel, energy }: FlightState): number {
  const leaving = travel < HANDOVER_TRAVEL;
  if (side === 'from') {
    return leaving ? 1 : energy;
  }
  return leaving ? energy : 1;
}

/**
 * The opacity of the cards that are not live, at progress t of `move` whose energy is
 * `energy`: the energy, which is 0 at both ends of a move between cards, so the frames at rest
 * show the page alone. The overview shows every card in full, so a move into it brings them
 * to full opacity by its end (smootherstep of t, or the energy where that is higher), and a
 * move out of it fades them from full opacity alike. At rest in the overview they show in
 * full.
 */
export function otherCardsOpacity(move: MoveId, t: number, energy: number): number {
  if (move === 'overview-enter') {
    return Math.max(energy, smootherstep(Math.min(Math.max(t, 0), 1)));
  }
  if (move === 'overview-leave') {
    return Math.max(energy, smootherstep(Math.min(Math.max(1 - t, 0), 1)));
  }
  return energy;
}

/**
 * Which cells of a page move's effect a live card's face hides: the card left ('from') the
 * cells that have departed, the card flown to ('to') those that have not arrived yet.
 */
export type CardMaskSide = 'from' | 'to';

/** A card to draw: a live card, or one of the other cards from its thumbnail. */
export interface DrawnCard {
  readonly view: CardView;
  /** The texture of its face: a card target or a thumbnail. */
  readonly face: GPUTexture;
  /** The drawn quad of its face in its unit square: its target's CardFrame box. */
  readonly box: Box;
  /** The opacity of its face. */
  readonly opacity: number;
  /** The strength (0..1 of the plate's opacity) of its back. */
  readonly back: number;
  /** Its edge glow, at the move's energy; cardDraws fades it with the card. */
  readonly glow: CardGlow;
  /**
   * The page on its back, for a card that turns over: its texture and the card as seen with
   * that page's side to the front. Without it the back is the plate alone.
   */
  readonly reverse?: CardReverse | undefined;
  /** The cells its face hides in a move that draws an effect layer (liveCards). */
  readonly mask?: CardMaskSide | undefined;
}

/** The page on the back of a card that turns over (DrawnCard.reverse). */
interface CardReverse {
  readonly view: CardView;
  readonly face: GPUTexture;
}

/** One draw of a card: a page through a view, or the plate of its back. */
export type CardDraw =
  | {
      readonly kind: 'face';
      readonly face: GPUTexture;
      readonly view: CardView;
      readonly box: Box;
      readonly opacity: number;
      /** The edge glow drawn under the face. */
      readonly glow: CardGlow;
      /** Hides the cells of the frame's effect that are not on this card. */
      readonly mask?: CardMaskSide | undefined;
    }
  | {
      readonly kind: 'back';
      readonly view: CardView;
      readonly box: Box;
      readonly strength: number;
      /** The edge glow drawn under the plate. */
      readonly glow: CardGlow;
    };

/** A CardGlow that a kept record writes again each frame. */
interface WritableGlow extends CardGlow {
  strength: number;
  gradient: EffectColors;
}

/** A DrawnCard that a CardList writes again each frame. */
interface WritableDrawnCard extends DrawnCard {
  view: CardView;
  face: GPUTexture;
  box: Box;
  opacity: number;
  back: number;
  readonly glow: WritableGlow;
  reverse: CardReverse | undefined;
  mask: CardMaskSide | undefined;
}

/** A CardReverse that a CardList writes again each frame. */
interface WritableReverse extends CardReverse {
  view: CardView;
  face: GPUTexture;
}

/** The draw of a card's face (CardDraw) that a DrawList writes again each frame. */
interface WritableFaceDraw {
  readonly kind: 'face';
  face: GPUTexture;
  view: CardView;
  box: Box;
  opacity: number;
  readonly glow: WritableGlow;
  mask: CardMaskSide | undefined;
}

/** The draw of a card's plate (CardDraw) that a DrawList writes again each frame. */
interface WritableBackDraw {
  readonly kind: 'back';
  view: CardView;
  box: Box;
  strength: number;
  readonly glow: WritableGlow;
}

/**
 * The cards of a frame, in a list refilled frame after frame: `clear` empties it, and each
 * card added is written into a record kept from an earlier frame (Records), so a frame that
 * holds no more cards than one before it makes none. `cards` lists the cards in the order
 * added; the renderer sorts it in place. Records beyond a frame's count keep their last
 * references until a larger frame writes them, bounded by the largest frame.
 */
export class CardList {
  readonly cards: DrawnCard[] = [];
  readonly #records = new Records<WritableDrawnCard>();
  readonly #reverses = new Records<WritableReverse>();

  /** Empties the list for the next frame: the cards handed out before are void then. */
  clear(): void {
    this.cards.length = 0;
    this.#records.reset();
    this.#reverses.reset();
  }

  /**
   * Adds a card seen through `view` with `face` over `box` at `opacity`, its back at `back`,
   * its edge glowing with `gradient` at `glow`, hiding the cells of side `mask` when given.
   * Returns the card's record.
   */
  add(
    view: CardView,
    face: GPUTexture,
    box: Box,
    opacity: number,
    back: number,
    glow: number,
    gradient: EffectColors,
    mask?: CardMaskSide,
  ): DrawnCard {
    return this.#add(view, face, box, opacity, back, glow, gradient, mask);
  }

  /**
   * Adds a card that turns over: as `add`, in full, with the page `reverseFace` on its back,
   * seen with that side to the front through `reverseView`. Returns the card's record.
   */
  addTurned(
    view: CardView,
    face: GPUTexture,
    box: Box,
    back: number,
    glow: number,
    gradient: EffectColors,
    reverseView: CardView,
    reverseFace: GPUTexture,
  ): DrawnCard {
    const card = this.#add(view, face, box, 1, back, glow, gradient, undefined);
    const reverse =
      this.#reverses.next() ?? this.#reverses.keep({ view: reverseView, face: reverseFace });
    reverse.view = reverseView;
    reverse.face = reverseFace;
    card.reverse = reverse;
    return card;
  }

  #add(
    view: CardView,
    face: GPUTexture,
    box: Box,
    opacity: number,
    back: number,
    glow: number,
    gradient: EffectColors,
    mask: CardMaskSide | undefined,
  ): WritableDrawnCard {
    const card =
      this.#records.next() ??
      this.#records.keep({
        view,
        face,
        box,
        opacity,
        back,
        glow: { strength: glow, gradient },
        reverse: undefined,
        mask,
      });
    card.view = view;
    card.face = face;
    card.box = box;
    card.opacity = opacity;
    card.back = back;
    card.glow.strength = glow;
    card.glow.gradient = gradient;
    card.reverse = undefined;
    card.mask = mask;
    this.cards.push(card);
    return card;
  }
}

/**
 * The draws of a frame's cards (CardDraw), in a list refilled frame after frame: `clear`
 * empties it, and each draw added is written, with its glow, into a record of its kind kept
 * from an earlier frame (Records). `draws` lists the draws in the order added. Records beyond
 * a frame's count keep their last references until a larger frame writes them, bounded by the
 * largest frame.
 */
export class DrawList {
  readonly draws: CardDraw[] = [];
  readonly #faces = new Records<WritableFaceDraw>();
  readonly #backs = new Records<WritableBackDraw>();

  /** Empties the list for the next frame: the draws handed out before are void then. */
  clear(): void {
    this.draws.length = 0;
    this.#faces.reset();
    this.#backs.reset();
  }

  /**
   * Adds the draw of `face` through `view` over `box` at `opacity`, over its edge glow in
   * `gradient` at `glow`, hiding the cells of side `mask` when given.
   */
  face(
    face: GPUTexture,
    view: CardView,
    box: Box,
    opacity: number,
    glow: number,
    gradient: EffectColors,
    mask: CardMaskSide | undefined,
  ): void {
    const draw =
      this.#faces.next() ??
      this.#faces.keep({
        kind: 'face',
        face,
        view,
        box,
        opacity,
        glow: { strength: glow, gradient },
        mask,
      });
    draw.face = face;
    draw.view = view;
    draw.box = box;
    draw.opacity = opacity;
    draw.glow.strength = glow;
    draw.glow.gradient = gradient;
    draw.mask = mask;
    this.draws.push(draw);
  }

  /** Adds the draw of the plate seen through `view` over `box` at `strength`, over its glow. */
  back(view: CardView, box: Box, strength: number, glow: number, gradient: EffectColors): void {
    const draw =
      this.#backs.next() ??
      this.#backs.keep({ kind: 'back', view, box, strength, glow: { strength: glow, gradient } });
    draw.view = view;
    draw.box = box;
    draw.strength = strength;
    draw.glow.strength = glow;
    draw.glow.gradient = gradient;
    this.draws.push(draw);
  }
}

/** The textures of a move's two live cards: the card it leaves and the card it flies to. */
export interface LiveFaces {
  readonly from: GPUTexture;
  readonly to: GPUTexture;
}

/** The slide gradients (slideGradient) of a move's two live cards. */
export interface LiveGradients {
  readonly from: EffectColors;
  readonly to: EffectColors;
}

/** Where a move's two live cards stand in the deck. */
export interface LivePoses {
  readonly from: Pose;
  readonly to: Pose;
}

/**
 * The two live cards of a move as `camera` sees them, drawn over `frame`'s quad: the card
 * left at `poses.from` and the card flown to at `poses.to`, at liveCardOpacities, the back of
 * each at the energy times its opacity, and the edge of each glowing with its gradient in
 * `gradients` at the energy. A card out of view or at no opacity is left out. In a
 * move that draws an effect layer (`masked`), the card left hides the cells that have
 * departed and the card flown to those that have not arrived yet. The cards are added to
 * `into`, a new list when it is not given, whose cards are returned.
 */
export function liveCards(
  camera: DeckCamera,
  poses: LivePoses,
  frame: Pick<CardFrame, 'box'>,
  faces: LiveFaces,
  state: FlightState,
  gradients: LiveGradients,
  masked = false,
  into: CardList = new CardList(),
): readonly DrawnCard[] {
  appendLiveCard(
    into,
    camera,
    poses.from,
    frame,
    faces.from,
    liveCardOpacity('from', state),
    state.energy,
    gradients.from,
    masked ? 'from' : undefined,
  );
  appendLiveCard(
    into,
    camera,
    poses.to,
    frame,
    faces.to,
    liveCardOpacity('to', state),
    state.energy,
    gradients.to,
    masked ? 'to' : undefined,
  );
  return into.cards;
}

/**
 * Adds to `into` the live card at `pose` with `face` at `opacity` (liveCardOpacities), its
 * back at `energy` times its opacity and its edge glowing with `gradient` at `energy`, hiding
 * the cells of side `mask` when given; nothing when it is out of view or at no opacity.
 */
function appendLiveCard(
  into: CardList,
  camera: DeckCamera,
  pose: Pose,
  frame: Pick<CardFrame, 'box'>,
  face: GPUTexture,
  opacity: number,
  energy: number,
  gradient: EffectColors,
  mask: CardMaskSide | undefined,
): void {
  const view = viewCard(camera, pose, frame.box);
  if (view === null || !(opacity > 0)) {
    return;
  }
  into.add(view, face, frame.box, opacity, energy * opacity, energy, gradient, mask);
}

/**
 * The one live card of a move into or out of the overview as `camera` sees it: the card the
 * camera leaves for the overview, or the card it flies to from there, in full the whole way,
 * as the overview shows it, its back at `energy` and its edge glowing with `gradient` at
 * `energy`. Nothing while it is out of view. Added to `into`, a new list when it is not
 * given, whose cards are returned.
 */
export function overviewLiveCard(
  camera: DeckCamera,
  pose: Pose,
  frame: Pick<CardFrame, 'box'>,
  face: GPUTexture,
  energy: number,
  gradient: EffectColors,
  into: CardList = new CardList(),
): readonly DrawnCard[] {
  const view = viewCard(camera, pose, frame.box);
  if (view !== null) {
    into.add(view, face, frame.box, 1, energy, energy, gradient);
  }
  return into.cards;
}

/**
 * The card of a card flip as `camera` sees it: one card with the page it leaves at
 * `poses.from` and the other variant's page on its back at `poses.to` (cardFlipFaces), each
 * in full on the side that faces the eye, over its plate at `energy`, its edge glowing with
 * `gradient` (the slide's, in either variant) at `energy`. Nothing while the card is out of
 * view. Added to `into`, a new list when it is not given, whose cards are returned.
 */
export function turnedCard(
  camera: DeckCamera,
  poses: LivePoses,
  frame: Pick<CardFrame, 'box'>,
  faces: LiveFaces,
  energy: number,
  gradient: EffectColors,
  into: CardList = new CardList(),
): readonly DrawnCard[] {
  const view = viewCard(camera, poses.from, frame.box);
  const reverse = viewCard(camera, poses.to, frame.box);
  if (view !== null && reverse !== null) {
    into.addTurned(view, faces.from, frame.box, energy, energy, gradient, reverse, faces.to);
  }
  return into.cards;
}

/** Orders cards back to front: the farthest (largest depth) first. */
export function byDepth(a: { readonly view: CardView }, b: { readonly view: CardView }): number {
  return b.view.depth - a.view.depth;
}

/**
 * Sorts `cards` in place back to front, in the order of a stable `cards.sort(byDepth)` when no
 * depth is NaN: cards of equal depth keep their order. A NaN depth makes `byDepth`
 * inconsistent, so the two sorts can then place cards differently. An insertion sort: its
 * comparisons grow with the pairs of cards out of depth order, at most n(n − 1)/2 for n cards.
 * Unlike `Array.prototype.sort`, it copies the cards into no work array and calls no comparator
 * whose returned double V8 boxes. Returns `cards`.
 */
export function sortByDepth<T extends { readonly view: CardView }>(cards: T[]): T[] {
  for (let index = 1; index < cards.length; index += 1) {
    const card = cards[index];
    if (card === undefined) {
      continue;
    }
    const depth = card.view.depth;
    let at = index;
    for (; at > 0; at -= 1) {
      const before = cards[at - 1];
      // byDepth(before, card) > 0: `card` lies farther than `before`, so it goes first.
      if (before === undefined || !(depth > before.view.depth)) {
        break;
      }
      cards[at] = before;
    }
    cards[at] = card;
  }
  return cards;
}

/**
 * What `PassRecorder.cards` draws of `card`, in order, each faded by its near fade: the face
 * of a card that faces the eye, or the plate of one turned away; for a card that turns over,
 * the plate and over it the page on the side that faces the eye, through the view that has
 * that side to the front, so neither page is ever drawn mirrored. Draws at no opacity are
 * left out. The face of a card that hides an effect's cells carries its mask. The edge glow
 * goes with the topmost draw, at the card's glow times its opacity, so a faint card glows
 * faintly; the plate under a turned card's page draws none.
 */
export function cardDraws(card: DrawnCard): readonly CardDraw[] {
  return appendCardDraws(card, new DrawList());
}

/** Adds the draws of `card` (cardDraws) to `into`, and returns its draws. */
export function appendCardDraws(card: DrawnCard, into: DrawList): readonly CardDraw[] {
  const fade = nearFade(card.view.nearest);
  const { box } = card;
  const back = card.back * fade;
  const opacity = card.opacity * fade;
  const glow = card.glow.strength * opacity;
  const gradient = card.glow.gradient;
  const front = card.view.front;
  const reverse = card.reverse;
  if (!front && reverse === undefined) {
    if (back > 0) {
      into.back(card.view, box, back, glow, gradient);
    }
    return into.draws;
  }
  const shownView = front ? card.view : (reverse?.view ?? card.view);
  const shownFace = front ? card.face : (reverse?.face ?? card.face);
  if (reverse !== undefined && back > 0) {
    into.back(shownView, box, back, 0, gradient);
  }
  if (opacity > 0) {
    into.face(shownFace, shownView, box, opacity, glow, gradient, card.mask);
  }
  return into.draws;
}

/** The two targets a move composes its live cards into. */
export interface CardTargetPair {
  /** The card the camera leaves. */
  readonly from: Target;
  /** The card the camera flies to. */
  readonly to: Target;
}

/** What makes, readies and frees the card targets: the stage backend. */
export type TargetMaker = Pick<StageBackend, 'createTarget' | 'deleteTarget' | 'prepareCards'>;

/**
 * The live cards' targets, made at a given size and kept until another size is asked for.
 * They keep mip chains unless made with `mipmaps: false`, as views that a pass reads at one
 * texel per pixel need none. Targets of card faces (unless made with `faces: false`) are
 * readied as faces as they are made (`StageBackend.prepareCards`), so the first frame that
 * draws them, a move's or the overview's after a change of size alike, makes no GPU object.
 */
export class CardTargets {
  readonly #mipmaps: boolean;
  readonly #faces: boolean;
  #pair: CardTargetPair | null = null;

  constructor(options: { readonly mipmaps?: boolean; readonly faces?: boolean } = {}) {
    this.#mipmaps = options.mipmaps ?? true;
    this.#faces = options.faces ?? true;
  }

  /** The targets at `size` (a CardFrame's target), made and readied as needed. */
  get(backend: TargetMaker, size: TexelSize): CardTargetPair {
    const pair = this.#pair;
    if (pair !== null && pair.from.width === size.width && pair.from.height === size.height) {
      return pair;
    }
    this.release(backend);
    const options = { mipmaps: this.#mipmaps };
    const made = {
      from: backend.createTarget(size, options),
      to: backend.createTarget(size, options),
    };
    this.#pair = made;
    if (this.#faces) {
      backend.prepareCards([made.from, made.to]);
    }
    return made;
  }

  /** Frees both targets; the next `get` makes them anew. */
  release(backend: TargetMaker): void {
    const pair = this.#pair;
    this.#pair = null;
    if (pair !== null) {
      backend.deleteTarget(pair.from);
      backend.deleteTarget(pair.to);
    }
  }

  /** Forgets the targets of a lost device, which went with it. */
  reset(): void {
    this.#pair = null;
  }
}
