import { SPACE_IDS, type SpaceId } from '../../../src/deck-data.ts';
import type { CssSize } from '../../../src/runtime/stage/backend.ts';
import { DECK_PERSPECTIVE, STEP_GAP } from '../../../src/runtime/stage/constants.ts';
import {
  type DeckSpace,
  arrange,
  deckPerspectivePx,
} from '../../../src/runtime/stage/space/arrangement.ts';
import {
  type Vec3,
  angleBetween,
  composePose,
  inversePose,
} from '../../../src/runtime/stage/space/math.ts';
import {
  type SpaceSlide,
  cardsOf,
  deckOf,
  deckOfLayouts,
  onStage,
  overlaps,
  screenCorners,
  stage,
} from './space-fixtures.ts';

/** Stage aspects from the narrowest to the widest the canvas mode supports. */
const ASPECTS = [0.5, 16 / 9, 2.9] as const;
/** Step counts per slide: every slide 1 step, every slide 4 steps, 1 to 4 steps in turn. */
const STEP_PATTERNS: readonly (readonly number[])[] = [[1], [4], [1, 2, 3, 4]];
const WIDE = stage(16 / 9);
/** Smallest projected size of a card in the overview of a small deck on a 16:9 stage. */
const MIN_OVERVIEW_CARD_SCALE = 0.13;
/** Largest deck that keeps every card at MIN_OVERVIEW_CARD_SCALE in the overview. */
const LARGEST_LEGIBLE_DECK = 11;
/** Positions computed two ways agree to this many CSS px. */
const POSITION_TOLERANCE_PX = 1e-6;
/** Rotations computed two ways agree to this many radians. */
const ANGLE_TOLERANCE = 1e-7;

function edge(a: Vec3, b: Vec3): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1]);
}

/**
 * A card's projected size relative to its size at rest: the smaller of its width (the
 * mean of its top and bottom edges) over the stage width and its height (the mean of its
 * left and right edges) over the stage height.
 */
function projectedSize(corners: readonly Vec3[], stageSize: CssSize): number {
  const [topLeft, topRight, bottomRight, bottomLeft] = corners;
  if (!topLeft || !topRight || !bottomRight || !bottomLeft) {
    return Number.NaN;
  }
  const width = (edge(topLeft, topRight) + edge(bottomLeft, bottomRight)) / 2;
  const height = (edge(topLeft, bottomLeft) + edge(topRight, bottomRight)) / 2;
  return Math.min(width / stageSize.width, height / stageSize.height);
}

function firstCard(space: DeckSpace, slide: number): Vec3 {
  return space.cards[slide]?.[0]?.position ?? [Number.NaN, Number.NaN, Number.NaN];
}

/** Eleven slides of one step, but slide `tall` has `steps` steps. */
function deckWith(tall: number, steps: number): SpaceSlide[] {
  const slides = deckOf(11);
  const slide = slides[tall];
  if (slide !== undefined) {
    slides[tall] = {
      ...slide,
      steps: Array.from({ length: steps }, (_, step) => `<p>${step}</p>`),
    };
  }
  return slides;
}

/** How far the helix climbs from slide 4 to slide 5 when slide 5 has `steps` steps. */
function helixRise(steps: number): number {
  const space = arrange('helix', deckWith(5, steps), WIDE);
  return firstCard(space, 4)[1] - firstCard(space, 5)[1];
}

/** The largest distance of a first card from the axis of the ring of `count` slides. */
function ringRadius(count: number, steps: number): number {
  const space = arrange('ring', deckOf(count, [steps]), WIDE);
  return Math.max(...space.cards.map((stack) => Math.abs(stack[0]?.position[0] ?? 0)));
}

test.each([1, 2, 5, 11, 30, 60])(
  'no card overlaps another at rest with %i slides of 1 to 4 steps',
  (count) => {
    const found = SPACE_IDS.flatMap((id) =>
      STEP_PATTERNS.flatMap((steps) =>
        ASPECTS.flatMap((aspect) =>
          overlaps(arrange(id, deckOf(count, steps), stage(aspect)), stage(aspect)).map(
            (overlap) => `${id}, steps ${steps.join(' ')}, aspect ${aspect}: ${overlap}`,
          ),
        ),
      ),
    );
    expect(found).toEqual([]);
  },
);

test('no card overlaps another with several cover and end slides anywhere in the deck', () => {
  const slides = deckOfLayouts([
    ['default', 2],
    ['cover', 4],
    ['default', 1],
    ['end', 3],
    ['cover', 1],
    ['default', 4],
    ['end', 2],
    ['default', 1],
  ]);
  const found = SPACE_IDS.flatMap((id) =>
    ASPECTS.flatMap((aspect) =>
      overlaps(arrange(id, slides, stage(aspect)), stage(aspect)).map(
        (overlap) => `${id}, aspect ${aspect}: ${overlap}`,
      ),
    ),
  );
  expect(found).toEqual([]);
});

test.each(SPACE_IDS)('the %s places one card of scale 1 per step of every slide', (id) => {
  const slides = deckOf(7, [1, 2, 3, 4]);
  const space = arrange(id, slides, WIDE);
  expect(space.cards.map((stack) => stack.length)).toEqual(
    slides.map((slide) => slide.steps.length),
  );
  expect(new Set(cardsOf(space).map((card) => card.pose.scale))).toEqual(new Set([1]));
});

test.each(SPACE_IDS)(
  'step cards sit STEP_GAP stage heights below the previous card in its frame in the %s',
  (id) => {
    const below = WIDE.height * (1 + STEP_GAP);
    const space = arrange(id, deckOf(11, [4, 3, 2, 1]), WIDE);
    const found = space.cards.flatMap((stack, slide) =>
      stack.slice(1).flatMap((card, index) => {
        const previous = stack[index] ?? card;
        const relative = composePose(inversePose(previous), card);
        const [x, y, z] = relative.position;
        const off =
          Math.abs(x) > POSITION_TOLERANCE_PX ||
          Math.abs(y - below) > POSITION_TOLERANCE_PX ||
          Math.abs(z) > POSITION_TOLERANCE_PX ||
          angleBetween(relative.rotation, [0, 0, 0]) > ANGLE_TOLERANCE ||
          card.rotation !== previous.rotation;
        return off ? [`slide ${slide} step ${index + 1}: ${relative.position.join(', ')}`] : [];
      }),
    );
    expect(found).toEqual([]);
  },
);

describe('slides are spaced by the heights of their stacks', () => {
  test('a 4-step slide rises further above the previous slide of the helix', () => {
    expect(helixRise(4)).toBeGreaterThan(helixRise(1));
  });

  test('the slides a turn above a 4-step slide of the helix clear its whole stack', () => {
    // A lone tall stack among short ones: the climb of one turn alone would not clear it.
    const found = Array.from({ length: LARGEST_LEGIBLE_DECK }, (_, tall) =>
      overlaps(arrange('helix', [...deckWith(tall, 4), ...deckOf(11)], WIDE), WIDE).map(
        (overlap) => `slide ${tall} tall: ${overlap}`,
      ),
    ).flat();
    expect(found).toEqual([]);
  });

  test('a 4-step slide in the top row pushes the bottom row of the constellation down', () => {
    // Eleven slides: the start, then five in the top row and five in the bottom row.
    const topRow = [1, 2, 3, 4, 5];
    const bottomRow = [6, 7, 8, 9, 10];
    const half = WIDE.height / 2;
    const tall = arrange('constellation', deckWith(2, 4), WIDE);
    const short = arrange('constellation', deckWith(2, 1), WIDE);
    /** The gap between the top row's lowest card and the bottom row's highest card. */
    const rowGap = (space: DeckSpace): number =>
      Math.min(...bottomRow.map((slide) => firstCard(space, slide)[1] - half)) -
      Math.max(
        ...topRow.map((slide) => (space.cards[slide]?.at(-1)?.position[1] ?? Number.NaN) + half),
      );
    // The gap stays the same within the vertical reach of the tilt, and the bottom row moves
    // down by about the three added cards.
    expect(rowGap(tall)).toBeGreaterThan(0);
    expect(Math.abs(rowGap(tall) - rowGap(short))).toBeLessThan(0.01 * WIDE.height);
    expect(firstCard(tall, 6)[1] - firstCard(short, 6)[1]).toBeGreaterThan(
      3 * (1 + STEP_GAP) * WIDE.height - half,
    );
  });

  test('the ring grows its radius with the default slide count, not with the stack heights', () => {
    expect(ringRadius(30, 1)).toBeGreaterThan(ringRadius(11, 1));
    expect(ringRadius(60, 1)).toBeGreaterThan(ringRadius(30, 1));
    expect(ringRadius(11, 4)).toBeCloseTo(ringRadius(11, 1), 6);
  });
});

test('the overview fits every card of every stack', () => {
  const decks = [deckOf(1), deckOf(60, [4]), deckOf(23, [1, 2, 3, 4])];
  const outside = SPACE_IDS.flatMap((id) =>
    ASPECTS.flatMap((aspect) =>
      decks.flatMap((slides) => {
        const space = arrange(id, slides, stage(aspect));
        return cardsOf(space).flatMap((card) =>
          screenCorners(space.overview, card.pose, stage(aspect))
            .filter((corner) => !onStage(corner, stage(aspect)))
            .map(
              ([x, y, w]) =>
                `${id}, ${slides.length} slides, aspect ${aspect}, ${card.name}: ${x}, ${y}, w ${w}`,
            ),
        );
      }),
    ),
  );
  expect(outside).toEqual([]);
});

test('the overview shows every card at 13% or more on 16:9 for 11 slides of one step', () => {
  const small = SPACE_IDS.flatMap((id) =>
    Array.from({ length: LARGEST_LEGIBLE_DECK }, (_, index) => {
      const space = arrange(id, deckOf(index + 1), WIDE);
      return cardsOf(space).flatMap((card) => {
        const size = projectedSize(screenCorners(space.overview, card.pose, WIDE), WIDE);
        return size >= MIN_OVERVIEW_CARD_SCALE
          ? []
          : [`${id}, ${index + 1} slides, ${card.name}: ${size}`];
      });
    }).flat(),
  );
  expect(small).toEqual([]);
});

describe('cover takes the start position and end the last position', () => {
  const inOrder = deckOfLayouts([
    ['cover', 1],
    ['default', 1],
    ['default', 2],
    ['default', 1],
    ['default', 1],
    ['end', 1],
  ]);
  const shuffled = deckOfLayouts([
    ['default', 1],
    ['default', 2],
    ['end', 1],
    ['default', 1],
    ['cover', 1],
    ['default', 1],
  ]);

  test.each(SPACE_IDS)('in the %s, wherever the slides stand in the deck', (id: SpaceId) => {
    const expected = arrange(id, inOrder, WIDE);
    const actual = arrange(id, shuffled, WIDE);
    expect(actual.cards[4]).toEqual(expected.cards[0]);
    expect(actual.cards[2]).toEqual(expected.cards[5]);
  });

  test('the constellation starts at its far left', () => {
    const space = arrange('constellation', inOrder, WIDE);
    const xs = space.cards.map((stack) => stack[0]?.position[0] ?? Number.NaN);
    expect(Math.min(...xs)).toBe(xs[0]);
  });

  test('the helix climbs from the cover to the end slide', () => {
    const space = arrange('helix', inOrder, WIDE);
    const ys = space.cards.map((stack) => stack[0]?.position[1] ?? Number.NaN);
    expect(ys).toEqual(ys.toSorted((a, b) => b - a));
    expect(new Set(ys).size).toBe(ys.length);
  });

  test('the ring stands the cover and the end slide in its middle', () => {
    const space = arrange('ring', inOrder, WIDE);
    const ring = space.cards.slice(1, -1).map((stack) => stack[0]?.position ?? [0, 0, 0]);
    const xs = ring.map(([x]) => x);
    const zs = ring.map(([, , z]) => z);
    const middle = [firstCard(space, 0), firstCard(space, inOrder.length - 1)];
    const outside = middle.filter(
      ([x, , z]) =>
        x <= Math.min(...xs) ||
        x >= Math.max(...xs) ||
        z <= Math.min(...zs) ||
        z >= Math.max(...zs),
    );
    expect(outside).toEqual([]);
  });
});

test.each(SPACE_IDS)('the %s scales with the stage height', (id: SpaceId) => {
  const slides = deckOf(9, [1, 3]);
  const small = cardsOf(arrange(id, slides, WIDE));
  const large = cardsOf(arrange(id, slides, { width: WIDE.width * 2, height: WIDE.height * 2 }));
  const found = small.flatMap((card, index) => {
    const twice = large[index]?.pose;
    const off =
      twice === undefined ||
      card.pose.position.some(
        (value, axis) => Math.abs((twice.position[axis] ?? 0) - value * 2) > POSITION_TOLERANCE_PX,
      ) ||
      twice.rotation.some((value, axis) => value !== card.pose.rotation[axis]);
    return off ? [card.name] : [];
  });
  expect(found).toEqual([]);
});

/** `slide` with a recap card asked for. */
function recapped(slide: SpaceSlide): SpaceSlide {
  return { ...slide, recap: true };
}

test.each(SPACE_IDS)('%s stacks the recap card of an end slide under its steps', (id) => {
  const slides = deckOf(5, [2]);
  const end = slides.length - 1;
  const without = arrange(id, slides, WIDE);
  const withRecap = arrange(
    id,
    slides.map((slide, index) => (index === end ? recapped(slide) : slide)),
    WIDE,
  );
  expect(without.cards[end]).toHaveLength(2);
  expect(withRecap.cards[end]).toHaveLength(3);
  // A recap flag on any other slide adds no card.
  const elsewhere = arrange(id, slides.map(recapped), WIDE);
  expect(elsewhere.cards.map((stack) => stack.length)).toEqual([2, 2, 2, 2, 3]);
});

test('rejects a deck without slides and a slide without steps', () => {
  expect(() => arrange('constellation', [], WIDE)).toThrow(RangeError);
  expect(() => arrange('ring', [{ layout: 'default', recap: false, steps: [] }], WIDE)).toThrow(
    RangeError,
  );
});

test('measures the deck perspective in stage heights', () => {
  expect(deckPerspectivePx(WIDE)).toBe(DECK_PERSPECTIVE * WIDE.height);
});
