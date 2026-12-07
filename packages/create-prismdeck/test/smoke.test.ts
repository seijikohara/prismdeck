import { VERSION } from '../src/version.ts';

test('exports the package version', () => {
  expect(VERSION).toMatch(/^\d+\.\d+\.\d+/);
});
