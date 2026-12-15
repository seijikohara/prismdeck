import { PAGE_MOVE_IDS, SPACE_IDS, type PageMoveId } from '../../../src/deck-data.ts';
import {
  FIXED_MOVE_DURATION_MS,
  FIXED_MOVE_IDS,
  type FixedMoveId,
  GRAND_TOUR_HOLD_MS,
  GRAND_TOUR_OUT_MS,
} from '../../../src/runtime/deck/moves.ts';
import { CAMERA_NEAR_W } from '../../../src/runtime/stage/constants.ts';
import { arrange, deckPerspectivePx } from '../../../src/runtime/stage/space/arrangement.ts';
import {
  VANTAGE_SHARE,
  cameraAt,
  cameraAtInto,
  cardFacesStorage,
  cardFlipFaces,
  cardFlipFacesInto,
  drawsOtherCards,
  flightEnergy,
  grandTourEnergy,
  liveEnds,
  moveEnergy,
  smootherstep,
} from '../../../src/runtime/stage/space/flights.ts';
import {
  DEGREE,
  type Pose,
  type Vec3,
  angleBetween,
  cameraView,
  cardTransform,
  dot,
  mutablePose,
  projectPoint,
  rotateVector,
  screenProjection,
  subtract,
} from '../../../src/runtime/stage/space/math.ts';
import { deckOf, screenCorners, stage } from './space-fixtures.ts';

type MoveId = PageMoveId | FixedMoveId;

const ALL_MOVES: readonly MoveId[] = [...PAGE_MOVE_IDS, ...FIXED_MOVE_IDS];
/** The page moves drawn in screen space: every page move but `particles`. */
const SCREEN_MOVES: readonly PageMoveId[] = PAGE_MOVE_IDS.filter((id) => id !== 'particles');
/** The moves that move the camera: every move but the screen-space page moves. */
const CAMERA_MOVES: readonly MoveId[] = ALL_MOVES.filter(
  (id) => !SCREEN_MOVES.some((screen) => screen === id),
);
const SEEDS = [0, 0.13, 0.37, 0.5, 0.71, 0.99];
const WIDE = stage(16 / 9);
/** Step of the finite differences at the ends of a move. */
const EPSILON = 1e-3;
/** Samples of a move's path when its length is measured. */
const PATH_SAMPLES = 200;
/** Largest speed at either end, as a share of the length of the move's path. */
const END_SPEED_SHARE = 1e-3;
/** Largest turning speed at either end, in radians per unit of progress. */
const END_TURN_SPEED = 1e-3;
/** Largest rise or fall of an energy at either end, per unit of progress. */
const END_ENERGY_SLOPE = 1e-3;
/** Poses computed two ways agree to this many CSS px and radians. */
const POSITION_TOLERANCE_PX = 1e-6;
const ANGLE_TOLERANCE = 1e-7;
/** Progress at which the grand tour reaches the overview, and at which it leaves it. */
const HOLD_START = GRAND_TOUR_OUT_MS / FIXED_MOVE_DURATION_MS['grand-tour'];
const HOLD_END = (GRAND_TOUR_OUT_MS + GRAND_TOUR_HOLD_MS) / FIXED_MOVE_DURATION_MS['grand-tour'];

/** Two neighboring slides of a deck: about 1.6 stage heights apart, folded in depth. */
const A: Pose = {
  position: [-1728, -1350, 594],
  rotation: [4 * DEGREE, 12 * DEGREE, -3 * DEGREE],
  scale: 1,
};
const B: Pose = {
  position: [0, -1480, -594],
  rotation: [-5 * DEGREE, -12 * DEGREE, 4 * DEGREE],
  scale: 1,
};
/** An overview of that deck: far in front of it, looking straight at it. */
const OVERVIEW: Pose = { position: [-864, -400, 9000], rotation: [0, 0, 0], scale: 1 };
const BACK: Vec3 = [0, 0, 1];

/** Progress values from 0 to 1 in `count` equal steps. */
function progresses(count: number): number[] {
  return Array.from({ length: count + 1 }, (_, index) => index / count);
}

function distance(a: Vec3, b: Vec3): number {
  return Math.hypot(...subtract(a, b));
}

/** How far the camera travels over `move`, summed over PATH_SAMPLES steps. */
function pathLength(move: MoveId, from: Pose, to: Pose): number {
  const points = progresses(PATH_SAMPLES).map(
    (t) => cameraAt(move, from, to, t, 0.3, OVERVIEW).position,
  );
  return points
    .slice(1)
    .reduce((sum, point, index) => sum + distance(point, points[index] ?? point), 0);
}

/** The largest distance the camera moves between two of `count` + 1 even progress steps. */
function largestStep(move: MoveId, from: Pose, to: Pose, count: number): number {
  const points = progresses(count).map((t) => cameraAt(move, from, to, t, 0.3, OVERVIEW).position);
  return Math.max(
    ...points.slice(1).map((point, index) => distance(point, points[index] ?? point)),
  );
}

/** The end poses each move flies between in these tests. */
function endsOf(move: MoveId): readonly [Pose, Pose] {
  if (move === 'overview-enter') {
    return [A, OVERVIEW];
  }
  if (move === 'overview-leave') {
    return [OVERVIEW, B];
  }
  return move === 'card-flip' ? [A, A] : [A, B];
}

/** Whether two poses agree to POSITION_TOLERANCE_PX and ANGLE_TOLERANCE. */
function samePose(a: Pose, b: Pose): boolean {
  return (
    distance(a.position, b.position) < POSITION_TOLERANCE_PX &&
    angleBetween(a.rotation, b.rotation) < ANGLE_TOLERANCE
  );
}

/** The signed area of a card's projected quad seen from A: positive the right way round. */
function determinant(card: Pose): number {
  const [topLeft, topRight, , bottomLeft] = screenCorners(A, card, WIDE);
  if (!topLeft || !topRight || !bottomLeft) {
    return Number.NaN;
  }
  const right = subtract(topRight, topLeft);
  const down = subtract(bottomLeft, topLeft);
  return right[0] * down[1] - right[1] * down[0];
}

test('every move starts and ends exactly on its poses', () => {
  for (const move of ALL_MOVES) {
    for (const seed of SEEDS) {
      expect(cameraAt(move, A, B, 0, seed, OVERVIEW)).toEqual(A);
      expect(cameraAt(move, A, B, 1, seed, OVERVIEW)).toEqual(B);
    }
  }
});

test('cameraAtInto gives the camera of cameraAt, written into the pose it is given, every frame', () => {
  const out = mutablePose();
  const ends = new Set<Pose>([A, B, OVERVIEW]);
  for (const move of ALL_MOVES) {
    for (const seed of SEEDS) {
      for (const t of [-0.5, 0, ...progresses(40), 1, 1.5]) {
        const into = cameraAtInto(move, A, B, t, seed, OVERVIEW, out);
        const made = cameraAt(move, A, B, t, seed, OVERVIEW);
        // Where cameraAt returns a pose it was given (an end, a held camera, the grand tour's
        // hold), so does cameraAtInto; otherwise it returns the pose it wrote.
        expect(into, `${move} ${t}`).toBe(ends.has(made) ? made : out);
        expect(into, `${move} ${t}`).toEqual(made);
      }
    }
  }
});

test('cameraAt and cameraAtInto give the cameras they gave before the output-argument forms', () => {
  /**
   * The poses below were computed once by the choreography before the output-argument forms,
   * whose rotation math took its norms with Math.hypot; the square roots of sums of squares
   * taken now round differently, by a few units in the last place. Positions and angles lie
   * within this distance of them, in CSS px and radians; the largest difference measured is
   * 2.3e-13.
   */
  const GOLDEN_TOLERANCE = 1e-9;
  const SEED = 0.37;
  const GOLDEN: readonly (readonly [MoveId, number, Vec3, Vec3])[] = [
    [
      'particles',
      0.37,
      [-1718.8527538789908, -1511.0585884183304, 5642.602965737242],
      [0.029066966981390073, -0.027295698850058475, 0.018197132566705652],
    ],
    ['particles', -0.2, A.position, A.rotation],
    [
      'step-descend',
      0.6,
      [-581.383095366351, -1419.9785765341999, 222.70123418126457],
      [-0.042637858662207574, -0.07451651933686092, 0.037944940557820626],
    ],
    ['card-flip', 0.5, A.position, A.rotation],
    [
      'grand-tour',
      0.15,
      [-458.0241348612692, -1304.2321078867562, 7713.839124047004],
      [0.04263247833741879, 0.13282040544850926, -0.03122380961145695],
    ],
    ['overview-enter', 1.3, B.position, B.rotation],
    [
      'overview-leave',
      0.8,
      [-140.10619293065457, -1456.4039336952092, -407.2110887476072],
      [-0.07937259360860781, -0.18471949920415467, 0.06440056765866084],
    ],
  ];
  const out = mutablePose();
  for (const [move, t, position, rotation] of GOLDEN) {
    for (const camera of [
      cameraAt(move, A, B, t, SEED, OVERVIEW),
      cameraAtInto(move, A, B, t, SEED, OVERVIEW, out),
    ]) {
      expect(distance(camera.position, position), `${move} ${t}`).toBeLessThanOrEqual(
        GOLDEN_TOLERANCE,
      );
      expect(distance(camera.rotation, rotation), `${move} ${t}`).toBeLessThanOrEqual(
        GOLDEN_TOLERANCE,
      );
      expect(camera.scale, `${move} ${t}`).toBe(1);
    }
  }
});

test('every move that moves the camera leaves and lands at rest', () => {
  // The screen-space moves hold the camera and cut to the destination as they end.
  const moving = CAMERA_MOVES.flatMap((move) => {
    const [from, to] = endsOf(move);
    // A move in place (the card flip) has no path of its own; a stage height stands in.
    const span = Math.max(pathLength(move, from, to), WIDE.height);
    return SEEDS.flatMap((seed) =>
      [
        [0, EPSILON],
        [1 - EPSILON, 1],
      ].flatMap(([start = 0, end = 0]) => {
        const a = cameraAt(move, from, to, start, seed, OVERVIEW);
        const b = cameraAt(move, from, to, end, seed, OVERVIEW);
        const speed = distance(a.position, b.position) / EPSILON;
        const turn = angleBetween(a.rotation, b.rotation) / EPSILON;
        return speed < span * END_SPEED_SHARE && turn < END_TURN_SPEED
          ? []
          : [`${move} seed ${seed} at ${start}: speed ${speed}, turn ${turn}`];
      }),
    );
  });
  expect(moving).toEqual([]);
});

test('energy is 0 at both ends', () => {
  expect(ALL_MOVES.map((move) => [moveEnergy(move, 0), moveEnergy(move, 1)])).toEqual(
    ALL_MOVES.map(() => [0, 0]),
  );
});

test.each(SCREEN_MOVES)(
  'screen-space moves hold the camera and draw no other cards: %s',
  (move) => {
    const poses = progresses(10)
      .slice(0, -1)
      .map((t) => cameraAt(move, A, B, t, 0.3, OVERVIEW));
    expect(poses.every((pose) => pose === A)).toBe(true);
    expect(drawsOtherCards(move)).toBe(false);
    expect(liveEnds(move)).toEqual({ from: true, to: true });
  },
);

test('particles flies the swoop and draws the other cards', () => {
  const middle = cameraAt('particles', A, B, 0.5, 0.3, OVERVIEW);
  expect(distance(middle.position, A.position)).toBeGreaterThan(distance(A.position, B.position));
  expect(drawsOtherCards('particles')).toBe(true);
  expect(liveEnds('particles')).toEqual({ from: true, to: true });
  const steps = progresses(10);
  expect(steps.map((t) => moveEnergy('particles', t))).toEqual(steps.map(flightEnergy));
});

describe('swoop', () => {
  test('pulls out toward the overview, past both cards', () => {
    const back = rotateVector(OVERVIEW.rotation, BACK);
    const span = distance(A.position, B.position);
    const nearest = Math.max(dot(A.position, back), dot(B.position, back));
    const out = SEEDS.map(
      (seed) => dot(cameraAt('particles', A, B, 0.5, seed, OVERVIEW).position, back) - nearest,
    );
    expect(Math.min(...out)).toBeGreaterThan(span);
  });

  test('draws its arc from the seed, and the same seed draws the same arc', () => {
    const first = cameraAt('particles', A, B, 0.4, 0.13, OVERVIEW);
    expect(cameraAt('particles', A, B, 0.4, 0.13, OVERVIEW)).toEqual(first);
    const other = cameraAt('particles', A, B, 0.4, 0.71, OVERVIEW);
    expect(
      distance(other.position, first.position) > 1 ||
        angleBetween(other.rotation, first.rotation) > DEGREE,
    ).toBe(true);
  });

  test('stays put between two equal poses', () => {
    const drift = [0.25, 0.5, 0.75].map((t) =>
      distance(cameraAt('particles', A, A, t, 0.4, A).position, A.position),
    );
    expect(Math.max(...drift)).toBeLessThan(1e-9);
  });

  test('swoop keeps the live card that carries the screen in front of the near plane', () => {
    // A card with a corner below CAMERA_NEAR_W is hidden whole. The card left carries the
    // screen until the handover and the card flown to after it; neither passes the limit
    // then. The other live card may: in the helix and the ring a neighbor at the side stands
    // behind the eye of a card at rest, which the rule of no overlap at rest demands, and
    // the camera passes it on its way out or in.
    const decks = [deckOf(11), deckOf(60, [4]), deckOf(23, [1, 2, 3, 4]), deckOf(2)];
    const near: string[] = [];
    for (const id of SPACE_IDS) {
      for (const aspect of [0.5, 16 / 9, 2.9]) {
        for (const slides of decks) {
          const stageSize = stage(aspect);
          const space = arrange(id, slides, stageSize);
          const last = space.cards.length - 1;
          // Neighbors both ways, from a slide's last step, and jumps across the deck.
          const pairs: readonly (readonly [number, number])[] = [
            [0, 1],
            [1, 0],
            [Math.floor(last / 2), Math.floor(last / 2) + 1],
            [last, last - 1],
            [0, last],
            [last, 0],
            [Math.floor(last / 3), Math.floor((2 * last) / 3)],
          ];
          for (const [fromSlide, toSlide] of pairs) {
            const from = space.cards[fromSlide]?.at(-1);
            const to = space.cards[toSlide]?.[0];
            if (from === undefined || to === undefined || fromSlide === toSlide) {
              continue;
            }
            for (const seed of SEEDS) {
              for (const t of progresses(48)) {
                const camera = cameraAt('particles', from, to, t, seed, space.overview);
                const carrier = t <= 0.5 ? from : to;
                if (
                  screenCorners(camera, carrier, stageSize).some(([, , w]) => w < CAMERA_NEAR_W)
                ) {
                  near.push(
                    `${id} ${aspect} ${slides.length} ${fromSlide}→${toSlide} ${seed} ${t}`,
                  );
                }
              }
            }
          }
        }
      }
    }
    expect(near).toEqual([]);
  });
});

/** The corners of a unit square in the order of a quad's outline: TL, TR, BR, BL. */
const OUTLINE: readonly (readonly [number, number])[] = [
  [0, 0],
  [1, 0],
  [1, 1],
  [0, 1],
];

/**
 * The signed area of the screen quad that `transform` (cardTransform) maps the unit square
 * to: positive when the card shows the right way round on a screen whose y grows downward.
 */
function signedArea(transform: Float32Array): number {
  const points = OUTLINE.map(([u, v]) => projectPoint(transform, u, v));
  return points.reduce((sum, [x, y], index) => {
    const [nextX, nextY] = points[(index + 1) % points.length] ?? [x, y];
    return sum + x * nextY - nextX * y;
  }, 0);
}

/** The perspective w of the unit square's corner nearest the eye under `transform`. */
function nearestW(transform: Float32Array): number {
  const [, , , w0 = 0, , , , w1 = 0, , , , , , , , w3 = 0] = transform;
  return Math.min(w3, w0 + w3, w1 + w3, w0 + w1 + w3);
}

describe('swoop and the fade of the other cards', () => {
  test('never mirrors the card on screen, and other cards cross the near limit only while the energy is low', () => {
    // The other cards show with the move's energy, which stays below a third over the
    // first and last VANTAGE_SHARE of the flight; a card that comes nearer the eye than
    // CAMERA_NEAR_W must do it there, where it is faint, so that its fade hides the cut.
    const decks = [deckOf(11), deckOf(23, [1, 2, 3, 4]), deckOf(2)];
    const found: string[] = [];
    const matrix = new Float32Array(16);
    for (const id of SPACE_IDS) {
      for (const aspect of [0.5, 16 / 9, 2.9]) {
        for (const slides of decks) {
          const stageSize = stage(aspect);
          const projection = screenProjection(stageSize, deckPerspectivePx(stageSize));
          const space = arrange(id, slides, stageSize);
          const cards = space.cards.flatMap((stack, slide) =>
            stack.map((pose, step) => ({ name: `${slide}/${step}`, pose })),
          );
          const last = space.cards.length - 1;
          const pairs: readonly (readonly [number, number])[] = [
            [0, 1],
            [1, 0],
            [Math.floor(last / 2), Math.floor(last / 2) + 1],
            [last, last - 1],
            [0, last],
            [last, 0],
            [Math.floor(last / 3), Math.floor((2 * last) / 3)],
          ];
          for (const [fromSlide, toSlide] of pairs) {
            const from = space.cards[fromSlide]?.at(-1);
            const to = space.cards[toSlide]?.[0];
            if (from === undefined || to === undefined || fromSlide === toSlide) {
              continue;
            }
            for (const seed of [0, 0.37, 0.71]) {
              let previous: { readonly t: number; readonly near: readonly boolean[] } | null = null;
              for (const t of progresses(48)) {
                const camera = cameraAt('particles', from, to, t, seed, space.overview);
                const view = cameraView(camera);
                const carrier = t <= 0.5 ? from : to;
                const flight = `${id} ${aspect} ${slides.length} ${fromSlide}→${toSlide} ${seed} ${t}`;
                if (
                  signedArea(cardTransform(projection, stageSize, view, carrier, stageSize)) <= 0
                ) {
                  found.push(`${flight}: the card on screen is mirrored`);
                }
                const near = cards.map(
                  (card) =>
                    nearestW(
                      cardTransform(projection, stageSize, view, card.pose, stageSize, matrix),
                    ) < CAMERA_NEAR_W,
                );
                const before = previous;
                if (before !== null) {
                  const inWindow = before.t < VANTAGE_SHARE || t > 1 - VANTAGE_SHARE;
                  cards.forEach((card, index) => {
                    const crossed = near[index] !== before.near[index];
                    if (crossed && card.pose !== carrier && !inWindow) {
                      found.push(`${flight}: ${card.name} crosses the near limit`);
                    }
                  });
                }
                previous = { t, near };
              }
            }
          }
        }
      }
    }
    expect(found).toEqual([]);
  });
});

describe('step-descend', () => {
  /** A card turned about its vertical axis, and the step card 1.25 stage heights below it. */
  const card: Pose = { position: [300, -200, 100], rotation: [0, 20 * DEGREE, 0], scale: 1 };
  const below: Pose = { position: [300, -200 + 1350, 100], rotation: card.rotation, scale: 1 };

  test('moves between the step cards the same way for every seed and overview', () => {
    const steps = progresses(10);
    expect(steps.map((t) => cameraAt('step-descend', card, below, t, 0.8, card))).toEqual(
      steps.map((t) => cameraAt('step-descend', card, below, t, 0, OVERVIEW)),
    );
  });

  test('eases back from the cards on the way, so the gap between them shows', () => {
    const back = rotateVector(card.rotation, BACK);
    const middle = cameraAt('step-descend', card, below, 0.5, 0, OVERVIEW);
    expect(dot(subtract(middle.position, card.position), back)).toBeGreaterThan(0);
    expect(middle.position[1]).toBeCloseTo((card.position[1] + below.position[1]) / 2, 6);
  });
});

describe('card-flip', () => {
  test('keeps the camera on the card and draws no other card', () => {
    const poses = progresses(10)
      .slice(0, -1)
      .map((t) => cameraAt('card-flip', A, A, t, 0.3, OVERVIEW));
    expect(poses.every((pose) => pose === A)).toBe(true);
    expect(drawsOtherCards('card-flip')).toBe(false);
  });

  test('the card flip never shows a mirrored face', () => {
    // The face toward the eye turns the right way round; the face away is seen from behind.
    const mirrored = progresses(64)
      .filter((t) => t !== 0.5)
      .flatMap((t) => {
        const faces = cardFlipFaces(A, t, WIDE);
        const [facing, away] = t < 0.5 ? [faces.from, faces.to] : [faces.to, faces.from];
        return determinant(facing) > 0 && determinant(away) < 0 ? [] : [t];
      });
    expect(mirrored).toEqual([]);
  });

  test('turns the card over half a turn about its vertical axis, the other page on its back', () => {
    expect(cardFlipFaces(A, 0, WIDE).from).toBe(A);
    expect(cardFlipFaces(A, 1, WIDE).to).toBe(A);
    const errors = [0.2, 0.5, 0.8].map((t) => {
      const { from, to } = cardFlipFaces(A, t, WIDE);
      return Math.max(
        Math.abs(angleBetween(from.rotation, to.rotation) - Math.PI),
        Math.abs(angleBetween(from.rotation, A.rotation) - Math.PI * smootherstep(t)),
      );
    });
    expect(Math.max(...errors)).toBeLessThan(1e-6);
  });

  test('cardFlipFacesInto writes the faces of cardFlipFaces into the faces it is given', () => {
    const out = cardFacesStorage();
    for (const t of [-0.5, 0, ...progresses(30), 1, 1.5]) {
      const into = cardFlipFacesInto(A, t, WIDE, out);
      expect(into).toBe(out);
      expect(into.from).toBe(out.from);
      expect(into.to).toBe(out.to);
      expect(into).toEqual(cardFlipFaces(A, t, WIDE));
    }
  });

  test('backs away as it turns, so no corner comes nearer the eye than at rest', () => {
    const nearest = progresses(64).flatMap((t) => {
      const { from, to } = cardFlipFaces(A, t, WIDE);
      return [from, to].flatMap((face) => screenCorners(A, face, WIDE).map(([, , w]) => w));
    });
    expect(Math.min(...nearest)).toBeGreaterThanOrEqual(1 - 1e-9);
  });
});

describe('grand-tour', () => {
  test('grand-tour holds the overview pose between its out and in phases', () => {
    const hold = [
      HOLD_START,
      ...progresses(20).filter((t) => t > HOLD_START && t < HOLD_END),
      HOLD_END,
    ];
    expect(hold.every((t) => cameraAt('grand-tour', A, B, t, 0.3, OVERVIEW) === OVERVIEW)).toBe(
      true,
    );
    expect(cameraAt('grand-tour', A, B, HOLD_START / 2, 0.3, OVERVIEW)).not.toEqual(OVERVIEW);
    expect(cameraAt('grand-tour', A, B, (HOLD_END + 1) / 2, 0.3, OVERVIEW)).not.toEqual(OVERVIEW);
  });

  test('flies to the overview and on to the destination without a jump', () => {
    // A smooth path halves its largest step when the steps halve; a jump would not.
    const coarse = largestStep('grand-tour', A, B, 400);
    expect(largestStep('grand-tour', A, B, 800)).toBeLessThan(coarse * 0.6);
  });

  test('glows in full over the hold, and less outside it', () => {
    const steps = progresses(100);
    const held = steps.filter((t) => t >= HOLD_START && t <= HOLD_END);
    const legs = steps.filter((t) => t < HOLD_START || t > HOLD_END);
    expect(held.map(grandTourEnergy)).toEqual(held.map(() => 1));
    expect(Math.max(...legs.map(grandTourEnergy))).toBeLessThan(1);
    expect(Math.min(...legs.map(grandTourEnergy))).toBeGreaterThanOrEqual(0);
    expect(steps.map((t) => moveEnergy('grand-tour', t))).toEqual(steps.map(grandTourEnergy));
  });
});

describe('overview-enter and overview-leave', () => {
  /** Progress values inside the moves. */
  const inside = progresses(40).slice(1, -1);

  test('fly the grand tour’s way out to the overview and its way in from there', () => {
    const apart = inside.flatMap((t) => {
      const enter = cameraAt('overview-enter', A, OVERVIEW, t, 0.3, OVERVIEW);
      const tourOut = cameraAt('grand-tour', A, B, t * HOLD_START, 0.3, OVERVIEW);
      const leave = cameraAt('overview-leave', OVERVIEW, B, t, 0.3, OVERVIEW);
      const tourIn = cameraAt('grand-tour', A, B, HOLD_END + t * (1 - HOLD_END), 0.3, OVERVIEW);
      return samePose(enter, tourOut) && samePose(leave, tourIn) ? [] : [t];
    });
    expect(apart).toEqual([]);
  });

  test('draw the other cards, and live only the card the camera leaves or flies to', () => {
    expect(drawsOtherCards('overview-enter')).toBe(true);
    expect(drawsOtherCards('overview-leave')).toBe(true);
    expect(liveEnds('overview-enter')).toEqual({ from: true, to: false });
    expect(liveEnds('overview-leave')).toEqual({ from: false, to: true });
    const others = ['step-descend', 'card-flip', 'grand-tour'] as const;
    expect(others.map(liveEnds)).toEqual(others.map(() => ({ from: true, to: true })));
    expect(others.map(drawsOtherCards)).toEqual([true, false, true]);
  });
});

describe('energies', () => {
  test('flightEnergy is 0 at both ends and 1 at the middle, symmetric about it', () => {
    expect([flightEnergy(0), flightEnergy(0.5), flightEnergy(1)]).toEqual([0, 1, 0]);
    expect([flightEnergy(-0.5), flightEnergy(1.5)]).toEqual([0, 0]);
    const rising = [0, 0.1, 0.2, 0.3, 0.4, 0.5].map(flightEnergy);
    expect(rising).toEqual(rising.toSorted((a, b) => a - b));
    expect(new Set(rising).size).toBe(rising.length);
    const asymmetry = [0.1, 0.2, 0.3, 0.4].map((t) =>
      Math.abs(flightEnergy(1 - t) - flightEnergy(t)),
    );
    expect(Math.max(...asymmetry)).toBeLessThan(1e-12);
  });

  test('every energy leaves 0 and comes back to it with zero slope', () => {
    const slopes = ALL_MOVES.flatMap((move) => [
      moveEnergy(move, EPSILON) / EPSILON,
      moveEnergy(move, 1 - EPSILON) / EPSILON,
    ]);
    expect(Math.max(...slopes)).toBeLessThan(END_ENERGY_SLOPE);
  });

  test('smootherstep runs from 0 to 1 with flat ends, symmetric about the middle', () => {
    expect([smootherstep(0), smootherstep(0.5), smootherstep(1)]).toEqual([0, 0.5, 1]);
    expect(smootherstep(0.3)).toBeCloseTo(1 - smootherstep(0.7), 12);
    expect(smootherstep(EPSILON) / EPSILON).toBeLessThan(END_ENERGY_SLOPE);
  });
});
