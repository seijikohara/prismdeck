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
 *   instead of allocating new ones. The vector, rotation and pose functions that per-frame
 *   code calls have an `…Into` form that writes a MutableVec3 or a MutablePose the caller
 *   keeps; the allocating form calls it with a new vector or pose, so both give the same
 *   numbers. An `out` may be one of the inputs where the function says so.
 */
import type { CssSize } from '../backend.ts';
import type { Vec3 } from '../color.ts';

export type { Vec3 };

/** A Vec3 that the `…Into` functions write in place. */
export type MutableVec3 = [number, number, number];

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

/** A Pose that the `…Into` functions write in place. */
export interface MutablePose extends Pose {
  readonly position: MutableVec3;
  readonly rotation: MutableVec3;
  scale: number;
}

/** A pose for the `…Into` functions to write into: at the origin, unturned, at scale 1. */
export function mutablePose(): MutablePose {
  return { position: [0, 0, 0], rotation: [0, 0, 0], scale: 1 };
}

/** One degree in radians. */
export const DEGREE: number = Math.PI / 180;

/** The rotation of no turn. */
export const NO_TURN: Vec3 = [0, 0, 0];

// ---------- Vectors ----------

/** Writes `v` into `out`, and returns it. */
export function copyVec3(v: Vec3, out: MutableVec3): MutableVec3 {
  out[0] = v[0];
  out[1] = v[1];
  out[2] = v[2];
  return out;
}

export function add(a: Vec3, b: Vec3): Vec3 {
  return addInto(a, b, [0, 0, 0]);
}

/** Writes add(a, b) into `out`, which may be `a` or `b`, and returns it. */
export function addInto(a: Vec3, b: Vec3, out: MutableVec3): MutableVec3 {
  out[0] = a[0] + b[0];
  out[1] = a[1] + b[1];
  out[2] = a[2] + b[2];
  return out;
}

export function subtract(a: Vec3, b: Vec3): Vec3 {
  return subtractInto(a, b, [0, 0, 0]);
}

/** Writes subtract(a, b) into `out`, which may be `a` or `b`, and returns it. */
export function subtractInto(a: Vec3, b: Vec3, out: MutableVec3): MutableVec3 {
  out[0] = a[0] - b[0];
  out[1] = a[1] - b[1];
  out[2] = a[2] - b[2];
  return out;
}

export function scaled(v: Vec3, factor: number): Vec3 {
  return scaledInto(v, factor, [0, 0, 0]);
}

/** Writes scaled(v, factor) into `out`, which may be `v`, and returns it. */
export function scaledInto(v: Vec3, factor: number, out: MutableVec3): MutableVec3 {
  out[0] = v[0] * factor;
  out[1] = v[1] * factor;
  out[2] = v[2] * factor;
  return out;
}

export function dot(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

/**
 * The length of `v`: `Math.sqrt` of the sum of squares, which V8's optimizing compiler turns
 * into a square-root instruction, rather than `Math.hypot`, whose double arguments V8 boxes
 * into new heap numbers where it does not inline the call.
 */
export function length(v: Vec3): number {
  const x = v[0];
  const y = v[1];
  const z = v[2];
  return Math.sqrt(x * x + y * y + z * z);
}

/** The vector a share `t` of the way from `a` to `b`, component by component; a point or a color. */
export function lerpVec3(a: Vec3, b: Vec3, t: number): Vec3 {
  return lerpVec3Into(a, b, t, [0, 0, 0]);
}

/** Writes lerpVec3(a, b, t) into `out`, which may be `a` or `b`, and returns it. */
export function lerpVec3Into(a: Vec3, b: Vec3, t: number, out: MutableVec3): MutableVec3 {
  out[0] = a[0] + (b[0] - a[0]) * t;
  out[1] = a[1] + (b[1] - a[1]) * t;
  out[2] = a[2] + (b[2] - a[2]) * t;
  return out;
}

// ---------- Scalars ----------

/** `value` clamped to 0..1. NaN stays NaN. */
export function clamp01(value: number): number {
  return Math.min(Math.max(value, 0), 1);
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
  for (let index = 0; index < DIAGONAL.length; index += 1) {
    out[DIAGONAL[index] ?? 0] = 1;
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

/** Entries of a quaternion and of a 3×3 rotation matrix. */
const QUAT_SIZE = 4;
const ROTATION_SIZE = 9;

/**
 * Double-precision scratch space of the rotation writers below: a quaternion, a rotation
 * matrix, the angles of a rotation, two quaternions with the one made of them, the factors of
 * a quaternion of angles, and the angles and the vector a writer reads. The rotation
 * functions work in it and copy their results out last.
 *
 * The writers read their numbers from Float64Arrays at offsets rather than take them as
 * arguments: V8 boxes a double passed to a function it does not inline into a new heap number,
 * and a frame runs the writers for every card it draws.
 */
const quatScratch = new Float64Array(QUAT_SIZE);
const rotationScratch = new Float64Array(ROTATION_SIZE);
const angleScratch = new Float64Array(3);
const pairScratch = new Float64Array(3 * QUAT_SIZE);
const factorScratch = new Float64Array(3 * QUAT_SIZE);
const angleInput = new Float64Array(6);
const vectorInput = new Float64Array(3);
/** Where pairScratch holds its first and second quaternion, and the one made of them. */
const FIRST_AT = 0;
const SECOND_AT = QUAT_SIZE;
const MADE_AT = 2 * QUAT_SIZE;
/** Where angleInput holds a second set of angles. */
const SECOND_ANGLES_AT = 3;
/** Where factorScratch holds the quaternions of rotateX, rotateY and rotateZ. */
const FACTOR_X_AT = 0;
const FACTOR_Y_AT = QUAT_SIZE;
const FACTOR_Z_AT = 2 * QUAT_SIZE;

/** Writes the 3 components of `v` into `out` at `at`. */
function loadVec3(v: Vec3, out: Float64Array, at: number): void {
  out[at] = v[0];
  out[at + 1] = v[1];
  out[at + 2] = v[2];
}

/**
 * Writes a ⊗ b (Hamilton product: rotates by b first, then by a) of the quaternions at `aAt`
 * of `a` and at `bAt` of `b` into `out` at `at`; `out` may hold either.
 */
function writeQuatProduct(
  a: Float64Array,
  aAt: number,
  b: Float64Array,
  bAt: number,
  out: Float64Array,
  at: number,
): void {
  const ax = a[aAt] ?? 0;
  const ay = a[aAt + 1] ?? 0;
  const az = a[aAt + 2] ?? 0;
  const aw = a[aAt + 3] ?? 0;
  const bx = b[bAt] ?? 0;
  const by = b[bAt + 1] ?? 0;
  const bz = b[bAt + 2] ?? 0;
  const bw = b[bAt + 3] ?? 0;
  const x = aw * bx + ax * bw + ay * bz - az * by;
  const y = aw * by - ax * bz + ay * bw + az * bx;
  const z = aw * bz + ax * by - ay * bx + az * bw;
  const w = aw * bw - ax * bx - ay * by - az * bz;
  out[at] = x;
  out[at + 1] = y;
  out[at + 2] = z;
  out[at + 3] = w;
}

/**
 * Writes the quaternion of CSS `rotateX(x) rotateY(y) rotateZ(z)`, the angles at `anglesAt`
 * of `angles`, into `out` at `at`.
 */
function writeQuatOf(angles: Float64Array, anglesAt: number, out: Float64Array, at: number): void {
  const x = angles[anglesAt] ?? 0;
  const y = angles[anglesAt + 1] ?? 0;
  const z = angles[anglesAt + 2] ?? 0;
  const f = factorScratch;
  f.fill(0);
  f[FACTOR_X_AT] = Math.sin(x * HALF);
  f[FACTOR_X_AT + 3] = Math.cos(x * HALF);
  f[FACTOR_Y_AT + 1] = Math.sin(y * HALF);
  f[FACTOR_Y_AT + 3] = Math.cos(y * HALF);
  f[FACTOR_Z_AT + 2] = Math.sin(z * HALF);
  f[FACTOR_Z_AT + 3] = Math.cos(z * HALF);
  // (rotateX ⊗ rotateY) ⊗ rotateZ, each the full product with its zero components.
  writeQuatProduct(f, FACTOR_X_AT, f, FACTOR_Y_AT, out, at);
  writeQuatProduct(out, at, f, FACTOR_Z_AT, out, at);
}

/** Writes the quaternion of the rotation `rotation` into `out` at `at`. */
function writeQuatOfRotation(rotation: Vec3, out: Float64Array, at: number): void {
  loadVec3(rotation, angleInput, 0);
  writeQuatOf(angleInput, 0, out, at);
}

/**
 * Writes the 3×3 rotation matrix of the quaternion at `qAt` of `q` as 9 column-major entries
 * into `out` at `at`. A quaternion that is not of unit length still counts as the rotation it
 * points to.
 */
function writeQuatMatrix(q: Float64Array, qAt: number, out: Float64Array, at: number): void {
  const x = q[qAt] ?? 0;
  const y = q[qAt + 1] ?? 0;
  const z = q[qAt + 2] ?? 0;
  const w = q[qAt + 3] ?? 0;
  const s = 2 / (x * x + y * y + z * z + w * w);
  out[at] = 1 - s * (y * y + z * z);
  out[at + 1] = s * (x * y + z * w);
  out[at + 2] = s * (x * z - y * w);
  out[at + 3] = s * (x * y - z * w);
  out[at + 4] = 1 - s * (x * x + z * z);
  out[at + 5] = s * (y * z + x * w);
  out[at + 6] = s * (x * z + y * w);
  out[at + 7] = s * (y * z - x * w);
  out[at + 8] = 1 - s * (x * x + y * y);
}

/**
 * Writes the angles of the quaternion at `qAt` of `q`, composed like CSS `rotateX(x)
 * rotateY(y) rotateZ(z)`, into `out` at `at`. For the matrix R = Rx · Ry · Rz:
 * R₀₂ = sin y, R₁₂ = −sin x cos y, R₂₂ = cos x cos y, R₀₁ = −cos y sin z,
 * R₀₀ = cos y cos z. In gimbal lock (cos y = 0) only x ± z is defined; z is then 0.
 */
function writeAnglesOf(q: Float64Array, qAt: number, out: Float64Array, at: number): void {
  const m = rotationScratch;
  writeQuatMatrix(q, qAt, m, 0);
  // Column-major: R₁₀ and R₂₀ (entries 1 and 2) are not needed.
  const m00 = m[0] ?? 0;
  const m01 = m[3] ?? 0;
  const m11 = m[4] ?? 0;
  const m21 = m[5] ?? 0;
  const m02 = m[6] ?? 0;
  const m12 = m[7] ?? 0;
  const m22 = m[8] ?? 0;
  const sineY = Math.min(Math.max(m02, -1), 1);
  const angleY = Math.asin(sineY);
  if (Math.abs(sineY) > GIMBAL_LOCK_SINE) {
    out[at] = Math.atan2(m21, m11);
    out[at + 1] = angleY;
    out[at + 2] = 0;
    return;
  }
  out[at] = Math.atan2(-m12, m22);
  out[at + 1] = angleY;
  out[at + 2] = Math.atan2(-m01, m00);
}

/** Turns the quaternion at `at` of `q` into its conjugate, the rotation that undoes it. */
function writeConjugate(q: Float64Array, at: number): void {
  q[at] = -(q[at] ?? 0);
  q[at + 1] = -(q[at + 1] ?? 0);
  q[at + 2] = -(q[at + 2] ?? 0);
}

/** Writes the angles that writeAnglesOf left in angleScratch into `out`, and returns it. */
function anglesInto(out: MutableVec3): MutableVec3 {
  out[0] = angleScratch[0] ?? 0;
  out[1] = angleScratch[1] ?? 0;
  out[2] = angleScratch[2] ?? 0;
  return out;
}

/** Writes the 3×3 rotation matrix of `rotation` into rotationScratch, through quatScratch. */
function writeRotationMatrix(rotation: Vec3): void {
  writeQuatOfRotation(rotation, quatScratch, 0);
  writeQuatMatrix(quatScratch, 0, rotationScratch, 0);
}

/** Writes the quaternions of the rotations `a` and `b` into pairScratch at FIRST_AT and SECOND_AT. */
function writeQuatPair(a: Vec3, b: Vec3): void {
  loadVec3(a, angleInput, 0);
  loadVec3(b, angleInput, SECOND_ANGLES_AT);
  writeQuatOf(angleInput, 0, pairScratch, FIRST_AT);
  writeQuatOf(angleInput, SECOND_ANGLES_AT, pairScratch, SECOND_AT);
}

/**
 * Writes the slerp a share `t` of the way between the quaternions at FIRST_AT and SECOND_AT of
 * pairScratch, along the shorter arc, at MADE_AT. Neither need be of unit length; the result
 * is. The norms are `Math.sqrt` of sums of squares, not `Math.hypot`, for the reason length
 * gives.
 */
function writeSlerp(t: number): void {
  const q = pairScratch;
  const a0 = q[FIRST_AT] ?? 0;
  const a1 = q[FIRST_AT + 1] ?? 0;
  const a2 = q[FIRST_AT + 2] ?? 0;
  const a3 = q[FIRST_AT + 3] ?? 0;
  const b0 = q[SECOND_AT] ?? 0;
  const b1 = q[SECOND_AT + 1] ?? 0;
  const b2 = q[SECOND_AT + 2] ?? 0;
  const b3 = q[SECOND_AT + 3] ?? 0;
  const normA = Math.sqrt(a0 * a0 + a1 * a1 + a2 * a2 + a3 * a3);
  const ax = a0 / normA;
  const ay = a1 / normA;
  const az = a2 / normA;
  const aw = a3 / normA;
  const normB = Math.sqrt(b0 * b0 + b1 * b1 + b2 * b2 + b3 * b3);
  let bx = b0 / normB;
  let by = b1 / normB;
  let bz = b2 / normB;
  let bw = b3 / normB;
  let cosine = ax * bx + ay * by + az * bz + aw * bw;
  // q and −q are the same rotation; a negative dot product flips b to take the shorter arc.
  if (cosine < 0) {
    bx = -bx;
    by = -by;
    bz = -bz;
    bw = -bw;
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
  const x = weightA * ax + weightB * bx;
  const y = weightA * ay + weightB * by;
  const z = weightA * az + weightB * bz;
  const w = weightA * aw + weightB * bw;
  const norm = Math.sqrt(x * x + y * y + z * z + w * w);
  q[MADE_AT] = x / norm;
  q[MADE_AT + 1] = y / norm;
  q[MADE_AT + 2] = z / norm;
  q[MADE_AT + 3] = w / norm;
}

/** Writes the angles of the quaternion at MADE_AT of pairScratch into `out`, and returns it. */
function madeAnglesInto(out: MutableVec3): MutableVec3 {
  writeAnglesOf(pairScratch, MADE_AT, angleScratch, 0);
  return anglesInto(out);
}

/** `v` turned by `rotation`. */
export function rotateVector(rotation: Vec3, v: Vec3): Vec3 {
  return rotateVectorInto(rotation, v, [0, 0, 0]);
}

/** Writes rotateVector(rotation, v) into `out`, which may be `v`, and returns it. */
export function rotateVectorInto(rotation: Vec3, v: Vec3, out: MutableVec3): MutableVec3 {
  writeRotationMatrix(rotation);
  const m = rotationScratch;
  const x = v[0];
  const y = v[1];
  const z = v[2];
  out[0] = (m[0] ?? 0) * x + (m[3] ?? 0) * y + (m[6] ?? 0) * z;
  out[1] = (m[1] ?? 0) * x + (m[4] ?? 0) * y + (m[7] ?? 0) * z;
  out[2] = (m[2] ?? 0) * x + (m[5] ?? 0) * y + (m[8] ?? 0) * z;
  return out;
}

/** The rotation `a` applied after `b`, as one set of angles. */
export function composeRotation(a: Vec3, b: Vec3): Vec3 {
  return composeRotationInto(a, b, [0, 0, 0]);
}

/** Writes composeRotation(a, b) into `out`, which may be `a` or `b`, and returns it. */
export function composeRotationInto(a: Vec3, b: Vec3, out: MutableVec3): MutableVec3 {
  writeQuatPair(a, b);
  writeQuatProduct(pairScratch, FIRST_AT, pairScratch, SECOND_AT, pairScratch, MADE_AT);
  return madeAnglesInto(out);
}

/** Writes the rotation that undoes `rotation` into `out`, which may be `rotation`, and returns it. */
function inverseRotationInto(rotation: Vec3, out: MutableVec3): MutableVec3 {
  writeQuatOfRotation(rotation, quatScratch, 0);
  writeConjugate(quatScratch, 0);
  writeAnglesOf(quatScratch, 0, angleScratch, 0);
  return anglesInto(out);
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
  return slerpRotationInto(a, b, t, [0, 0, 0]);
}

/**
 * Writes slerpRotation(a, b, t) into `out`, which may be `a` or `b`, and returns it: a copy of
 * the end rotation at t = 0 and t = 1.
 */
export function slerpRotationInto(a: Vec3, b: Vec3, t: number, out: MutableVec3): MutableVec3 {
  if (t === 0) {
    return copyVec3(a, out);
  }
  if (t === 1) {
    return copyVec3(b, out);
  }
  writeQuatPair(a, b);
  writeSlerp(t);
  return madeAnglesInto(out);
}

/** The angle between two rotations, in radians (0..π). */
export function angleBetween(a: Vec3, b: Vec3): number {
  writeQuatPair(a, b);
  const q = pairScratch;
  const cosine = Math.abs(
    (q[FIRST_AT] ?? 0) * (q[SECOND_AT] ?? 0) +
      (q[FIRST_AT + 1] ?? 0) * (q[SECOND_AT + 1] ?? 0) +
      (q[FIRST_AT + 2] ?? 0) * (q[SECOND_AT + 2] ?? 0) +
      (q[FIRST_AT + 3] ?? 0) * (q[SECOND_AT + 3] ?? 0),
  );
  return 2 * Math.acos(Math.min(1, cosine));
}

// ---------- Poses ----------

/** Writes `pose` into `out`, and returns it. */
export function copyPose(pose: Pose, out: MutablePose): MutablePose {
  copyVec3(pose.position, out.position);
  copyVec3(pose.rotation, out.rotation);
  out.scale = pose.scale;
  return out;
}

/** The world point of the pose-local point `local`. */
export function pointOf(pose: Pose, local: Vec3): Vec3 {
  return pointOfInto(pose, local, [0, 0, 0]);
}

/** Writes pointOf(pose, local) into `out`, which may be `local` but not `pose.position`. */
export function pointOfInto(pose: Pose, local: Vec3, out: MutableVec3): MutableVec3 {
  rotateVectorInto(pose.rotation, local, out);
  scaledInto(out, pose.scale, out);
  return addInto(pose.position, out, out);
}

/** The composition a∘b: applies b first, then a. */
export function composePose(a: Pose, b: Pose): Pose {
  return composePoseInto(a, b, mutablePose());
}

/** Writes composePose(a, b) into `out`, which may be `b` but not `a`, and returns it. */
export function composePoseInto(a: Pose, b: Pose, out: MutablePose): MutablePose {
  pointOfInto(a, b.position, out.position);
  composeRotationInto(a.rotation, b.rotation, out.rotation);
  out.scale = a.scale * b.scale;
  return out;
}

/** The pose that undoes `pose`: composePose(inversePose(p), p) is the identity. */
export function inversePose(pose: Pose): Pose {
  return inversePoseInto(pose, mutablePose());
}

/** Writes inversePose(pose) into `out`, which must not be `pose`, and returns it. */
export function inversePoseInto(pose: Pose, out: MutablePose): MutablePose {
  inverseRotationInto(pose.rotation, out.rotation);
  const scale = 1 / pose.scale;
  rotateVectorInto(out.rotation, pose.position, out.position);
  scaledInto(out.position, -scale, out.position);
  out.scale = scale;
  return out;
}

/** T(position) · R(rotation) · S(scale) of `pose`. */
export function poseMatrix(pose: Pose, out: Mat4 = newMatrix()): Mat4 {
  writeRotationMatrix(pose.rotation);
  const m = rotationScratch;
  const s = pose.scale;
  out[0] = (m[0] ?? 0) * s;
  out[1] = (m[1] ?? 0) * s;
  out[2] = (m[2] ?? 0) * s;
  out[3] = 0;
  out[4] = (m[3] ?? 0) * s;
  out[5] = (m[4] ?? 0) * s;
  out[6] = (m[5] ?? 0) * s;
  out[7] = 0;
  out[8] = (m[6] ?? 0) * s;
  out[9] = (m[7] ?? 0) * s;
  out[10] = (m[8] ?? 0) * s;
  out[11] = 0;
  out[TRANSLATION_X] = pose.position[0];
  out[TRANSLATION_Y] = pose.position[1];
  out[TRANSLATION_Z] = pose.position[2];
  out[15] = 1;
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
  return lerpPoseInto(a, b, t, mutablePose());
}

/**
 * Writes lerpPose(a, b, t) into `out`, which may be `a` or `b`, and returns it: a copy of the
 * end pose at t = 0 and t = 1.
 */
export function lerpPoseInto(a: Pose, b: Pose, t: number, out: MutablePose): MutablePose {
  if (t === 0) {
    return copyPose(a, out);
  }
  if (t === 1) {
    return copyPose(b, out);
  }
  lerpVec3Into(a.position, b.position, t, out.position);
  slerpRotationInto(a.rotation, b.rotation, t, out.rotation);
  out.scale = a.scale + (b.scale - a.scale) * t;
  return out;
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

/** Where a CameraView keeps the parts of its camera's inverse pose. */
const VIEW_QUAT_AT = 0;
const VIEW_ROTATION_AT = VIEW_QUAT_AT + QUAT_SIZE;
const VIEW_POSITION_AT = VIEW_ROTATION_AT + ROTATION_SIZE;
const VIEW_SCALE_AT = VIEW_POSITION_AT + 3;
const VIEW_SIZE = VIEW_SCALE_AT + 1;
/** Columns of a column-major 3×3 matrix. */
const COLUMN_Y = 3;
const COLUMN_Z = 6;

/**
 * A camera prepared for cardTransform: the parts of its inverse pose that every card of a
 * frame shares, in double-precision storage that `cameraView` writes again each frame.
 */
export interface CameraView {
  /** The inverse rotation's quaternion and matrix, the inverse position and the scale. */
  readonly inverse: Float64Array;
}

/** Storage for one camera view. */
function createCameraView(): CameraView {
  return { inverse: new Float64Array(VIEW_SIZE) };
}

/** Scratch space of cameraView and cardTransform, so that neither allocates. */
const cameraQuat = new Float64Array(QUAT_SIZE);
const cardQuat = new Float64Array(QUAT_SIZE);
const relativeQuat = new Float64Array(QUAT_SIZE);
const relativeAngles = new Float64Array(3);
const relativePosition = new Float64Array(3);
const relativeRotation = new Float64Array(ROTATION_SIZE);
const localScratch = new Float64Array(MATRIX_SIZE);

/**
 * Writes `rotation` (column-major 3×3 at `at` of `matrix`) applied to the vector in
 * vectorInput into `out`.
 */
function writeTurned(matrix: Float64Array, at: number, out: Float64Array): void {
  const x = vectorInput[0] ?? 0;
  const y = vectorInput[1] ?? 0;
  const z = vectorInput[2] ?? 0;
  for (let axis = 0; axis < 3; axis += 1) {
    out[axis] =
      (matrix[at + axis] ?? 0) * x +
      (matrix[at + COLUMN_Y + axis] ?? 0) * y +
      (matrix[at + COLUMN_Z + axis] ?? 0) * z;
  }
}

/**
 * Writes the view of `camera` into `out`: inversePose(camera), held as composePose reads
 * it. A frame makes the view once and passes it to cardTransform for every card.
 */
export function cameraView(camera: Pose, out: CameraView = createCameraView()): CameraView {
  const view = out.inverse;
  // inverseRotation: the angles of the conjugate quaternion, turned back into a quaternion
  // and a matrix the way rotateVector and composeRotation turn them.
  writeQuatOfRotation(camera.rotation, cameraQuat, 0);
  writeConjugate(cameraQuat, 0);
  writeAnglesOf(cameraQuat, 0, relativeAngles, 0);
  writeQuatOf(relativeAngles, 0, view, VIEW_QUAT_AT);
  writeQuatMatrix(view, VIEW_QUAT_AT, view, VIEW_ROTATION_AT);
  const scale = 1 / camera.scale;
  view[VIEW_SCALE_AT] = scale;
  loadVec3(camera.position, vectorInput, 0);
  writeTurned(view, VIEW_ROTATION_AT, relativePosition);
  for (let axis = 0; axis < 3; axis += 1) {
    view[VIEW_POSITION_AT + axis] = (relativePosition[axis] ?? 0) * -scale;
  }
  return out;
}

/**
 * Maps the unit quad (0..1) of a card of `cardSize` CSS px to canvas CSS px (homogeneous):
 * the transform the card's face is drawn through. `projection` is the screenProjection of
 * `stage`, and `view` the cameraView of the camera.
 *
 * The card's pose as seen from the camera is placed at the stage center and projected. When
 * the camera has the card's pose, the result is the translation that puts the card's
 * top-left half its size before the stage center, times the scale by its size: a card the
 * size of the stage covers the stage.
 *
 * The unit quad lies in the z = 0 plane, so the z column does not affect where its points
 * go; it is set to (0, 0, 1, 0) so that the result at rest equals the translation and scale
 * exactly. The result is valid only for z = 0 points.
 *
 * Every card of every frame goes through this function, so it allocates nothing: it works
 * in scratch space and writes `out`.
 */
export function cardTransform(
  projection: Mat4,
  stage: CssSize,
  view: CameraView,
  card: Pose,
  cardSize: CssSize,
  out: Mat4 = newMatrix(),
): Mat4 {
  // The relative pose composePose(inversePose(camera), card), worked out of the view as
  // composePose and pointOf work it out: composing poses rather than multiplying matrices
  // makes the relative pose exactly the identity when the camera has the card's pose.
  const inverse = view.inverse;
  const inverseScale = inverse[VIEW_SCALE_AT] ?? 1;
  loadVec3(card.position, vectorInput, 0);
  writeTurned(inverse, VIEW_ROTATION_AT, relativePosition);
  const x = (inverse[VIEW_POSITION_AT] ?? 0) + (relativePosition[0] ?? 0) * inverseScale;
  const y = (inverse[VIEW_POSITION_AT + 1] ?? 0) + (relativePosition[1] ?? 0) * inverseScale;
  const z = (inverse[VIEW_POSITION_AT + 2] ?? 0) + (relativePosition[2] ?? 0) * inverseScale;
  writeQuatOfRotation(card.rotation, cardQuat, 0);
  writeQuatProduct(inverse, VIEW_QUAT_AT, cardQuat, 0, relativeQuat, 0);
  // The relative rotation goes through its angles, as composeRotation returns it.
  writeAnglesOf(relativeQuat, 0, relativeAngles, 0);
  writeQuatOf(relativeAngles, 0, relativeQuat, 0);
  writeQuatMatrix(relativeQuat, 0, relativeRotation, 0);
  const r = relativeRotation;
  const r0 = r[0] ?? 0;
  const r1 = r[1] ?? 0;
  const r2 = r[2] ?? 0;
  const r3 = r[3] ?? 0;
  const r4 = r[4] ?? 0;
  const r5 = r[5] ?? 0;
  const s = inverseScale * card.scale;
  const width = cardSize.width * s;
  const height = cardSize.height * s;
  // The top-left corner, −size/2, turned by the relative rotation.
  vectorInput[0] = -width / 2;
  vectorInput[1] = -height / 2;
  vectorInput[2] = 0;
  writeTurned(r, 0, relativePosition);
  const offsetX = relativePosition[0] ?? 0;
  const offsetY = relativePosition[1] ?? 0;
  const offsetZ = relativePosition[2] ?? 0;
  // T(c) · T(relative position) · R(relative rotation) · S(s) · T(−size/2) · S(size).
  const local = localScratch;
  local.fill(0);
  local[0] = r0 * width;
  local[1] = r1 * width;
  local[2] = r2 * width;
  local[4] = r3 * height;
  local[5] = r4 * height;
  local[6] = r5 * height;
  local[10] = 1;
  local[TRANSLATION_X] = stage.width / 2 + x + offsetX;
  local[TRANSLATION_Y] = stage.height / 2 + y + offsetY;
  local[TRANSLATION_Z] = z + offsetZ;
  local[15] = 1;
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
