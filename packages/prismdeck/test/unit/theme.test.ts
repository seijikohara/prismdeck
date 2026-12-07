import { PRESETS } from '../../src/config/presets.ts';
import { horizontalGradient, spectrumGradient } from '../../src/runtime/theme.ts';

test('horizontalGradient runs left to right through the stops in order', () => {
  expect(horizontalGradient(['#ff2bd6', '#a033ff'])).toBe(
    'linear-gradient(90deg, #ff2bd6, #a033ff)',
  );
});

test('spectrumGradient runs through every color of the neon spectrum in order', () => {
  const { spectrum } = PRESETS.neon.colors;
  expect(spectrum.length).toBeGreaterThan(1);
  expect(spectrumGradient()).toBe(`linear-gradient(90deg, ${spectrum.join(', ')})`);
});
