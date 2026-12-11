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

/** A DeckCamera whose fields deckCamera writes again each frame. */
type WritableDeckCamera = { -readonly [Key in keyof DeckCamera]: DeckCamera[Key] };

/** What a camera made every frame writes into, so that a frame allocates no matrix. */
export interface DeckCameraStorage {
  readonly projection: Mat4;
  readonly view: CameraView;
  /** The camera deckCamera writes and returns, holding `projection`, `view` and `matrices`. */
  readonly camera: WritableDeckCamera;
  /** The matrices that viewCard writes the cards of one frame into, reused frame after frame. */
  readonly matrices: {
    /** Frees every matrix for the next frame: the views of the frame before are void then. */
    reset(): void;
    /** A matrix no card of this frame uses yet; made only when every kept one is in use. */
    next(): Mat4;
  };
}

/** Storage for deckCamera, kept by a renderer across frames. */
export function deckCameraStorage(): DeckCameraStorage {
  const kept: Mat4[] = [];
  let used = 0;
  const projection = new Float32Array(MAT4_FLOATS);
  const view = cameraView(ORIGIN);
  const matrices: DeckCameraStorage['matrices'] = {
    reset() {
      used = 0;
    },
    next() {
      let matrix = kept[used];
      if (matrix === undefined) {
        matrix = new Float32Array(MAT4_FLOATS);
        kept.push(matrix);
      }
      used += 1;
      return matrix;
    },
  };
  return {
    projection,
    view,
    matrices,
    camera: {
      pose: ORIGIN,
      stage: { width: 0, height: 0 },
      perspectivePx: 0,
      projection,
      view,
      matrices,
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
   * The matrices viewCard writes each card's transform into when no matrix is given; without
   * them, it makes a matrix per card.
   */
  readonly matrices?: DeckCameraStorage['matrices'];
}

/**
 * The camera at `pose` on `stage`. With `storage`, the camera is `storage.camera`, written
 * again: it writes its projection and view into `storage` and hands viewCard its matrices,
 * freed for this frame; the camera and the card views of the frame before are void then.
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
  storage.matrices.reset();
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
 * rectangle's center. The transform goes into `transform` when given, else into the next of
 * the camera's matrices when it has them, so a caller that keeps one matrix per card, or a
 * camera on reused storage, allocates no matrix per frame.
 */
export function viewCard(
  camera: DeckCamera,
  card: Pose,
  drawn: Box = UNIT_BOX,
  transform: Mat4 | undefined = camera.matrices?.next(),
): CardView | null {
  const matrix = cardTransform(
    camera.projection,
    camera.stage,
    camera.view,
    card,
    camera.stage,
    transform,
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
  return {
    transform: matrix,
    front: facesTheEye(matrix),
    // w runs linearly over the square, so its center's is the mean of its corners'.
    depth: depthAt(matrix, SQUARE_CENTER, SQUARE_CENTER),
    nearest,
  };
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
  readonly reverse?: { readonly view: CardView; readonly face: GPUTexture };
  /** The cells its face hides in a move that draws an effect layer (liveCards). */
  readonly mask?: CardMaskSide;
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
      readonly mask?: CardMaskSide;
    }
  | {
      readonly kind: 'back';
      readonly view: CardView;
      readonly box: Box;
      readonly strength: number;
      /** The edge glow drawn under the plate. */
      readonly glow: CardGlow;
    };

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
 * departed and the card flown to those that have not arrived yet. The cards are appended to
 * `into`, a new array when it is not given, which is returned.
 */
export function liveCards(
  camera: DeckCamera,
  poses: LivePoses,
  frame: Pick<CardFrame, 'box'>,
  faces: LiveFaces,
  state: FlightState,
  gradients: LiveGradients,
  masked = false,
  into: DrawnCard[] = [],
): DrawnCard[] {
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
  return into;
}

/**
 * Appends to `into` the live card at `pose` with `face` at `opacity` (liveCardOpacities), its
 * back at `energy` times its opacity and its edge glowing with `gradient` at `energy`, hiding
 * the cells of side `mask` when given; nothing when it is out of view or at no opacity.
 */
function appendLiveCard(
  into: DrawnCard[],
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
  const card = {
    view,
    face,
    box: frame.box,
    opacity,
    back: energy * opacity,
    glow: { strength: energy, gradient },
  };
  into.push(mask === undefined ? card : { ...card, mask });
}

/**
 * The one live card of a move into or out of the overview as `camera` sees it: the card the
 * camera leaves for the overview, or the card it flies to from there, in full the whole way,
 * as the overview shows it, its back at `energy` and its edge glowing with `gradient` at
 * `energy`. Nothing while it is out of view. Appended to `into`, a new array when it is not
 * given, which is returned.
 */
export function overviewLiveCard(
  camera: DeckCamera,
  pose: Pose,
  frame: Pick<CardFrame, 'box'>,
  face: GPUTexture,
  energy: number,
  gradient: EffectColors,
  into: DrawnCard[] = [],
): DrawnCard[] {
  const view = viewCard(camera, pose, frame.box);
  if (view !== null) {
    into.push({
      view,
      face,
      box: frame.box,
      opacity: 1,
      back: energy,
      glow: { strength: energy, gradient },
    });
  }
  return into;
}

/**
 * The card of a card flip as `camera` sees it: one card with the page it leaves at
 * `poses.from` and the other variant's page on its back at `poses.to` (cardFlipFaces), each
 * in full on the side that faces the eye, over its plate at `energy`, its edge glowing with
 * `gradient` (the slide's, in either variant) at `energy`. Nothing while the card is out of
 * view. Appended to `into`, a new array when it is not given, which is returned.
 */
export function turnedCard(
  camera: DeckCamera,
  poses: LivePoses,
  frame: Pick<CardFrame, 'box'>,
  faces: LiveFaces,
  energy: number,
  gradient: EffectColors,
  into: DrawnCard[] = [],
): DrawnCard[] {
  const view = viewCard(camera, poses.from, frame.box);
  const reverse = viewCard(camera, poses.to, frame.box);
  if (view !== null && reverse !== null) {
    into.push({
      view,
      face: faces.from,
      box: frame.box,
      opacity: 1,
      back: energy,
      glow: { strength: energy, gradient },
      reverse: { view: reverse, face: faces.to },
    });
  }
  return into;
}

/** Orders cards back to front: the farthest (largest depth) first. */
export function byDepth(a: { readonly view: CardView }, b: { readonly view: CardView }): number {
  return b.view.depth - a.view.depth;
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
export function cardDraws(card: DrawnCard): CardDraw[] {
  return appendCardDraws(card, []);
}

/** Appends the draws of `card` (cardDraws) to `into`, and returns it. */
export function appendCardDraws(card: DrawnCard, into: CardDraw[]): CardDraw[] {
  const fade = nearFade(card.view.nearest);
  const { box } = card;
  const back = card.back * fade;
  const opacity = card.opacity * fade;
  const glow: CardGlow = { strength: card.glow.strength * opacity, gradient: card.glow.gradient };
  const front = card.view.front;
  const reverse = card.reverse;
  if (!front && reverse === undefined) {
    if (back > 0) {
      into.push({ kind: 'back', view: card.view, box, strength: back, glow });
    }
    return into;
  }
  const shownView = front ? card.view : (reverse?.view ?? card.view);
  const shownFace = front ? card.face : (reverse?.face ?? card.face);
  if (reverse !== undefined && back > 0) {
    const under: CardGlow = { strength: 0, gradient: card.glow.gradient };
    into.push({ kind: 'back', view: shownView, box, strength: back, glow: under });
  }
  if (opacity > 0) {
    const face = { kind: 'face', face: shownFace, view: shownView, box, opacity, glow } as const;
    into.push(card.mask === undefined ? face : { ...face, mask: card.mask });
  }
  return into;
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
