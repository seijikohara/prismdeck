import type { CssSize } from '../../../src/runtime/stage/backend.ts';
import {
  DEGREE,
  type Mat4,
  type MutableVec3,
  type Pose,
  type Vec3,
  add,
  addInto,
  angleBetween,
  cameraView,
  cardTransform,
  composePose,
  composePoseInto,
  composeRotation,
  composeRotationInto,
  copyPose,
  inversePose,
  inversePoseInto,
  lerpPose,
  lerpPoseInto,
  lerpVec3,
  lerpVec3Into,
  multiply,
  mutablePose,
  perspective,
  pointOf,
  pointOfInto,
  poseMatrix,
  projectPoint,
  rotateVector,
  rotateVectorInto,
  rotationX,
  rotationY,
  rotationZ,
  scaled,
  scaledInto,
  screenProjection,
  slerpRotation,
  slerpRotationInto,
  subtract,
  subtractInto,
  translation,
} from '../../../src/runtime/stage/space/math.ts';

const STAGE: CssSize = { width: 1920, height: 1080 };
const PERSPECTIVE_PX = 1200;
const MATRIX_TOLERANCE = 1e-4;
const CORNER_TOLERANCE = 1e-3;
/** Float64 math on vectors agrees to this. */
const VECTOR_TOLERANCE = 1e-9;
/** Angles that went through a quaternion and back agree to this, in radians. */
const ANGLE_TOLERANCE = 1e-6;
const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const UNIT_CORNERS = [
  [0, 0],
  [1, 0],
  [0, 1],
  [1, 1],
] as const;

/** The largest difference between the entries of `actual` and `expected`. */
function matrixError(actual: Mat4, expected: readonly number[]): number {
  if (actual.length !== expected.length) {
    return Number.POSITIVE_INFINITY;
  }
  return Math.max(...expected.map((value, index) => Math.abs((actual[index] ?? 0) - value)));
}

/** The largest difference between the components of two vectors. */
function vectorError(actual: Vec3, expected: Vec3): number {
  return Math.max(...actual.map((value, axis) => Math.abs(value - (expected[axis] ?? 0))));
}

/** Where the column-major `matrix` puts the point (x, y, z), after the perspective divide. */
function transform(matrix: Mat4, [x, y, z]: Vec3): Vec3 {
  const entry = (index: number): number => matrix[index] ?? Number.NaN;
  const w = entry(3) * x + entry(7) * y + entry(11) * z + entry(15);
  return [
    (entry(0) * x + entry(4) * y + entry(8) * z + entry(12)) / w,
    (entry(1) * x + entry(5) * y + entry(9) * z + entry(13)) / w,
    (entry(2) * x + entry(6) * y + entry(10) * z + entry(14)) / w,
  ];
}

/**
 * By hand, the CSS way: where `perspective(d)` with `perspective-origin: 50% 50%` puts the
 * stage point (x, y, z) on screen.
 */
function cssPerspective([x, y, z]: Vec3, stage: CssSize, distance: number): [number, number] {
  const cx = stage.width / 2;
  const cy = stage.height / 2;
  const w = 1 - z / distance;
  return [cx + (x - cx) / w, cy + (y - cy) / w];
}

/** A 3×3 matrix as its three rows. */
type Rows = readonly [Vec3, Vec3, Vec3];

function rowsTimes(a: Rows, b: Rows): Rows {
  const row = (r: Vec3): Vec3 => [
    r[0] * b[0][0] + r[1] * b[1][0] + r[2] * b[2][0],
    r[0] * b[0][1] + r[1] * b[1][1] + r[2] * b[2][1],
    r[0] * b[0][2] + r[1] * b[1][2] + r[2] * b[2][2],
  ];
  return [row(a[0]), row(a[1]), row(a[2])];
}

/**
 * By hand, the rotation of CSS `rotateX(x) rotateY(y) rotateZ(z)`: rotateX maps (x, y, z)
 * to (x, y cos − z sin, y sin + z cos), rotateY to (x cos + z sin, y, −x sin + z cos) and
 * rotateZ to (x cos − y sin, x sin + y cos, z); rotateZ applies first.
 */
function cssRotation([x, y, z]: Vec3): Rows {
  const aboutX: Rows = [
    [1, 0, 0],
    [0, Math.cos(x), -Math.sin(x)],
    [0, Math.sin(x), Math.cos(x)],
  ];
  const aboutY: Rows = [
    [Math.cos(y), 0, Math.sin(y)],
    [0, 1, 0],
    [-Math.sin(y), 0, Math.cos(y)],
  ];
  const aboutZ: Rows = [
    [Math.cos(z), -Math.sin(z), 0],
    [Math.sin(z), Math.cos(z), 0],
    [0, 0, 1],
  ];
  return rowsTimes(rowsTimes(aboutX, aboutY), aboutZ);
}

/** m · p. */
function applyRows(m: Rows, p: Vec3): Vec3 {
  const row = (r: Vec3): number => r[0] * p[0] + r[1] * p[1] + r[2] * p[2];
  return [row(m[0]), row(m[1]), row(m[2])];
}

/** mᵀ · p. */
function applyColumns(m: Rows, p: Vec3): Vec3 {
  const column = (c: 0 | 1 | 2): number => m[0][c] * p[0] + m[1][c] * p[1] + m[2][c] * p[2];
  return [column(0), column(1), column(2)];
}

test('multiply applies its second matrix first, as CSS transform lists compose', () => {
  // translate(10px, 0) rotate(90deg) turns (1, 0) to (0, 1), then moves it to (10, 1).
  const matrix = multiply(translation(10, 0), rotationZ(90 * DEGREE));
  expect(vectorError(transform(matrix, [1, 0, 0]), [10, 1, 0])).toBeLessThan(MATRIX_TOLERANCE);
});

test('multiply writes into a matrix it also reads', () => {
  const a = translation(5, -3, 2);
  const b = rotationY(0.7);
  const expected = multiply(a, b);
  expect(multiply(a, b, a)).toBe(a);
  expect(matrixError(a, [...expected])).toBe(0);
});

test('perspective gives a point at depth z the w of CSS perspective()', () => {
  const [x, y] = transform(perspective(PERSPECTIVE_PX), [300, 200, PERSPECTIVE_PX / 2]);
  expect(x).toBeCloseTo(600, 3);
  expect(y).toBeCloseTo(400, 3);
});

test('the axis rotations turn the way CSS rotateX(), rotateY() and rotateZ() do', () => {
  const angle = 30 * DEGREE;
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  // rotateX: the bottom edge (+y) comes toward the viewer (+z).
  expect(vectorError(transform(rotationX(angle), [0, 1, 0]), [0, c, s])).toBeLessThan(
    MATRIX_TOLERANCE,
  );
  // rotateY: the right edge (+x) moves away from the viewer (−z).
  expect(vectorError(transform(rotationY(angle), [1, 0, 0]), [c, 0, -s])).toBeLessThan(
    MATRIX_TOLERANCE,
  );
  // rotateZ: clockwise on screen, so +x turns toward +y (down).
  expect(vectorError(transform(rotationZ(angle), [1, 0, 0]), [c, s, 0])).toBeLessThan(
    MATRIX_TOLERANCE,
  );
});

test('a pose rotation turns like CSS rotateX(x) rotateY(y) rotateZ(z)', () => {
  const turn: Vec3 = [0.4, -0.9, 1.3];
  const expected = multiply(multiply(rotationX(turn[0]), rotationY(turn[1])), rotationZ(turn[2]));
  const pose: Pose = { position: [0, 0, 0], rotation: turn, scale: 1 };
  expect(matrixError(poseMatrix(pose), [...expected])).toBeLessThan(MATRIX_TOLERANCE);
  const point: Vec3 = [3, -4, 5];
  expect(vectorError(rotateVector(turn, point), applyRows(cssRotation(turn), point))).toBeLessThan(
    VECTOR_TOLERANCE,
  );
});

test.each<Vec3>([
  [0.4, -0.9, 1.3],
  [-2.5, 1.2, -0.3],
  [0.3, Math.PI / 2, 0],
  [0.3, -Math.PI / 2, 0],
])('composing %o with no turn gives back the same rotation, in gimbal lock too', (...turn) => {
  const angles = composeRotation(turn, [0, 0, 0]);
  expect(angleBetween(angles, turn)).toBeLessThan(ANGLE_TOLERANCE);
  expect(vectorError(rotateVector(angles, [1, 2, 3]), rotateVector(turn, [1, 2, 3]))).toBeLessThan(
    ANGLE_TOLERANCE,
  );
});

test('projectPoint divides by w and returns w', () => {
  expect(projectPoint(perspective(PERSPECTIVE_PX), 300, 200)).toEqual([300, 200, 1]);
  const matrix = multiply(perspective(PERSPECTIVE_PX), translation(0, 0, PERSPECTIVE_PX / 2));
  expect(projectPoint(matrix, 300, 200)).toEqual([600, 400, 0.5]);
});

describe('cardTransform', () => {
  const projection = screenProjection(STAGE, PERSPECTIVE_PX);
  const pose: Pose = { position: [1200, -340, -800], rotation: [0.3, -0.5, 0.2], scale: 1 };

  test('is the translation and scale of the card at rest when the camera has the card pose', () => {
    expect(
      matrixError(
        cardTransform(projection, STAGE, cameraView(pose), pose, STAGE),
        [1920, 0, 0, 0, 0, 1080, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
      ),
    ).toBeLessThan(MATRIX_TOLERANCE);
    expect(
      matrixError(
        cardTransform(projection, STAGE, cameraView(pose), pose, { width: 960, height: 540 }),
        [960, 0, 0, 0, 0, 540, 0, 0, 0, 0, 1, 0, 480, 270, 0, 1],
      ),
    ).toBeLessThan(MATRIX_TOLERANCE);
  });

  test('shows a card of the camera pose at rest whatever the scale of both', () => {
    const large: Pose = { position: pose.position, rotation: pose.rotation, scale: 2.5 };
    expect(
      matrixError(
        cardTransform(projection, STAGE, cameraView(large), large, STAGE),
        [1920, 0, 0, 0, 0, 1080, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
      ),
    ).toBeLessThan(MATRIX_TOLERANCE);
  });

  test('draws a card of scale 2 twice as large around its center', () => {
    const camera: Pose = { position: [0, 0, 0], rotation: [0, 0, 0], scale: 1 };
    const card: Pose = { position: [0, 0, 0], rotation: [0, 0, 0], scale: 2 };
    expect(
      matrixError(
        cardTransform(projection, STAGE, cameraView(camera), card, STAGE),
        [3840, 0, 0, 0, 0, 2160, 0, 0, 0, 0, 1, 0, -960, -540, 0, 1],
      ),
    ).toBeLessThan(MATRIX_TOLERANCE);
  });

  test('maps the corners of a turned card seen from a turned camera like CSS perspective()', () => {
    const cameraTurn: Vec3 = [12 * DEGREE, -25 * DEGREE, 8 * DEGREE];
    const cardTurn: Vec3 = [-18 * DEGREE, 33 * DEGREE, -11 * DEGREE];
    const camera: Pose = { position: [-240, 130, 900], rotation: cameraTurn, scale: 1 };
    const card: Pose = { position: [310, -90, -650], rotation: cardTurn, scale: 1 };
    const size: CssSize = { width: 960, height: 540 };
    const matrix = cardTransform(projection, STAGE, cameraView(camera), card, size);
    const cameraMatrix = cssRotation(cameraTurn);
    const cardMatrix = cssRotation(cardTurn);
    const errors = UNIT_CORNERS.map(([u, v]) => {
      const local: Vec3 = [(u - 0.5) * size.width, (v - 0.5) * size.height, 0];
      const turned = applyRows(cardMatrix, local);
      // Into the camera's frame: the transpose of its rotation undoes it.
      const view = applyColumns(cameraMatrix, [
        card.position[0] + turned[0] - camera.position[0],
        card.position[1] + turned[1] - camera.position[1],
        card.position[2] + turned[2] - camera.position[2],
      ]);
      const point: Vec3 = [STAGE.width / 2 + view[0], STAGE.height / 2 + view[1], view[2]];
      const [expectedX, expectedY] = cssPerspective(point, STAGE, PERSPECTIVE_PX);
      const [x, y, w] = projectPoint(matrix, u, v);
      // w agrees to CORNER_TOLERANCE of a stage width.
      return Math.max(
        Math.abs(x - expectedX),
        Math.abs(y - expectedY),
        Math.abs(w - (1 - view[2] / PERSPECTIVE_PX)) * STAGE.width,
      );
    });
    expect(Math.max(...errors)).toBeLessThan(CORNER_TOLERANCE);
  });

  test('writes into the matrix it is given', () => {
    const out = new Float32Array(16);
    expect(cardTransform(projection, STAGE, cameraView(pose), pose, STAGE, out)).toBe(out);
  });

  test('gives the same matrix from one view reused for every card of a frame', () => {
    const camera: Pose = { position: [-240, 130, 900], rotation: [0.2, -0.4, 0.1], scale: 1.3 };
    const cards: Pose[] = [
      pose,
      { position: [310, -90, -650], rotation: [-0.3, 0.6, -0.2], scale: 1 },
      { position: [0, 2000, -3000], rotation: [1.1, -2.4, 0.7], scale: 0.8 },
    ];
    const view = cameraView(camera);
    const out = new Float32Array(16);
    for (const card of cards) {
      const fresh = cardTransform(projection, STAGE, cameraView(camera), card, STAGE);
      expect(cardTransform(projection, STAGE, view, card, STAGE, out)).toEqual(fresh);
    }
  });

  test('cameraView writes into the view it is given and replaces what it held', () => {
    const view = cameraView(pose);
    const camera: Pose = { position: [0, 0, 0], rotation: [0, 0, 0], scale: 1 };
    expect(cameraView(camera, view)).toBe(view);
    expect(cardTransform(projection, STAGE, view, camera, STAGE)).toEqual(
      cardTransform(projection, STAGE, cameraView(camera), camera, STAGE),
    );
  });
});

test('inversePose undoes a pose, scale included', () => {
  const pose: Pose = { position: [120, -45, 330], rotation: [0.7, -1.1, 2.3], scale: 1.7 };
  const product = multiply(poseMatrix(inversePose(pose)), poseMatrix(pose));
  expect(matrixError(product, IDENTITY)).toBeLessThan(MATRIX_TOLERANCE);
  const identity = composePose(inversePose(pose), pose);
  expect(vectorError(identity.position, [0, 0, 0])).toBeLessThan(VECTOR_TOLERANCE);
  expect(angleBetween(identity.rotation, [0, 0, 0])).toBeLessThan(ANGLE_TOLERANCE);
  expect(identity.scale).toBeCloseTo(1, 12);
});

test('composePose applies its second pose first', () => {
  const a: Pose = { position: [10, 20, 30], rotation: [0.2, -0.4, 0.9], scale: 2 };
  const b: Pose = { position: [-5, 7, 1], rotation: [-0.6, 0.3, 0.1], scale: 0.5 };
  const expected = multiply(poseMatrix(a), poseMatrix(b));
  expect(matrixError(poseMatrix(composePose(a, b)), [...expected])).toBeLessThan(MATRIX_TOLERANCE);
});

describe('lerpPose', () => {
  const from: Pose = { position: [0, 100, -200], rotation: [0.2, 0.4, -0.3], scale: 1 };
  const to: Pose = { position: [600, -300, 400], rotation: [-1.2, 0.8, 2.1], scale: 3 };

  test('returns the end poses themselves at 0 and 1', () => {
    expect(lerpPose(from, to, 0)).toBe(from);
    expect(lerpPose(from, to, 1)).toBe(to);
  });

  test('moves the position and the scale linearly', () => {
    const middle = lerpPose(from, to, 0.5);
    expect(middle.position).toEqual([300, -100, 100]);
    expect(middle.scale).toBe(2);
  });

  test('turns at a constant rate', () => {
    const total = angleBetween(from.rotation, to.rotation);
    const errors = [0.25, 0.5, 0.75].map((t) =>
      Math.abs(angleBetween(from.rotation, lerpPose(from, to, t).rotation) - total * t),
    );
    expect(Math.max(...errors)).toBeLessThan(ANGLE_TOLERANCE);
  });

  test('turns along the shorter arc', () => {
    // A turn of 350° about z is −10°: halfway is −5°, not 175°.
    const start: Pose = { position: [0, 0, 0], rotation: [0, 0, 0], scale: 1 };
    const end: Pose = { position: [0, 0, 0], rotation: [0, 0, 350 * DEGREE], scale: 1 };
    const half = lerpPose(start, end, 0.5).rotation;
    expect(angleBetween(half, [0, 0, -5 * DEGREE])).toBeLessThan(ANGLE_TOLERANCE);
  });
});

describe('the output-argument forms', () => {
  /** Poses of every kind: turned on every axis, in gimbal lock, unturned, scaled. */
  const POSES: readonly Pose[] = [
    { position: [120, -340, 560], rotation: [0.4, -1.1, 2.3], scale: 1 },
    { position: [-2000, 75.5, -12], rotation: [0, 90 * DEGREE, 0], scale: 0.5 },
    { position: [0, 0, 0], rotation: [0, 0, 0], scale: 2.5 },
    { position: [3.25, 1e4, -7e3], rotation: [-2.9, 0.2, -0.7], scale: 1.75 },
  ];
  /** Progress values: the ends, between them, and beyond them. */
  const SHARES = [0, 0.25, 0.5, 0.9, 1, -0.2, 1.3];
  const pairs = POSES.flatMap((a) => POSES.map((b) => [a, b] as const));

  test('the vector forms give the numbers of the allocating forms, written into the vector they are given', () => {
    for (const [a, b] of pairs) {
      const out: MutableVec3 = [0, 0, 0];
      expect(addInto(a.position, b.position, out)).toBe(out);
      expect(out).toEqual(add(a.position, b.position));
      expect(subtractInto(a.position, b.position, out)).toBe(out);
      expect(out).toEqual(subtract(a.position, b.position));
      expect(scaledInto(a.position, b.scale, out)).toBe(out);
      expect(out).toEqual(scaled(a.position, b.scale));
      for (const t of SHARES) {
        expect(lerpVec3Into(a.position, b.position, t, out)).toBe(out);
        expect(out).toEqual(lerpVec3(a.position, b.position, t));
      }
    }
  });

  test('the rotation forms give the numbers of the allocating forms, written into the vector they are given', () => {
    for (const [a, b] of pairs) {
      const out: MutableVec3 = [0, 0, 0];
      expect(rotateVectorInto(a.rotation, b.position, out)).toBe(out);
      expect(out).toEqual(rotateVector(a.rotation, b.position));
      expect(composeRotationInto(a.rotation, b.rotation, out)).toBe(out);
      expect(out).toEqual(composeRotation(a.rotation, b.rotation));
      for (const t of SHARES) {
        expect(slerpRotationInto(a.rotation, b.rotation, t, out)).toBe(out);
        expect(out).toEqual(slerpRotation(a.rotation, b.rotation, t));
      }
    }
  });

  test('the pose forms give the numbers of the allocating forms, written into the pose they are given', () => {
    for (const [a, b] of pairs) {
      const out = mutablePose();
      const point: MutableVec3 = [0, 0, 0];
      expect(pointOfInto(a, b.position, point)).toBe(point);
      expect(point).toEqual(pointOf(a, b.position));
      expect(composePoseInto(a, b, out)).toBe(out);
      expect(out).toEqual(composePose(a, b));
      expect(inversePoseInto(a, out)).toBe(out);
      expect(out).toEqual(inversePose(a));
      for (const t of SHARES) {
        expect(lerpPoseInto(a, b, t, out)).toBe(out);
        expect(out).toEqual(lerpPose(a, b, t));
      }
      expect(copyPose(a, out)).toBe(out);
      expect(out).toEqual(a);
    }
  });

  test('read every input before they write, so the output may be an input where they say so', () => {
    for (const [a, b] of pairs) {
      const position: MutableVec3 = [...b.position];
      expect(rotateVectorInto(a.rotation, position, position)).toEqual(
        rotateVector(a.rotation, b.position),
      );
      const rotation: MutableVec3 = [...a.rotation];
      expect(composeRotationInto(rotation, b.rotation, rotation)).toEqual(
        composeRotation(a.rotation, b.rotation),
      );
      const second = copyPose(b, mutablePose());
      expect(composePoseInto(a, second, second)).toEqual(composePose(a, b));
      const first = copyPose(a, mutablePose());
      expect(lerpPoseInto(first, b, 0.5, first)).toEqual(lerpPose(a, b, 0.5));
    }
  });
});

describe('the rotation math, against the numbers it gave before the output-argument forms', () => {
  /**
   * The angles below were computed once by the rotation math before the output-argument
   * forms, which took its quaternion norms with Math.hypot; the square roots of sums of
   * squares taken now round differently, by a few units in the last place, within this. The
   * largest difference measured is 4e-17 rad.
   */
  const GOLDEN_TOLERANCE = 1e-12;
  const TURNED: Vec3 = [0.4, -1.1, 2.3];
  /** Turned a quarter about y, in gimbal lock: x and z turn about the same axis. */
  const LOCKED: Vec3 = [0, 90 * DEGREE, 0];
  const LOCKED_DOWN: Vec3 = [0.3, -90 * DEGREE, -0.8];
  const FAR: Vec3 = [-2.9, 0.2, -0.7];
  const SLERPS: readonly (readonly [Vec3, Vec3, number, Vec3])[] = [
    [TURNED, LOCKED, 0.5, [-0.7367818833535755, 0.10051872760524022, 1.1632181166464244]],
    [LOCKED, LOCKED_DOWN, 0.25, [0.5499999999999999, 0.7853981633974481, -0.5499999999999999]],
    [FAR, TURNED, 0.9, [0.39472491236820045, -1.32446704859236, 2.318477289899916]],
    [TURNED, FAR, -0.2, [0.42250681021724373, -0.6512940283818548, 2.27022917693352]],
    [LOCKED, TURNED, 1.3, [1.702821726785715, -0.6460530848529373, -2.6803635803938715]],
  ];
  const COMPOSITIONS: readonly (readonly [Vec3, Vec3, Vec3])[] = [
    [TURNED, FAR, [-2.753045718732623, 0.7876844340402287, -2.96625330996734]],
    [LOCKED, TURNED, [0.19566565156303004, 0.4310111550576816, 1.857037250276155]],
    [TURNED, LOCKED, [-1.8432648136770104, -0.30702093047691204, 0.36274513884512755]],
    [LOCKED_DOWN, FAR, [0.23211375190785613, 1.2584124622577477, -2.94934889595518]],
  ];

  test('slerpRotation and slerpRotationInto give the same angles, in gimbal lock and beyond the ends too', () => {
    const out: MutableVec3 = [0, 0, 0];
    for (const [a, b, t, expected] of SLERPS) {
      expect(vectorError(slerpRotation(a, b, t), expected), `${t}`).toBeLessThanOrEqual(
        GOLDEN_TOLERANCE,
      );
      expect(vectorError(slerpRotationInto(a, b, t, out), expected), `${t}`).toBeLessThanOrEqual(
        GOLDEN_TOLERANCE,
      );
    }
  });

  test('composeRotation and composeRotationInto give the same angles, in gimbal lock too', () => {
    const out: MutableVec3 = [0, 0, 0];
    for (const [a, b, expected] of COMPOSITIONS) {
      expect(vectorError(composeRotation(a, b), expected)).toBeLessThanOrEqual(GOLDEN_TOLERANCE);
      expect(vectorError(composeRotationInto(a, b, out), expected)).toBeLessThanOrEqual(
        GOLDEN_TOLERANCE,
      );
    }
  });
});
