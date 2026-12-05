import { VERSION } from '../../src/index.ts';

test('exports the package version', () => {
  expect(VERSION).toMatch(/^\d+\.\d+\.\d+/);
});
