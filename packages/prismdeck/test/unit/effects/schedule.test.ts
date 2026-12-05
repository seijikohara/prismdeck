import { stepsAt, targetWeight, toneWeight } from '../../../src/runtime/effects/matter/schedule.ts';

/** Progress values from 0 to 1, both ends exact. */
const PROGRESS = Array.from({ length: 101 }, (_, index) => index / 100);

test('the simulation advances in fixed steps tied to progress', () => {
  expect(stepsAt(0, 120)).toBe(0);
  expect(stepsAt(0.5, 120)).toBe(60);
  expect(stepsAt(1, 120)).toBe(120);
  expect(stepsAt(-0.5, 120)).toBe(0);
  expect(stepsAt(1.5, 120)).toBe(120);
  const steps = PROGRESS.map((t) => stepsAt(t, 120));
  expect(steps.toSorted((a, b) => a - b)).toEqual(steps);
});

test('the tone weight is 0 at both ends', () => {
  expect(toneWeight(0)).toBe(0);
  expect(toneWeight(1)).toBe(0);
  expect(toneWeight(0.5)).toBeGreaterThan(0);
  for (const t of PROGRESS) {
    expect(toneWeight(t)).toBeGreaterThanOrEqual(0);
    expect(toneWeight(t)).toBeLessThanOrEqual(1);
  }
});

test('the target weight rises from exactly 0 to exactly 1 and never falls', () => {
  expect(targetWeight(0)).toBe(0);
  expect(targetWeight(1)).toBe(1);
  const weights = PROGRESS.map(targetWeight);
  expect(weights.toSorted((a, b) => a - b)).toEqual(weights);
});
