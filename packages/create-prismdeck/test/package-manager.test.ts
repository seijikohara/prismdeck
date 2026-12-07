import { detectPackageManager } from '../src/package-manager.ts';

test('reads the package manager from the user agent', () => {
  expect(detectPackageManager('pnpm/12.26.0 npm/? node/v26')).toBe('pnpm');
  expect(detectPackageManager('npm/11.5.1 node/v24.11.0 darwin arm64')).toBe('npm');
  expect(detectPackageManager('yarn/4.9.2 npm/? node/v24.11.0')).toBe('yarn');
  expect(detectPackageManager('bun/1.3.0 npm/? node/v24.3.0')).toBe('bun');
});

test('falls back to npm', () => {
  expect(detectPackageManager(undefined)).toBe('npm');
  expect(detectPackageManager('')).toBe('npm');
  expect(detectPackageManager('cnpm/9.0.0 node/v24.0.0')).toBe('npm');
});
