/**
 * Where the cards of the spatial deck stand: three arrangements of every step card of every
 * slide in one space, chosen by the deck's `space` setting or `?space=`.
 *
 * - `constellation`: a free path. The slides snake sideways over two rows, left to right on
 *   the top row and back on the bottom row, from the start position at the far left between
 *   the rows. Neighbors fold like an accordion: they alternate in depth. A small tilt, roll
 *   and vertical wander per slide keeps the path free-hand.
 * - `helix`: the slides climb a spiral around a vertical axis in order, one turn step per
 *   slide, facing the viewer.
 * - `ring`: the `default` slides stand around a horizontal ring, facing the viewer; the
 *   `cover` and `end` slides stand side by side in its middle.
 *
 * The path runs through the `cover` slides first, then the `default` slides, then the `end`
 * slides, each group in deck order: a `cover` slide takes the start position and an `end`
 * slide the end position wherever it stands in the deck.
 *
 * Every card is the size of the stage, so a camera with a card's pose shows that card
 * exactly as the frame at rest does. A slide's first card stands at the slide's position;
 * card k + 1 stands `STEP_GAP` stage heights below card k in the first card's frame. A stack
 * of s cards is s + (s − 1) × `STEP_GAP` stage heights tall.
 *
 * Clearance. Seen at rest from a camera with a card's pose, the eye stands d =
 * `DECK_PERSPECTIVE` stage heights in front of the card. Another card facing the same way,
 * offset by Δx sideways and Δz toward the eye, stands in the view between the card and the
 * eye when 0 < Δz < d and |Δx| < W × (1 − Δz / 2d), for cards W wide that share some height.
 * In units u = x / W and v = z / d, two such cards are clear when |Δv| ≥ 1 (the nearer card
 * stands behind the other's eye) or |Δu| + |Δv| / 2 ≥ 1. The layouts measure u in spacing
 * widths (Units.width), which are card widths on stages of 16:9 and wider. The helix and the
 * ring place their slides on circles in (u, v), so they stay clear on any stage aspect; the
 * constellation spaces its columns in spacing widths and folds them in depth. Slides that
 * share a place in (u, v) stand apart in height by their stacks. No card overlaps another
 * at rest for 1 to 60 slides of 1 to 4 steps on stages from 1:2 to 2.9:1.
 *
 * The overview camera frames every card of every stack.
 */
import { type SlideData, type SpaceId, stepCount } from '../../../deck-data.ts';
import type { CssSize } from '../backend.ts';
import { CAMERA_NEAR_W, DECK_PERSPECTIVE, STEP_GAP } from '../constants.ts';
import {
  DEGREE,
  NO_TURN,
  type Pose,
  type Vec3,
  composePose,
  inversePose,
  pointOf,
} from './math.ts';

export type { CssSize };

/** The cards of one arrangement on one stage, in CSS px. */
export interface DeckSpace {
  /** The pose of every card: `cards[slide][step]`. */
  readonly cards: readonly (readonly Pose[])[];
  /** The camera pose that shows every card. */
  readonly overview: Pose;
}

/** The parts of a slide that an arrangement reads. */
type SpaceSlide = Pick<SlideData, 'layout' | 'recap' | 'steps'>;

/** The deck camera's perspective distance in CSS px on `stage`. */
export function deckPerspectivePx(stage: CssSize): number {
  return DECK_PERSPECTIVE * stage.height;
}

/** The units the layouts are written in, in CSS px of one stage. */
interface Units {
  /** One stage height. */
  readonly height: number;
  /**
   * The width the layouts space cards by: the card width, but at least that of a
   * MIN_SPACING_ASPECT card. A card turned toward the viewer or folded turns its view across
   * its neighbors; on a narrow stage that turn reaches farther than a card width.
   */
  readonly width: number;
  /** The perspective distance of the deck camera. */
  readonly depth: number;
}

/**
 * Where a slide's first card stands: `at` in CSS px, and its turn in degrees composed like
 * CSS `rotateX(x) rotateY(y) rotateZ(z)`.
 */
interface Slot {
  readonly at: Vec3;
  readonly turn: Vec3;
}

/** One arrangement: a slot per slide in path order, and the overview camera's turn. */
interface Layout {
  readonly slots: readonly Slot[];
  /** The overview camera's turn in degrees; the camera looks along its −z. */
  readonly overviewTurn: Vec3;
}

/** Narrowest card shape the layouts space cards for, as a width-to-height ratio. */
const MIN_SPACING_ASPECT = 16 / 9;
/** Distance between the first cards of two neighboring steps, in stage heights. */
const STEP_PITCH = 1 + STEP_GAP;
/** The part of a card above its center, in stage heights. */
const HALF_CARD = 0.5;

/** Height of a stack of `steps` cards, in stage heights. */
function stackHeight(steps: number): number {
  return steps + (steps - 1) * STEP_GAP;
}

/** How far a stack of `steps` cards reaches below its first card's center, in stage heights. */
function stackBelow(steps: number): number {
  return (steps - 1) * STEP_PITCH + HALF_CARD;
}

/** The value of `table` at `index`, cycling. */
function cycled<T>(table: readonly T[], index: number, fallback: T): T {
  return table[index % table.length] ?? fallback;
}

// ---------- Constellation ----------

/** Distance between two neighboring columns, in spacing widths. */
const CONSTELLATION_COLUMN_PITCH = 0.9;
/**
 * Depth of a column in front of (+) or behind (−) the middle plane, in stage heights. Two
 * neighboring columns stand 2 × 0.45 = 0.9 stage heights apart in depth, 0.6 of the
 * perspective distance: a neighbor stands well before the eye of a card at rest, not at the
 * near limit (`CAMERA_NEAR_W`) where the card pass hides it. The folds face the viewer;
 * a turned fold would swing a wide card's far edge past the eye of its neighbor.
 */
const CONSTELLATION_FOLD_DEPTH = 0.45;
/** Gap between the lowest card of the top row and the bottom row, in stage heights. */
const CONSTELLATION_ROW_GAP = 0.5;
/**
 * Tilt (rotateX) and roll (rotateZ) per slide along the path, in degrees, cycling. A stack
 * of s cards turns by 1/s of these angles, so its lowest card swings no farther than a
 * single card's edge.
 */
const CONSTELLATION_FREEHAND: readonly (readonly [number, number])[] = [
  [3, -2],
  [-3, 2],
  [2, -1.5],
  [-2.5, 1.5],
  [3, -1.5],
  [-2, 2],
];
/** Vertical wander per slide along the path, in stage heights, cycling. */
const CONSTELLATION_WANDER: readonly number[] = [0.1, -0.12, 0.08, -0.1, 0.12, -0.08];

/** The vertical wander of slide `path` along the path, in stage heights. */
function wander(path: number): number {
  return cycled(CONSTELLATION_WANDER, path, 0);
}

/** Where a slide of the snake stands: its column, and its row (0 top, 1 bottom). */
interface SnakePlace {
  readonly column: number;
  readonly row: 0 | 1;
}

/**
 * The places of the path's slides after the start: the top row from column 1 rightward,
 * then the bottom row back from the last column.
 */
function snakePlaces(count: number): SnakePlace[] {
  const columns = Math.ceil(count / 2);
  return Array.from({ length: count }, (_, index) =>
    index < columns
      ? { column: index + 1, row: 0 as const }
      : { column: 2 * columns - index, row: 1 as const },
  );
}

function constellation(steps: readonly number[], units: Units): Layout {
  const places = snakePlaces(steps.length - 1);
  const columns = Math.ceil((steps.length - 1) / 2);
  const pitch = CONSTELLATION_COLUMN_PITCH * units.width;
  // The bottom row starts below the lowest card of the top row.
  const topRowBottom = Math.max(
    HALF_CARD,
    ...places.flatMap((place, index) =>
      place.row === 0 ? [stackBelow(steps[index + 1] ?? 1) + wander(index + 1)] : [],
    ),
  );
  const bottomRow = topRowBottom + CONSTELLATION_ROW_GAP + HALF_CARD;
  const deckBottom = Math.max(
    topRowBottom,
    ...places.flatMap((place, index) =>
      place.row === 1 ? [bottomRow + stackBelow(steps[index + 1] ?? 1) + wander(index + 1)] : [],
    ),
  );
  // The start stands at the far left, its stack centered on the deck's height.
  const middle = (deckBottom - HALF_CARD) / 2;
  const startRow = middle + HALF_CARD - stackHeight(steps[0] ?? 1) / 2;
  const slot = (path: number, column: number, row: number): Slot => {
    const fold = column % 2 === 0 ? 1 : -1;
    const [tilt, roll] = cycled(CONSTELLATION_FREEHAND, path, [0, 0]);
    const share = 1 / (steps[path] ?? 1);
    return {
      at: [
        (column - columns / 2) * pitch,
        (row + wander(path)) * units.height,
        fold * CONSTELLATION_FOLD_DEPTH * units.height,
      ],
      turn: [tilt * share, 0, roll * share],
    };
  };
  return {
    slots: [
      slot(0, 0, places.length === 0 ? 0 : startRow),
      ...places.map((place, index) =>
        slot(index + 1, place.column, place.row === 0 ? 0 : bottomRow),
      ),
    ],
    overviewTurn: NO_TURN,
  };
}

// ---------- Helix and ring ----------

/**
 * Shortest distance between two neighbors on a circle of the helix or the ring, in the
 * units (u, v) of the module comment: above 1, so their turns toward the viewer and the
 * overview's slant leave room.
 */
const CIRCLE_CLEARANCE = 1.2;

/** A place on a circle of `radius` in (u, v) at `degrees` from the front toward +x. */
function onCircle(radius: number, degrees: number, units: Units): [number, number] {
  const radians = degrees * DEGREE;
  return [radius * Math.sin(radians) * units.width, radius * Math.cos(radians) * units.depth];
}

/** Turn from one slide of the helix to the next: nine slides make a full turn. */
const HELIX_STEP_DEGREES = 40;
const FULL_TURN_DEGREES = 360;
const HELIX_STEPS_PER_TURN = FULL_TURN_DEGREES / HELIX_STEP_DEGREES;
/** Radius of the helix in (u, v): neighbors stand CIRCLE_CLEARANCE apart. */
const HELIX_RADIUS = CIRCLE_CLEARANCE / (2 * Math.sin((HELIX_STEP_DEGREES / 2) * DEGREE));
/** Gap between a slide and the slide a turn above it, in stage heights. */
const HELIX_TURN_GAP = 0.15;
/** Turn about the vertical axis of a card at the side of the helix, in degrees. */
const HELIX_FACING_DEGREES = 15;
/** The overview looks down on the helix by this much, so the spiral reads as one. */
const HELIX_OVERVIEW_TILT_DEGREES = 24;

/**
 * Helix: slide p of the path stands at p turn steps from the front and climbs (y falls) by
 * a ninth of its stack height and the turn gap, so a turn of the helix climbs the height of
 * a stack. A slide stands higher still when the slide a turn below it would reach its stack.
 */
function helix(steps: readonly number[], units: Units): Layout {
  const heights: number[] = [];
  steps.forEach((count, path) => {
    const previous = heights[path - 1];
    if (previous === undefined) {
      heights.push(0);
      return;
    }
    const climb = previous - (stackHeight(count) + HELIX_TURN_GAP) / HELIX_STEPS_PER_TURN;
    const below = heights[path - HELIX_STEPS_PER_TURN];
    const clear =
      below === undefined ? climb : below - HALF_CARD - HELIX_TURN_GAP - stackBelow(count);
    heights.push(Math.min(climb, clear));
  });
  return {
    slots: heights.map((height, path) => {
      const degrees = path * HELIX_STEP_DEGREES;
      const [x, z] = onCircle(HELIX_RADIUS, degrees, units);
      return {
        at: [x, height * units.height, z],
        turn: [0, HELIX_FACING_DEGREES * Math.sin(degrees * DEGREE), 0],
      };
    }),
    overviewTurn: [HELIX_OVERVIEW_TILT_DEGREES, 0, 0],
  };
}

/** Smallest radius of the ring in (u, v). */
const RING_MIN_RADIUS = 1.3;
/** Distance between the slides in the ring's middle, in spacing widths. */
const RING_MIDDLE_PITCH = 1.15;
/** Room between the outermost slide in the middle and the ring, in (u, v). */
const RING_MIDDLE_CLEARANCE = 1.1;
/** Turn about the vertical axis of a card at the side of the ring, in degrees. */
const RING_FACING_DEGREES = 8;
/** The overview looks down on the ring by this much, so it reads as a ring. */
const RING_OVERVIEW_TILT_DEGREES = 30;

/**
 * The radius of a ring of `count` slides around `middle` slides in (u, v): neighbors stand
 * CIRCLE_CLEARANCE apart, and the ring clears the row in the middle.
 */
function ringRadius(count: number, middle: number): number {
  const neighbors =
    count < 2 ? 0 : CIRCLE_CLEARANCE / (2 * Math.sin((FULL_TURN_DEGREES / 2 / count) * DEGREE));
  const row = middle === 0 ? 0 : ((middle - 1) / 2) * RING_MIDDLE_PITCH + RING_MIDDLE_CLEARANCE;
  return Math.max(RING_MIN_RADIUS, neighbors, row);
}

/** Ring: `layouts` in path order; the `default` slides stand on the ring, the others inside. */
function ring(layouts: readonly SpaceSlide['layout'][], units: Units): Layout {
  const around = layouts.filter((layout) => layout === 'default').length;
  const middle = layouts.length - around;
  const radius = ringRadius(around, middle);
  let ringIndex = 0;
  let middleIndex = 0;
  const slots = layouts.map((layout): Slot => {
    if (layout !== 'default') {
      const offset = middleIndex - (middle - 1) / 2;
      middleIndex += 1;
      return { at: [offset * RING_MIDDLE_PITCH * units.width, 0, 0], turn: NO_TURN };
    }
    const degrees = (ringIndex * FULL_TURN_DEGREES) / around;
    ringIndex += 1;
    const [x, z] = onCircle(radius, degrees, units);
    return {
      at: [x, 0, z],
      turn: [0, RING_FACING_DEGREES * Math.sin(degrees * DEGREE), 0],
    };
  });
  return { slots, overviewTurn: [RING_OVERVIEW_TILT_DEGREES, 0, 0] };
}

// ---------- Overview ----------

/** Room the overview leaves free on each side, as a fraction of the stage's width or height. */
const OVERVIEW_MARGIN = 0.06;
/**
 * Times the overview shifts sideways to center the deck's projection before its final fit.
 * Each pass cuts the off-center error by about the spread of the corners' depths.
 */
const OVERVIEW_CENTERING_PASSES = 4;

function rotationOf([x, y, z]: Vec3): Vec3 {
  return [x * DEGREE, y * DEGREE, z * DEGREE];
}

function cornersOf(cards: readonly Pose[], stage: CssSize): Vec3[] {
  const halfWidth = stage.width / 2;
  const halfHeight = stage.height / 2;
  return cards.flatMap((card) => [
    pointOf(card, [-halfWidth, -halfHeight, 0]),
    pointOf(card, [halfWidth, -halfHeight, 0]),
    pointOf(card, [halfWidth, halfHeight, 0]),
    pointOf(card, [-halfWidth, halfHeight, 0]),
  ]);
}

/** The center of the box around `points`. */
function boxCenter(points: readonly Vec3[]): Vec3 {
  const center = (axis: 0 | 1 | 2): number => {
    let low = Number.POSITIVE_INFINITY;
    let high = Number.NEGATIVE_INFINITY;
    for (const point of points) {
      low = Math.min(low, point[axis]);
      high = Math.max(high, point[axis]);
    }
    return (low + high) / 2;
  };
  return [center(0), center(1), center(2)];
}

/**
 * The smallest distance back along the view axis at which every corner projects inside the
 * stage less OVERVIEW_MARGIN on each side, and lies beyond CAMERA_NEAR_W, with the camera
 * shifted sideways by (x, y). `corners` are in the frame of a camera at the deck's center. A
 * corner at q seen from a camera at offset o has w = 1 − (q.z − o.z) / d and lies
 * (q.x − o.x) / w from the stage center, so each corner bounds o.z from below.
 */
function fitDistance(corners: readonly Vec3[], [x, y]: Vec3, stage: CssSize): number {
  const perspectivePx = deckPerspectivePx(stage);
  const reachX = stage.width * (1 / 2 - OVERVIEW_MARGIN);
  const reachY = stage.height * (1 / 2 - OVERVIEW_MARGIN);
  let distance = Number.NEGATIVE_INFINITY;
  for (const [cx, cy, cz] of corners) {
    const w = Math.max(Math.abs(cx - x) / reachX, Math.abs(cy - y) / reachY, CAMERA_NEAR_W);
    distance = Math.max(distance, perspectivePx * (w - 1) + cz);
  }
  return distance;
}

/** Where the corners land on screen, relative to the stage center, from a camera at `offset`. */
function projected(corners: readonly Vec3[], [x, y, z]: Vec3, stage: CssSize): Vec3[] {
  const perspectivePx = deckPerspectivePx(stage);
  return corners.map(([cx, cy, cz]) => {
    const w = 1 - (cz - z) / perspectivePx;
    return [(cx - x) / w, (cy - y) / w, w];
  });
}

/**
 * The camera that shows every card, looking along the arrangement's overview turn. It
 * starts on the view axis through the center of the box around every card corner, backs off
 * until the corners fit (fitDistance), and shifts sideways so the projection sits in the
 * middle of the stage, a few passes, before the final fit. The tightest corner then touches
 * the margin.
 */
function overviewOf(cards: readonly Pose[], stage: CssSize, turn: Vec3): Pose {
  const world = cornersOf(cards, stage);
  const axis: Pose = { position: boxCenter(world), rotation: rotationOf(turn), scale: 1 };
  const toAxis = inversePose(axis);
  const corners = world.map((corner) => pointOf(toAxis, corner));
  let offset: Vec3 = [0, 0, fitDistance(corners, [0, 0, 0], stage)];
  for (let pass = 0; pass < OVERVIEW_CENTERING_PASSES; pass += 1) {
    const screen = projected(corners, offset, stage);
    const [screenX, screenY] = boxCenter(screen);
    // A sideways step s moves a corner by −s/w on screen; the mean w turns px into steps.
    const meanW = screen.reduce((sum, [, , w]) => sum + w, 0) / screen.length;
    const shifted: Vec3 = [offset[0] + screenX * meanW, offset[1] + screenY * meanW, 0];
    offset = [shifted[0], shifted[1], fitDistance(corners, shifted, stage)];
  }
  // The camera looks along its −z, so it backs off along its +z.
  return composePose(axis, { position: offset, rotation: NO_TURN, scale: 1 });
}

// ---------- Arrange ----------

const LAYOUT_RANK: Readonly<Record<SpaceSlide['layout'], number>> = {
  cover: 0,
  default: 1,
  end: 2,
};

/** The slide indices in path order: `cover` slides, `default` slides, `end` slides. */
function pathOrder(slides: readonly SpaceSlide[]): number[] {
  const rank = (index: number): number => LAYOUT_RANK[slides[index]?.layout ?? 'default'];
  return slides.map((_, index) => index).toSorted((a, b) => rank(a) - rank(b) || a - b);
}

/**
 * Every card of arrangement `id` for `slides` on `stage`. Throws a RangeError for a deck
 * without slides or a slide without steps.
 */
export function arrange(id: SpaceId, slides: readonly SpaceSlide[], stage: CssSize): DeckSpace {
  if (slides.length === 0) {
    throw new RangeError('a deck space needs one slide or more');
  }
  const empty = slides.findIndex((slide) => stepCount(slide) === 0);
  if (empty !== -1) {
    throw new RangeError(`slide ${empty} has no steps`);
  }
  const units: Units = {
    height: stage.height,
    width: Math.max(stage.width, MIN_SPACING_ASPECT * stage.height),
    depth: deckPerspectivePx(stage),
  };
  const order = pathOrder(slides);
  const pathSlides = order.flatMap((index) => {
    const slide = slides[index];
    return slide === undefined ? [] : [slide];
  });
  const pathSteps = pathSlides.map(stepCount);
  const layout =
    id === 'ring'
      ? ring(
          pathSlides.map((slide) => slide.layout),
          units,
        )
      : id === 'helix'
        ? helix(pathSteps, units)
        : constellation(pathSteps, units);
  const cards: Pose[][] = Array.from({ length: slides.length }, () => []);
  order.forEach((slideIndex, path) => {
    const slot = layout.slots[path];
    if (slot === undefined) {
      throw new RangeError(`no slot for slide ${slideIndex}`);
    }
    const first: Pose = { position: slot.at, rotation: rotationOf(slot.turn), scale: 1 };
    cards[slideIndex] = Array.from({ length: pathSteps[path] ?? 1 }, (_, step) =>
      step === 0
        ? first
        : {
            position: pointOf(first, [0, step * STEP_PITCH * stage.height, 0]),
            rotation: first.rotation,
            scale: 1,
          },
    );
  });
  return { cards, overview: overviewOf(cards.flat(), stage, layout.overviewTurn) };
}
