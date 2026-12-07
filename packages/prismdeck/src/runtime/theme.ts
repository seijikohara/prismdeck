/**
 * Theme values that the runtime sets from script rather than from the style sheets. The
 * runtime ships the `neon` preset only.
 */
import { PRESETS } from '../config/presets.ts';

/** A left-to-right CSS gradient through `stops`, in order. */
export function horizontalGradient(stops: readonly string[]): string {
  return `linear-gradient(90deg, ${stops.join(', ')})`;
}

/** The left-to-right gradient through every color of the neon spectrum. */
export function spectrumGradient(): string {
  return horizontalGradient(PRESETS.neon.colors.spectrum);
}
