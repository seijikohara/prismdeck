import { PassGuard } from '../../../src/runtime/stage/pass-guard.ts';

test('records a pass and reports whether one records', () => {
  const guard = new PassGuard();
  const seen: boolean[] = [];
  guard.pass(() => {
    seen.push(guard.inPass);
  });
  expect(seen).toEqual([true]);
  expect(guard.inPass).toBe(false);
});

test('throws on a nested pass and on outside-only calls inside a pass', () => {
  const guard = new PassGuard();
  expect(() => {
    guard.pass(() => {
      guard.pass(() => undefined);
    });
  }).toThrow('A pass was started while another pass records');
  expect(() => {
    guard.pass(() => {
      guard.outside('generateMips');
    });
  }).toThrow('generateMips() was called while a pass records');
  expect(() => {
    guard.outside('generateMips');
  }).not.toThrow();
});

test('ends the pass when its draw throws', () => {
  const guard = new PassGuard();
  const failure = new Error('draw failed');
  expect(() => {
    guard.pass(() => {
      throw failure;
    });
  }).toThrow(failure);
  expect(guard.inPass).toBe(false);
});
