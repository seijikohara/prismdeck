/**
 * The math of the spatial deck: vectors, poses, 4×4 matrices, the CSS-compatible
 * perspective projection, and pose interpolation. Pure functions with no DOM and no GPU.
 *
 * Conventions:
 *
 * - World units are CSS px of the stage. x grows rightward, y downward (as in CSS), and z
 *   toward the viewer (the positive direction of CSS `translateZ()`).
 * - A pose maps its local frame to the world as T(position) · R(rotation) · S(scale). For a
 *   card, the local origin is the card's center and a scale of 1 is the size of the stage.
 * - A pose's rotation holds three angles in radians, composed like the CSS transform list
 *   `rotateX(x) rotateY(y) rotateZ(z)`: rotateZ applies first, rotateX last. Interpolation
 *   and composition run on quaternions and convert back to these angles.
 * - A camera is a pose too. A camera at pose C looks along its −z and shows a card at pose C
 *   face-on at the stage center at its own size, as CSS `perspective()` shows the z = 0
 *   plane at its own size.
 * - The projection is CSS `perspective(d)` around the stage center, as with
 *   `perspective-origin: 50% 50%`.
 * - Matrices are column-major, as WGSL and `GPUQueue.writeBuffer` take them. `multiply(a, b)`
 *   applies b first, then a, the way CSS transform lists compose.
 * - Matrix functions take an optional `out` matrix, so per-frame code reuses its matrices
 *   instead of allocating new ones.
 */
import type { CssSize } from '../backend.ts';
import type { Vec3 } from '../color.ts';

export type { Vec3 };

/** Column-major 4×4 matrix. */
export type Mat4 = Float32Array;

/** Where a card or a camera stands in the space, and how it turns and scales. */
export interface Pose {
  readonly position: Vec3;
  /** Radians, composed like CSS `rotateX(x) rotateY(y) rotateZ(z)`. */
  readonly rotation: Vec3;
  /** Uniform scale of the pose's frame; 1 for a card the size of the stage. */
  readonly scale: number;
}

/** A quaternion as x, y, z, w. */
type Quat = readonly [number, number, number, number];

/** One degree in radians. */
export const DEGREE: number = Math.PI / 180;

/** The rotation of no turn. */
export const NO_TURN: Vec3 = [0, 0, 0];

// ---------- Vectors ----------

export function add(a: Vec3, b: Vec3): Vec3 {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}

export function subtract(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

export function scaled(v: Vec3, factor: number): Vec3 {
  return [v[0] * factor, v[1] * factor, v[2] * factor];
}

export function dot(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

export function length(v: Vec3): number {
  return Math.hypot(v[0], v[1], v[2]);
}

/** The point a share `t` of the way from `a` to `b`. */
export function lerpPoint(a: Vec3, b: Vec3, t: number): Vec3 {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

// ---------- Matrices ----------

const MATRIX_SIZE = 16;
const MATRIX_DIMENSION = 4;
/** Entries of the 4×4 identity matrix that hold 1, column-major. */
const DIAGONAL = [0, 5, 10, 15] as const;
/** Entry of the perspective matrix that turns depth into w. */
const PERSPECTIVE_ENTRY = 11;
/** Entries of the translation column. */
const TRANSLATION_X = 12;
const TRANSLATION_Y = 13;
const TRANSLATION_Z = 14;

/** Double-precision scratch space; the matrix functions write `out` from it last. */
const scratch = new Float64Array(MATRIX_SIZE);

function newMatrix(): Mat4 {
  return new Float32Array(MATRIX_SIZE);
}

/** Writes the identity into `out`. */
function identity(out: Mat4): Mat4 {
  out.fill(0);
  for (const entry of DIAGONAL) {
    out[entry] = 1;
  }
  return out;
}

/**
 * a × b: applies b first, then a (CSS transform lists compose the same way). `out` may be
 * `a` or `b`.
 */
export function multiply(a: Mat4, b: Mat4, out: Mat4 = newMatrix()): Mat4 {
  for (let column = 0; column < MATRIX_DIMENSION; column += 1) {
    for (let row = 0; row < MATRIX_DIMENSION; row += 1) {
      let sum = 0;
      for (let k = 0; k < MATRIX_DIMENSION; k += 1) {
        sum += (a[k * MATRIX_DIMENSION + row] ?? 0) * (b[column * MATRIX_DIMENSION + k] ?? 0);
      }
      scratch[column * MATRIX_DIMENSION + row] = sum;
    }
  }
  out.set(scratch);
  return out;
}

/** CSS `translate3d(x, y, z)`. */
export function translation(x: number, y: number, z = 0, out: Mat4 = newMatrix()): Mat4 {
  identity(out);
  out[TRANSLATION_X] = x;
  out[TRANSLATION_Y] = y;
  out[TRANSLATION_Z] = z;
  return out;
}

/** CSS `perspective(distance)`: a point at depth z gets w = 1 − z / distance. */
export function perspective(distance: number, out: Mat4 = newMatrix()): Mat4 {
  identity(out);
  out[PERSPECTIVE_ENTRY] = -1 / distance;
  return out;
}

/** Writes a rotation about one axis: `a` and `b` are the two axes the rotation turns. */
function axisRotation(radians: number, a: number, b: number, out: Mat4): Mat4 {
  const c = Math.cos(radians);
  const s = Math.sin(radians);
  identity(out);
  out[a * MATRIX_DIMENSION + a] = c;
  out[a * MATRIX_DIMENSION + b] = s;
  out[b * MATRIX_DIMENSION + a] = -s;
  out[b * MATRIX_DIMENSION + b] = c;
  return out;
}

/** CSS `rotateX()`; positive brings the bottom edge toward the viewer. */
export function rotationX(radians: number, out: Mat4 = newMatrix()): Mat4 {
  return axisRotation(radians, 1, 2, out);
}

/** CSS `rotateY()`; positive moves the right edge away from the viewer. */
export function rotationY(radians: number, out: Mat4 = newMatrix()): Mat4 {
  return axisRotation(radians, 2, 0, out);
}

/** CSS `rotateZ()`; positive turns clockwise on screen. */
export function rotationZ(radians: number, out: Mat4 = newMatrix()): Mat4 {
  return axisRotation(radians, 0, 1, out);
}

/**
 * Where `matrix` puts the local point (x, y, 0): the screen position after the perspective
 * divide, and the perspective w before it. A w below `CAMERA_NEAR_W` is too close to the
 * eye to draw.
 */
export function projectPoint(matrix: Mat4, x: number, y: number): Vec3 {
  const px = (matrix[0] ?? 0) * x + (matrix[4] ?? 0) * y + (matrix[TRANSLATION_X] ?? 0);
  const py = (matrix[1] ?? 0) * x + (matrix[5] ?? 0) * y + (matrix[TRANSLATION_Y] ?? 0);
  const pw = (matrix[3] ?? 0) * x + (matrix[7] ?? 0) * y + (matrix[15] ?? 0);
  return [px / pw, py / pw, pw];
}

// ---------- Rotations ----------

/** Above this dot product of two quaternions, slerp falls back to a normalized lerp. */
const SLERP_LINEAR_DOT = 0.9995;
/** The quaternion of a rotation by θ uses the sine and cosine of θ/2. */
const HALF = 0.5;
/** Above this |sin(y)|, the angles of a rotation are in gimbal lock and z is set to 0. */
const GIMBAL_LOCK_SINE = 1 - 1e-12;

/** a ⊗ b (Hamilton product): rotates by b first, then by a. */
function quatMultiply(a: Quat, b: Quat): Quat {
  const [ax, ay, az, aw] = a;
  const [bx, by, bz, bw] = b;
  return [
    aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw,
    aw * bw - ax * bx - ay * by - az * bz,
  ];
}

function quatNormalize([x, y, z, w]: Quat): Quat {
  const norm = Math.hypot(x, y, z, w);
  return [x / norm, y / norm, z / norm, w / norm];
}

/** The quaternion of CSS `rotateX(x) rotateY(y) rotateZ(z)`. */
function quatOf([x, y, z]: Vec3): Quat {
  const sx = Math.sin(x * HALF);
  const cx = Math.cos(x * HALF);
  const sy = Math.sin(y * HALF);
  const cy = Math.cos(y * HALF);
  const sz = Math.sin(z * HALF);
  const cz = Math.cos(z * HALF);
  return quatMultiply(quatMultiply([sx, 0, 0, cx], [0, sy, 0, cy]), [0, 0, sz, cz]);
}

/**
 * The 3×3 rotation matrix of a quaternion as 9 column-major entries. A quaternion that is
 * not of unit length still counts as the rotation it points to.
 */
function quatMatrix([x, y, z, w]: Quat): readonly number[] {
  const s = 2 / (x * x + y * y + z * z + w * w);
  return [
    1 - s * (y * y + z * z),
    s * (x * y + z * w),
    s * (x * z - y * w),
    s * (x * y - z * w),
    1 - s * (x * x + z * z),
    s * (y * z + x * w),
    s * (x * z + y * w),
    s * (y * z - x * w),
    1 - s * (x * x + y * y),
  ];
}

/**
 * The angles of a quaternion, composed like CSS `rotateX(x) rotateY(y) rotateZ(z)`. For the
 * matrix R = Rx · Ry · Rz: R₀₂ = sin y, R₁₂ = −sin x cos y, R₂₂ = cos x cos y,
 * R₀₁ = −cos y sin z, R₀₀ = cos y cos z. In gimbal lock (cos y = 0) only x ± z is defined;
 * z is then 0.
 */
function anglesOf(q: Quat): Vec3 {
  // Column-major: R₁₀ and R₂₀ (entries 1 and 2) are not needed.
  const [m00 = 0, , , m01 = 0, m11 = 0, m21 = 0, m02 = 0, m12 = 0, m22 = 0] = quatMatrix(q);
  const sineY = Math.min(Math.max(m02, -1), 1);
  const y = Math.asin(sineY);
  if (Math.abs(sineY) > GIMBAL_LOCK_SINE) {
    return [Math.atan2(m21, m11), y, 0];
  }
  return [Math.atan2(-m12, m22), y, Math.atan2(-m01, m00)];
}

/** `v` turned by `rotation`. */
export function rotateVector(rotation: Vec3, [x, y, z]: Vec3): Vec3 {
  const [m0 = 0, m1 = 0, m2 = 0, m3 = 0, m4 = 0, m5 = 0, m6 = 0, m7 = 0, m8 = 0] = quatMatrix(
    quatOf(rotation),
  );
  return [m0 * x + m3 * y + m6 * z, m1 * x + m4 * y + m7 * z, m2 * x + m5 * y + m8 * z];
}

/** The rotation `a` applied after `b`, as one set of angles. */
export function composeRotation(a: Vec3, b: Vec3): Vec3 {
  return anglesOf(quatMultiply(quatOf(a), quatOf(b)));
}

/** The rotation that undoes `rotation`. */
function inverseRotation(rotation: Vec3): Vec3 {
  const [x, y, z, w] = quatOf(rotation);
  return anglesOf([-x, -y, -z, w]);
}

function slerp(a: Quat, b: Quat, t: number): Quat {
  const qa = quatNormalize(a);
  let qb = quatNormalize(b);
  let cosine = qa[0] * qb[0] + qa[1] * qb[1] + qa[2] * qb[2] + qa[3] * qb[3];
  // q and −q are the same rotation; a negative dot product flips b to take the shorter arc.
  if (cosine < 0) {
    qb = [-qb[0], -qb[1], -qb[2], -qb[3]];
    cosine = -cosine;
  }
  let weightA = 1 - t;
  let weightB = t;
  if (cosine <= SLERP_LINEAR_DOT) {
    const angle = Math.acos(cosine);
    const sine = Math.sin(angle);
    weightA = Math.sin((1 - t) * angle) / sine;
    weightB = Math.sin(t * angle) / sine;
  }
  return quatNormalize([
    weightA * qa[0] + weightB * qb[0],
    weightA * qa[1] + weightB * qb[1],
    weightA * qa[2] + weightB * qb[2],
    weightA * qa[3] + weightB * qb[3],
  ]);
}

/**
 * The rotation a share `t` of the way from `a` to `b`, along the shorter arc. t = 0 and
 * t = 1 return the end rotations themselves.
 */
export function slerpRotation(a: Vec3, b: Vec3, t: number): Vec3 {
  if (t === 0) {
    return a;
  }
  if (t === 1) {
    return b;
  }
  return anglesOf(slerp(quatOf(a), quatOf(b), t));
}

/** The angle between two rotations, in radians (0..π). */
export function angleBetween(a: Vec3, b: Vec3): number {
  const qa = quatOf(a);
  const qb = quatOf(b);
  const cosine = Math.abs(qa[0] * qb[0] + qa[1] * qb[1] + qa[2] * qb[2] + qa[3] * qb[3]);
  return 2 * Math.acos(Math.min(1, cosine));
}

// ---------- Poses ----------

/** The world point of the pose-local point `local`. */
export function pointOf(pose: Pose, local: Vec3): Vec3 {
  return add(pose.position, scaled(rotateVector(pose.rotation, local), pose.scale));
}

/** The composition a∘b: applies b first, then a. */
export function composePose(a: Pose, b: Pose): Pose {
  return {
    position: pointOf(a, b.position),
    rotation: composeRotation(a.rotation, b.rotation),
    scale: a.scale * b.scale,
  };
}

/** The pose that undoes `pose`: composePose(inversePose(p), p) is the identity. */
export function inversePose(pose: Pose): Pose {
  const rotation = inverseRotation(pose.rotation);
  const scale = 1 / pose.scale;
  return {
    position: scaled(rotateVector(rotation, pose.position), -scale),
    rotation,
    scale,
  };
}

/** T(position) · R(rotation) · S(scale) of `pose`. */
export function poseMatrix(pose: Pose, out: Mat4 = newMatrix()): Mat4 {
  const [m0 = 0, m1 = 0, m2 = 0, m3 = 0, m4 = 0, m5 = 0, m6 = 0, m7 = 0, m8 = 0] = quatMatrix(
    quatOf(pose.rotation),
  );
  const s = pose.scale;
  const [x, y, z] = pose.position;
  out.set([
    m0 * s,
    m1 * s,
    m2 * s,
    0,
    m3 * s,
    m4 * s,
    m5 * s,
    0,
    m6 * s,
    m7 * s,
    m8 * s,
    0,
    x,
    y,
    z,
    1,
  ]);
  return out;
}

/**
 * The pose a share `t` of the way from `a` to `b`: the position and the scale move
 * linearly, the rotation by slerp along the shorter arc. t = 0 and t = 1 return the end
 * poses themselves; t outside 0..1 extrapolates the position and the scale.
 */
export function lerpPose(a: Pose, b: Pose, t: number): Pose {
  if (t === 0) {
    return a;
  }
  if (t === 1) {
    return b;
  }
  return {
    position: lerpPoint(a.position, b.position, t),
    rotation: slerpRotation(a.rotation, b.rotation, t),
    scale: a.scale + (b.scale - a.scale) * t,
  };
}

// ---------- Projection ----------

/**
 * Maps stage CSS px to canvas CSS px (homogeneous): T(c) · perspective(d) · T(−c), where c
 * is the stage center and d is `perspectivePx`.
 */
export function screenProjection(
  stage: CssSize,
  perspectivePx: number,
  out: Mat4 = newMatrix(),
): Mat4 {
  const centerX = stage.width / 2;
  const centerY = stage.height / 2;
  // T(c) · P · T(−c) written out: P puts −1/d at [11], so x and y gain −c·(−1/d)·z per unit z.
  perspective(perspectivePx, out);
  const inverse = 1 / perspectivePx;
  out[8] = -centerX * inverse;
  out[9] = -centerY * inverse;
  return out;
}

/**
 * Maps the unit quad (0..1) of a card of `cardSize` CSS px to canvas CSS px (homogeneous):
 * the transform the card's face is drawn through. `projection` is the screenProjection of
 * `stage`.
 *
 * The card's pose as seen from the camera is placed at the stage center and projected. When
 * the camera has the card's pose, the result is the translation that puts the card's
 * top-left half its size before the stage center, times the scale by its size: a card the
 * size of the stage covers the stage.
 *
 * The unit quad lies in the z = 0 plane, so the z column does not affect where its points
 * go; it is set to (0, 0, 1, 0) so that the result at rest equals the translation and scale
 * exactly. The result is valid only for z = 0 points.
 */
export function cardTransform(
  projection: Mat4,
  stage: CssSize,
  camera: Pose,
  card: Pose,
  cardSize: CssSize,
  out: Mat4 = newMatrix(),
): Mat4 {
  // Composing poses rather than multiplying matrices makes the relative pose exactly the
  // identity when the camera has the card's pose.
  const relative = composePose(inversePose(camera), card);
  const [r0 = 0, r1 = 0, r2 = 0, r3 = 0, r4 = 0, r5 = 0] = quatMatrix(quatOf(relative.rotation));
  const s = relative.scale;
  const width = cardSize.width * s;
  const height = cardSize.height * s;
  const [offsetX, offsetY, offsetZ] = rotateVector(relative.rotation, [-width / 2, -height / 2, 0]);
  const [x, y, z] = relative.position;
  // T(c) · T(relative.position) · R(relative.rotation) · S(s) · T(−size/2) · S(size).
  const local = [
    r0 * width,
    r1 * width,
    r2 * width,
    0,
    r3 * height,
    r4 * height,
    r5 * height,
    0,
    0,
    0,
    1,
    0,
    stage.width / 2 + x + offsetX,
    stage.height / 2 + y + offsetY,
    z + offsetZ,
    1,
  ];
  for (let column = 0; column < MATRIX_DIMENSION; column += 1) {
    for (let row = 0; row < MATRIX_DIMENSION; row += 1) {
      let sum = 0;
      for (let k = 0; k < MATRIX_DIMENSION; k += 1) {
        sum +=
          (projection[k * MATRIX_DIMENSION + row] ?? 0) *
          (local[column * MATRIX_DIMENSION + k] ?? 0);
      }
      scratch[column * MATRIX_DIMENSION + row] = sum;
    }
  }
  scratch[8] = 0;
  scratch[9] = 0;
  scratch[10] = 1;
  scratch[11] = 0;
  out.set(scratch);
  return out;
}
