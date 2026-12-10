import { validateConfig } from '../../src/config/index.ts';
import { ConfigError, VERSION } from '../../src/index.ts';

test('exports the package version', () => {
  expect(VERSION).toMatch(/^\d+\.\d+\.\d+/);
});

test('exports ConfigError as the class that the validator throws', () => {
  let thrown: unknown = null;
  try {
    validateConfig({ seed: -1 }, 'deck.config.ts');
  } catch (error) {
    thrown = error;
  }
  expect(thrown).toBeInstanceOf(ConfigError);
});
