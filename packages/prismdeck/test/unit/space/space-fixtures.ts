import type { SlideData, SlideLayout } from '../../../src/deck-data.ts';
import type { CssSize } from '../../../src/runtime/stage/backend.ts';
import { CAMERA_NEAR_W } from '../../../src/runtime/stage/constants.ts';
import { type DeckSpace, deckPerspectivePx } from '../../../src/runtime/stage/space/arrangement.ts';
import {
  type Pose,
  type Vec3,
  cameraView,
  cardTransform,
  inversePose,
  pointOf,
  projectPoint,
  rotateVector,
  screenProjection,
} from '../../../src/runtime/stage/space/math.ts';

/** The parts of a slide that the arrangements read. */
export type SpaceSlide = Pick<SlideData, 'layout' | 'recap' | 'steps'>;

const STAGE_HEIGHT = 1080;

/** A stage 1080 CSS px tall with the given width-to-height ratio. */
export function stage(aspect: number): CssSize {
  return { width: STAGE_HEIGHT * aspect, height: STAGE_HEIGHT };
}

function slide(layout: SlideLayout, steps: number): SpaceSlide {
  return {
    layout,
    recap: false,
    steps: Array.from({ length: steps }, (_, step) => `<p>${step}</p>`),
  };
}

/**
 * A deck of `count` slides: a `cover` first, an `end` last (from two slides on) and
 * `default` slides between. Slide i has `steps[i % steps.length]` steps.
 */
export function deckOf(count: number, steps: readonly number[] = [1]): SpaceSlide[] {
  return Array.from({ length: count }, (_, index) => {
    const layout: SlideLayout = index === 0 ? 'cover' : index === count - 1 ? 'end' : 'default';
    return slide(layout, steps[index % steps.length] ?? 1);
  });
}

/** A deck with one slide per entry: its layout and its step count. */
export function deckOfLayouts(layouts: readonly (readonly [SlideLayout, number])[]): SpaceSlide[] {
  return layouts.map(([layout, steps]) => slide(layout, steps));
}

/** One card of a deck space with a name for messages. */
export interface NamedCard {
  readonly name: string;
  readonly pose: Pose;
}

export function cardsOf(space: DeckSpace): NamedCard[] {
  return space.cards.flatMap((stack, slideIndex) =>
    stack.map((pose, step) => ({ name: `slide ${slideIndex} step ${step}`, pose })),
  );
}

/** The local corners of a card the size of `size`, clockwise from the top left. */
function localCorners(size: CssSize): Vec3[] {
  const halfWidth = size.width / 2;
  const halfHeight = size.height / 2;
  return [
    [-halfWidth, -halfHeight, 0],
    [halfWidth, -halfHeight, 0],
    [halfWidth, halfHeight, 0],
    [-halfWidth, halfHeight, 0],
  ];
}

/** A half-space n·p + offset ≥ 0. */
interface HalfSpace {
  readonly normal: Vec3;
  readonly offset: number;
}

/** Depth in px in front of a card plane below which a point counts as on the plane. */
const PLANE_EPSILON_PX = 1e-3;
/** Area in px² below which a clipped polygon counts as empty (a touching edge). */
const AREA_EPSILON_PX2 = 1e-6;

function signedDistance({ normal, offset }: HalfSpace, p: Vec3): number {
  return normal[0] * p[0] + normal[1] * p[1] + normal[2] * p[2] + offset;
}

/** Sutherland–Hodgman: the part of the convex polygon inside the half-space. */
function clip(polygon: readonly Vec3[], plane: HalfSpace): Vec3[] {
  const out: Vec3[] = [];
  polygon.forEach((current, index) => {
    const next = polygon[(index + 1) % polygon.length] ?? current;
    const a = signedDistance(plane, current);
    const b = signedDistance(plane, next);
    if (a >= 0) {
      out.push(current);
    }
    if (a >= 0 !== b >= 0) {
      const t = a / (a - b);
      out.push([
        current[0] + (next[0] - current[0]) * t,
        current[1] + (next[1] - current[1]) * t,
        current[2] + (next[2] - current[2]) * t,
      ]);
    }
  });
  return out;
}

function cross(a: Vec3, b: Vec3): Vec3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

function area(polygon: readonly Vec3[]): number {
  let sum: Vec3 = [0, 0, 0];
  polygon.forEach((a, index) => {
    const [x, y, z] = cross(a, polygon[(index + 1) % polygon.length] ?? a);
    sum = [sum[0] + x, sum[1] + y, sum[2] + z];
  });
  return Math.hypot(...sum) / 2;
}

/** A pose's map from world to local coordinates, in double precision. */
function toLocal(pose: Pose): (point: Vec3) => Vec3 {
  const inverse = inversePose(pose);
  const ex = rotateVector(inverse.rotation, [inverse.scale, 0, 0]);
  const ey = rotateVector(inverse.rotation, [0, inverse.scale, 0]);
  const ez = rotateVector(inverse.rotation, [0, 0, inverse.scale]);
  const [tx, ty, tz] = inverse.position;
  return ([x, y, z]) => [
    ex[0] * x + ey[0] * y + ez[0] * z + tx,
    ex[1] * x + ey[1] * y + ez[1] * z + ty,
    ex[2] * x + ey[2] * y + ez[2] * z + tz,
  ];
}

/**
 * Every pair of cards that overlap at rest, seen from a camera with the first card's pose:
 * "B in front of A" when part of B lies in the view frustum between card A and the eye,
 * and "B overlaps A in its plane" when B lies in A's plane and covers part of it.
 */
export function overlaps(space: DeckSpace, stageSize: CssSize): string[] {
  const distance = deckPerspectivePx(stageSize);
  const cards = cardsOf(space);
  const halfWidth = stageSize.width / 2;
  const halfHeight = stageSize.height / 2;
  const corners = cards.map((card) =>
    localCorners(stageSize).map((corner) => pointOf(card.pose, corner)),
  );
  // |x| ≤ (W/2)(1 − z/d) and |y| ≤ (H/2)(1 − z/d): the side planes meet at the eye.
  const frustum: HalfSpace[] = [
    { normal: [0, 0, 1], offset: -PLANE_EPSILON_PX },
    { normal: [0, 0, -1], offset: distance },
    { normal: [-1, 0, -halfWidth / distance], offset: halfWidth },
    { normal: [1, 0, -halfWidth / distance], offset: halfWidth },
    { normal: [0, -1, -halfHeight / distance], offset: halfHeight },
    { normal: [0, 1, -halfHeight / distance], offset: halfHeight },
  ];
  const rectangle: HalfSpace[] = frustum.slice(2).map(({ normal }) => ({
    normal: [normal[0], normal[1], 0],
    offset: normal[0] === 0 ? halfHeight : halfWidth,
  }));
  const found: string[] = [];
  cards.forEach((viewer, viewerIndex) => {
    const local = toLocal(viewer.pose);
    cards.forEach((other, otherIndex) => {
      if (otherIndex === viewerIndex) {
        return;
      }
      const points = (corners[otherIndex] ?? []).map(local);
      // Quick rejections: wholly behind the plane, wholly past the eye, or wholly beside.
      if (
        points.every(([, , z]) => z < -PLANE_EPSILON_PX) ||
        points.every(([, , z]) => z > distance) ||
        points.every(([x]) => x > halfWidth) ||
        points.every(([x]) => x < -halfWidth) ||
        points.every(([, y]) => y > halfHeight) ||
        points.every(([, y]) => y < -halfHeight)
      ) {
        return;
      }
      const inPlane = points.every(([, , z]) => Math.abs(z) <= PLANE_EPSILON_PX);
      const inside = (inPlane ? rectangle : frustum).reduce(clip, points);
      if (inside.length >= 3 && area(inside) > AREA_EPSILON_PX2) {
        found.push(
          inPlane
            ? `${other.name} overlaps ${viewer.name} in its plane`
            : `${other.name} in front of ${viewer.name}`,
        );
      }
    });
  });
  return found;
}

/** A card's corners seen from `camera`: screen x and y after the divide, and w. */
export function screenCorners(camera: Pose, card: Pose, stageSize: CssSize): Vec3[] {
  const projection = screenProjection(stageSize, deckPerspectivePx(stageSize));
  const matrix = cardTransform(projection, stageSize, cameraView(camera), card, stageSize);
  return [
    projectPoint(matrix, 0, 0),
    projectPoint(matrix, 1, 0),
    projectPoint(matrix, 1, 1),
    projectPoint(matrix, 0, 1),
  ];
}

/** Whether a screen corner lies inside the stage and in front of the near limit. */
export function onStage([x, y, w]: Vec3, stageSize: CssSize): boolean {
  return w >= CAMERA_NEAR_W && x >= 0 && x <= stageSize.width && y >= 0 && y <= stageSize.height;
}
