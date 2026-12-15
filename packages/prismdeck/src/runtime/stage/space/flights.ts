/**
 * The camera moves of the spatial deck: where the camera stands at progress t (0..1 of a
 * move's duration) of a move from pose `from` to pose `to`, given a seed in [0, 1) and the
 * deck's overview camera (`DeckSpace.overview`). Pure functions with no DOM and no GPU.
 *
 * Page moves:
 *
 * - `particles` flies the `swoop` arc, the one path flight. The camera pulls out of the deck
 *   toward the overview while it still looks at the card it leaves, crosses over at that
 *   distance as it turns to look at the card it flies to, and pushes in to it. Out there,
 *   every other card stands farther from the eye than a card at rest, so the flight neither
 *   magnifies a card it passes nor flies through one. The pull-out and the push-in take
 *   VANTAGE_SHARE of the move each. The energy stays below a third until t = 0.25 and from
 *   t = 0.75, and is 0.49 at the end of the pull-out and at the start of the push-in.
 *   The camera looks at a focus that moves from the one card to the other between
 *   VANTAGE_SHARE and FOCUS_SHIFT_END, so the card flown to is near the screen's center
 *   from the handover on.
 *   On the way across, the camera swings out to one side about the focus (the seed picks
 *   the side: right, down, left or up, or between) and banks into its turn.
 * - The other page moves are drawn in screen space: the camera holds on the card it leaves
 *   until the move ends, and no other card shows.
 *
 * Fixed moves:
 *
 * - `step-descend` (between the step cards of a slide): the camera moves straight along the
 *   stack, easing back a little on the way so the gap between the cards shows.
 * - `card-flip` (a change of variant): the camera stays; the card turns over in place
 *   (cardFlipFaces), the page of the other variant on its back, and no other card shows.
 * - `grand-tour` (every move into an `end` slide): the camera flies out to the overview,
 *   holds it exactly for GRAND_TOUR_HOLD_MS, and flies in to the `end` slide.
 * - `overview-enter` and `overview-leave`: the grand tour's way out, from a card to the
 *   overview, and its way in, from the overview to a card.
 *
 * Every move eases with smootherstep, so the camera leaves and lands at rest, and returns
 * the end poses themselves at t ≤ 0 and t ≥ 1. The energy of every move, which the card
 * edges glow with, is 0 at both ends.
 *
 * A frame asks for the camera with cameraAtInto and for a turning card with
 * cardFlipFacesInto, which write the poses they make into poses the caller keeps and work in
 * scratch space of this module, so neither allocates. cameraAt and cardFlipFaces return new
 * poses with the same numbers, except where they return an end pose itself: at the ends, and
 * for cameraAt while it holds the camera.
 */
import type { PageMoveId } from '../../../deck-data.ts';
import {
  FIXED_MOVE_DURATION_MS,
  type FixedMoveId,
  GRAND_TOUR_HOLD_MS,
  GRAND_TOUR_OUT_MS,
} from '../../deck/moves.ts';
import type { CssSize } from '../backend.ts';
import { CARD_BLEED } from '../constants.ts';
import {
  DEGREE,
  type MutablePose,
  type MutableVec3,
  type Pose,
  type Vec3,
  addInto,
  clamp01,
  composePoseInto,
  composeRotationInto,
  copyPose,
  copyVec3,
  dot,
  length,
  lerpPoseInto,
  lerpVec3Into,
  mutablePose,
  rotateVectorInto,
  scaledInto,
  slerpRotationInto,
  subtractInto,
} from './math.ts';

/** The camera paths of page moves. */
type FlightId = 'swoop';

/** Any move the camera can make. */
type MoveId = PageMoveId | FixedMoveId;

/**
 * Where the camera is at progress t of a move from `from` to `to`: `from`, `to` or `overview`
 * itself, or `out`, written. `out` is none of them.
 */
type Choreography = (
  from: Pose,
  to: Pose,
  t: number,
  seed: number,
  overview: Pose,
  out: MutablePose,
) => Pose;

/** A camera's axis in its own frame back away from what it sees. */
const BACK: Vec3 = [0, 0, 1];
const FULL_TURN = 2 * Math.PI;
const HALF_TURN = Math.PI;
const QUARTER_TURN = Math.PI / 2;

/** Progress at which the grand tour reaches the overview. */
const GRAND_TOUR_HOLD_START = GRAND_TOUR_OUT_MS / FIXED_MOVE_DURATION_MS['grand-tour'];
/** Progress at which the grand tour leaves the overview. */
const GRAND_TOUR_HOLD_END =
  (GRAND_TOUR_OUT_MS + GRAND_TOUR_HOLD_MS) / FIXED_MOVE_DURATION_MS['grand-tour'];

/**
 * Share of the swoop the camera takes to pull out to its vantage, and to push in from it.
 * While it pulls out and pushes in, it passes the cards near the end cards; its energy, and
 * so those cards' glow, stays below a third from 0 to 0.25 and from 0.75 to 1. It is 0.03 at
 * 0.1 and 0.9, 0.18 at 0.2 and 0.8, and 0.49 at 0.3 (the end of the pull-out) and at 0.7
 * (the start of the push-in).
 */
export const VANTAGE_SHARE = 0.3;
/**
 * Progress by which the focus has moved over to the card flown to: past the handover (0.5)
 * by enough that the card is near the screen's center there.
 */
const FOCUS_SHIFT_END = 0.6;
/**
 * How far out the swoop pulls, as a share of the distance from its focus to the overview
 * camera. Below about 0.6, a flight between cards on the far side of the helix or the ring
 * stops among the cards on its near side, which then stand close to the eye.
 */
const SWOOP_REACH = 0.6;
/** The swoop's swing about the focus at the middle of its crossing. */
const SWOOP_SWING_DEGREES = 18;
/** The swoop's roll into its turn at the middle of its crossing, for a sideways swing. */
const SWOOP_BANK_DEGREES = 12;

/**
 * How far the step descent eases back at its middle, as a share of the distance it moves:
 * enough that the gap between the cards shows, and little enough that the eye does not pass
 * a card that stands just behind it at rest.
 */
const STEP_DESCEND_PULL_BACK = 0.25;

/**
 * Share of a grand tour's leg over which the camera pulls out to the overview's distance:
 * ahead of the turn and the shift to the overview's axis, so it leaves the cards near the
 * card it leaves. The leg's energy is 0.67 at the end of the pull-out (u = 0.6), and 0.04
 * at u = 0.3.
 */
const GRAND_TOUR_PULL_SHARE = 0.6;

/**
 * How far a turning card backs away from the eye, as a share of how far its turn brings its
 * nearest edge (with the bleed) toward it: above 1, no edge comes nearer than at rest, so
 * the card turns over within the stage.
 */
const CARD_FLIP_RECEDE = 1.1;

/**
 * Smootherstep (6t⁵ − 15t⁴ + 10t³): 0 at 0 and 1 at 1, with zero velocity and acceleration
 * at both ends, symmetric about the middle (s(1 − t) = 1 − s(t)). Every move eases its
 * progress with it.
 */
export function smootherstep(t: number): number {
  return t * t * t * (t * (t * 6 - 15) + 10);
}

/** Smootherstep of t over the window from `start` to `end`: 0 before it, 1 after it. */
function easedOver(t: number, start: number, end: number): number {
  return smootherstep(clamp01((t - start) / (end - start)));
}

/** sin(π·smootherstep(t)): 0 at both ends with zero slope, 1 at the middle; 0 outside 0..1. */
function bulge(t: number): number {
  return t <= 0 || t >= 1 ? 0 : Math.sin(HALF_TURN * smootherstep(t));
}

/**
 * The energy of a move at progress t: sin(π·smootherstep(t)), 0 at both ends and 1 at the
 * middle (0 outside 0..1). It eases like the camera, so it leaves 0 with zero slope while
 * the camera is still at rest.
 */
export function flightEnergy(t: number): number {
  return bulge(t);
}

/**
 * The energy of the grand tour on a leg to or from the overview, at u (0 at the card, 1 at
 * the overview): sin(π/2·s(u)²). Squared, the ease holds the energy low while the camera
 * passes the cards near the end card and lets it rise as the overview frames the deck.
 */
function legEnergy(u: number): number {
  const eased = smootherstep(u);
  return Math.sin(QUARTER_TURN * eased * eased);
}

/**
 * The energy of the grand tour at progress t: it rises to 1 as the camera flies out to the
 * overview, stays exactly 1 for the hold, and falls to 0 as the camera flies in. It leaves
 * and comes back to 0 with zero slope.
 */
export function grandTourEnergy(t: number): number {
  if (t <= 0 || t >= 1) {
    return 0;
  }
  if (t < GRAND_TOUR_HOLD_START) {
    return legEnergy(t / GRAND_TOUR_HOLD_START);
  }
  if (t <= GRAND_TOUR_HOLD_END) {
    return 1;
  }
  return legEnergy((1 - t) / (1 - GRAND_TOUR_HOLD_END));
}

/** The energy of `move` at progress t: the grand tour's for it, flightEnergy for the others. */
export function moveEnergy(move: MoveId, t: number): number {
  return move === 'grand-tour' ? grandTourEnergy(t) : flightEnergy(t);
}

/**
 * Which of the cards at the ends of `move` are drawn live, from their pages, rather than
 * from thumbnails: both, but the move into the overview flies to no card, and the move out
 * of it leaves none.
 */
export function liveEnds(move: MoveId): { readonly from: boolean; readonly to: boolean } {
  return { from: move !== 'overview-leave', to: move !== 'overview-enter' };
}

/** The camera path of `move`, or null for a move whose camera does not fly a path. */
function flightOf(move: MoveId): FlightId | null {
  return move === 'particles' ? 'swoop' : null;
}

/** Whether `move` is drawn in screen space, with the camera held. */
function inScreenSpace(move: MoveId): boolean {
  return (
    move !== 'particles' &&
    move !== 'step-descend' &&
    move !== 'card-flip' &&
    move !== 'grand-tour' &&
    move !== 'overview-enter' &&
    move !== 'overview-leave'
  );
}

/**
 * Whether `move` draws the deck's other cards: every move but the card flip and the
 * screen-space page moves. The card flip's camera stays where it rests, so the other cards
 * would only crowd the edges of the view.
 */
export function drawsOtherCards(move: MoveId): boolean {
  return move !== 'card-flip' && !inScreenSpace(move);
}

/**
 * Scratch space of the choreographies: vectors that each call writes and reads before it
 * returns, so no call allocates.
 */
const offsetScratch: MutableVec3 = [0, 0, 0];
const turnScratch: MutableVec3 = [0, 0, 0];
const backScratch: MutableVec3 = [0, 0, 0];
const axisScratch: MutableVec3 = [0, 0, 0];
const focusScratch: MutableVec3 = [0, 0, 0];

/**
 * Writes `rotation` turned in its own frame like CSS `rotateX(pitch) rotateY(yaw)
 * rotateZ(roll)` into `out`, which may be `rotation`, and returns it.
 */
function turnedInto(
  rotation: Vec3,
  pitch: number,
  yaw: number,
  roll: number,
  out: MutableVec3,
): MutableVec3 {
  turnScratch[0] = pitch;
  turnScratch[1] = yaw;
  turnScratch[2] = roll;
  return composeRotationInto(rotation, turnScratch, out);
}

/**
 * Writes into `out`, and returns, a camera with `rotation` (which may be `out.rotation`) that
 * sees `focus` at the stage's center, `distance` before it.
 */
function lookingInto(
  focus: Vec3,
  distance: number,
  rotation: Vec3,
  scale: number,
  out: MutablePose,
): MutablePose {
  copyVec3(rotation, out.rotation);
  rotateVectorInto(out.rotation, scaledInto(BACK, distance, offsetScratch), offsetScratch);
  addInto(focus, offsetScratch, out.position);
  out.scale = scale;
  return out;
}

/** Where the swoop stands at a progress, before its own turns (vantageAt), written in place. */
interface Vantage {
  /** The point the camera looks at: the card it leaves, moving over to the card it flies to. */
  readonly focus: MutableVec3;
  /** The camera's rotation: the end card's, leaning over to the overview's while out. */
  readonly rotation: MutableVec3;
  scale: number;
  /** The distance from the focus to the overview camera, times how far out the camera is. */
  out: number;
  /** A bulge (0..1..0) over the crossing, which the swoop's own turns follow. */
  middle: number;
}

/** The vantage that every frame of the swoop writes. */
const vantageScratch: Vantage = {
  focus: [0, 0, 0],
  rotation: [0, 0, 0],
  scale: 1,
  out: 0,
  middle: 0,
};

/**
 * Writes into `out`, and returns, the frame of the swoop at progress t: out toward `overview`
 * over the first VANTAGE_SHARE of the flight, back in over the last VANTAGE_SHARE, across in
 * between.
 */
function vantageAt(from: Pose, to: Pose, t: number, overview: Pose, out: Vantage): Vantage {
  const shift = easedOver(t, VANTAGE_SHARE, FOCUS_SHIFT_END);
  const reach =
    t < VANTAGE_SHARE ? easedOver(t, 0, VANTAGE_SHARE) : 1 - easedOver(t, 1 - VANTAGE_SHARE, 1);
  lerpVec3Into(from.position, to.position, shift, out.focus);
  slerpRotationInto(from.rotation, to.rotation, shift, out.rotation);
  slerpRotationInto(out.rotation, overview.rotation, reach, out.rotation);
  out.scale = from.scale + (to.scale - from.scale) * shift;
  out.out = length(subtractInto(overview.position, out.focus, offsetScratch)) * reach;
  out.middle = bulge((t - VANTAGE_SHARE) / (1 - 2 * VANTAGE_SHARE));
  return out;
}

const swoop: Choreography = (from, to, t, seed, overview, out) => {
  const vantage = vantageAt(from, to, t, overview, vantageScratch);
  // The seed turns the swing around the view axis: right, down, left or up, or between.
  const side = seed * FULL_TURN;
  const swing = SWOOP_SWING_DEGREES * DEGREE * vantage.middle;
  // Swung to the right (+yaw), the camera turns left around the focus: a positive roll
  // (rotateZ) would lean its top rightward, out of the turn, so it rolls the other way. A
  // swing straight up or down takes no bank.
  const bank = -SWOOP_BANK_DEGREES * DEGREE * Math.cos(side) * vantage.middle;
  turnedInto(vantage.rotation, swing * Math.sin(side), swing * Math.cos(side), bank, out.rotation);
  return lookingInto(vantage.focus, SWOOP_REACH * vantage.out, out.rotation, vantage.scale, out);
};

const FLIGHTS: Readonly<Record<FlightId, Choreography>> = { swoop };

/** The camera holds on the card it leaves until the move ends. */
const hold: Choreography = (from) => from;

const stepDescend: Choreography = (from, to, t, _seed, _overview, out) => {
  const eased = smootherstep(t);
  lerpPoseInto(from, to, eased, out);
  const span = length(subtractInto(to.position, from.position, offsetScratch));
  const easeBack = STEP_DESCEND_PULL_BACK * span * Math.sin(HALF_TURN * eased);
  rotateVectorInto(out.rotation, scaledInto(BACK, easeBack, offsetScratch), offsetScratch);
  addInto(out.position, offsetScratch, out.position);
  return out;
};

/**
 * Writes into `out`, and returns, the camera on its way from `card` (u = 0) out to `overview`
 * (u = 1): it looks at a focus that moves from the card to the overview's view axis, level
 * with the card, from a distance that grows to the overview's over GRAND_TOUR_PULL_SHARE of
 * the way, as it turns to the overview's rotation, so it arrives on the overview itself.
 */
function outToOverview(card: Pose, overview: Pose, u: number, out: MutablePose): MutablePose {
  const eased = smootherstep(u);
  const back = rotateVectorInto(overview.rotation, BACK, backScratch);
  const depth = dot(subtractInto(overview.position, card.position, offsetScratch), back);
  const onAxis = subtractInto(overview.position, scaledInto(back, depth, axisScratch), axisScratch);
  const focus = lerpVec3Into(card.position, onAxis, eased, focusScratch);
  slerpRotationInto(card.rotation, overview.rotation, eased, out.rotation);
  return lookingInto(
    focus,
    depth * easedOver(u, 0, GRAND_TOUR_PULL_SHARE),
    out.rotation,
    card.scale + (overview.scale - card.scale) * eased,
    out,
  );
}

const grandTour: Choreography = (from, to, t, _seed, overview, out) => {
  if (t < GRAND_TOUR_HOLD_START) {
    return outToOverview(from, overview, t / GRAND_TOUR_HOLD_START, out);
  }
  if (t <= GRAND_TOUR_HOLD_END) {
    return overview;
  }
  // The way in is the way out from the `end` card, flown backward.
  return outToOverview(to, overview, (1 - t) / (1 - GRAND_TOUR_HOLD_END), out);
};

/** From the card at `from` out to the overview camera `to`: the grand tour's way out. */
const overviewEnter: Choreography = (from, to, t, _seed, _overview, out) =>
  outToOverview(from, to, t, out);

/** From the overview camera `from` in to the card at `to`: the grand tour's way in. */
const overviewLeave: Choreography = (from, to, t, _seed, _overview, out) =>
  outToOverview(to, from, 1 - t, out);

const FIXED_MOVES: Readonly<Record<FixedMoveId, Choreography>> = {
  'step-descend': stepDescend,
  'card-flip': hold,
  'grand-tour': grandTour,
  'overview-enter': overviewEnter,
  'overview-leave': overviewLeave,
};

function choreographyOf(move: MoveId): Choreography {
  const flight = flightOf(move);
  if (flight !== null) {
    return FLIGHTS[flight];
  }
  switch (move) {
    case 'step-descend':
    case 'card-flip':
    case 'grand-tour':
    case 'overview-enter':
    case 'overview-leave':
      return FIXED_MOVES[move];
    default:
      return hold;
  }
}

/**
 * The camera at progress t of `move` from `from` to `to`, with `seed` in [0, 1) and the
 * deck's overview camera `overview`. Returns `from` itself at t ≤ 0 and `to` itself at
 * t ≥ 1. For `overview-enter`, `to` is the overview camera; for `overview-leave`, `from` is.
 * Allocates the pose it makes; a frame calls cameraAtInto.
 */
export function cameraAt(
  move: MoveId,
  from: Pose,
  to: Pose,
  t: number,
  seed: number,
  overview: Pose,
): Pose {
  return cameraAtInto(move, from, to, t, seed, overview, mutablePose());
}

/**
 * cameraAt, with the pose it makes written into `out`, a pose the caller keeps that is none of
 * `from`, `to` and `overview`: returns `out`, or one of those poses itself where cameraAt
 * returns it (the ends, a held camera, the grand tour's hold on the overview).
 */
export function cameraAtInto(
  move: MoveId,
  from: Pose,
  to: Pose,
  t: number,
  seed: number,
  overview: Pose,
  out: MutablePose,
): Pose {
  if (t <= 0) {
    return from;
  }
  if (t >= 1) {
    return to;
  }
  return choreographyOf(move)(from, to, t, seed, overview, out);
}

/** The two pages of a card that turns over: the one it turns away and the one on its back. */
export interface CardFaces {
  /** The pose the page the card leaves is drawn at. */
  readonly from: Pose;
  /** The pose the page of the other variant is drawn at: back to back with `from`. */
  readonly to: Pose;
}

/** CardFaces whose poses cardFlipFacesInto writes in place. */
export interface MutableCardFaces extends CardFaces {
  readonly from: MutablePose;
  readonly to: MutablePose;
}

/** Faces for cardFlipFacesInto to write into, kept by a renderer across frames. */
export function cardFacesStorage(): MutableCardFaces {
  return { from: mutablePose(), to: mutablePose() };
}

/** The pose in the card's own frame that turnedFace composes the card with, written per call. */
const turnScratchPose: MutablePose = mutablePose();

/**
 * Writes into `out` the card at `card` backed away by `recede` and turned by `angle` about its
 * vertical axis, both in its own frame.
 */
function turnedFace(card: Pose, recede: number, angle: number, out: MutablePose): void {
  const local = turnScratchPose;
  local.position[0] = 0;
  local.position[1] = 0;
  local.position[2] = -recede;
  local.rotation[0] = 0;
  local.rotation[1] = angle;
  local.rotation[2] = 0;
  local.scale = 1;
  composePoseInto(card, local, out);
}

/**
 * The card at `card` turned over by progress t of a card flip on a stage of `stage`: it turns
 * half a turn about its vertical axis (rotateY: its right edge away from the eye) as it backs
 * away by CARD_FLIP_RECEDE of how far the turn brings its nearest edge forward, and comes
 * back. The page it leaves faces the eye until the middle; the other variant's page, back to
 * back with it, after it, the right way round: no page is ever seen mirrored. At t ≤ 0 the
 * page left is at `card` itself, at t ≥ 1 the other page. Allocates the poses it makes; a
 * frame calls cardFlipFacesInto.
 */
export function cardFlipFaces(card: Pose, t: number, stage: CssSize): CardFaces {
  const faces = cardFlipFacesInto(card, t, stage, cardFacesStorage());
  return { from: t <= 0 ? card : faces.from, to: t >= 1 ? card : faces.to };
}

/**
 * cardFlipFaces written into `out`, which the caller keeps, and returned; where cardFlipFaces
 * returns `card` itself, `out` holds a copy of it.
 */
export function cardFlipFacesInto(
  card: Pose,
  t: number,
  stage: CssSize,
  out: MutableCardFaces,
): MutableCardFaces {
  const turn = HALF_TURN * smootherstep(clamp01(t));
  const reach = stage.width / 2 + CARD_BLEED * stage.height;
  const recede = CARD_FLIP_RECEDE * reach * Math.sin(turn);
  if (t <= 0) {
    copyPose(card, out.from);
  } else {
    turnedFace(card, recede, turn, out.from);
  }
  if (t >= 1) {
    copyPose(card, out.to);
  } else {
    turnedFace(card, recede, turn - HALF_TURN, out.to);
  }
  return out;
}
