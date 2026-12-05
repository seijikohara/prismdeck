import type { DeckKeys, PrismdeckConfig } from './define.ts';
import { DEFAULT_PRESET, PRESETS, type ResolvedOptions } from './presets.ts';

/**
 * Applies the levels of configuration in order of precedence: the
 * headmatter over `deck.config.ts` over the preset. The keys `stage`,
 * `presenter` and `codeTheme` come from `deck.config.ts` or the preset only.
 */
export function resolveOptions(config: PrismdeckConfig, headmatter: DeckKeys): ResolvedOptions {
  const base = PRESETS[config.preset ?? DEFAULT_PRESET].options;
  return {
    title: headmatter.title ?? config.title ?? base.title,
    lang: headmatter.lang ?? config.lang ?? base.lang,
    background: headmatter.background ?? config.background ?? base.background,
    effect: headmatter.effect ?? config.effect ?? base.effect,
    effects: [...(headmatter.effects ?? config.effects ?? base.effects)],
    seed: headmatter.seed ?? config.seed ?? base.seed,
    space: headmatter.space ?? config.space ?? base.space,
    variant: headmatter.variant ?? config.variant ?? base.variant,
    stage: config.stage ?? base.stage,
    presenter: config.presenter ?? base.presenter,
    codeTheme: config.codeTheme ?? base.codeTheme,
  };
}
