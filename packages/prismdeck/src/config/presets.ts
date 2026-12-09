import { PAGE_MOVE_IDS, RANDOM_CHOICE, type DeckSettings } from '../deck-data.ts';

/** The deck options after every level of configuration is applied. */
export interface ResolvedOptions extends DeckSettings {
  /** The deck title; `null` means the title of slide 1. */
  readonly title: string | null;
  readonly lang: string;
  readonly presenter: boolean;
  readonly codeTheme: string;
}

export const PRESET_IDS: readonly ['neon'] = ['neon'];

export type PresetId = (typeof PRESET_IDS)[number];

export interface PresetColors {
  /** The accent colors as `#rrggbb`, in the order slides take them. */
  readonly spectrum: readonly string[];
  readonly ink: string;
  readonly text: string;
  readonly text2: string;
  readonly text3: string;
}

export interface PresetFonts {
  /** CSS `font-family` list for headings, body text and UI. */
  readonly body: string;
  /** CSS `font-family` list for the cover wordmark and the monolith glyph. */
  readonly display: string;
  /** CSS `font-family` list for code. */
  readonly code: string;
  /** `@fontsource` CSS specifiers that load the faces above. */
  readonly stylesheets: readonly string[];
}

/** A named level of defaults below `deck.config.ts`. */
export interface Preset {
  readonly colors: PresetColors;
  readonly fonts: PresetFonts;
  /** The deck defaults of the preset; `options.background` is its background. */
  readonly options: ResolvedOptions;
}

export const DEFAULT_PRESET: PresetId = 'neon';

const NEON: Preset = {
  colors: {
    spectrum: [
      '#ff2bd6',
      '#a033ff',
      '#3d5cff',
      '#00a8ff',
      '#00f0e0',
      '#3dff6e',
      '#c8ff00',
      '#ffc800',
      '#ff5a1f',
    ],
    ink: '#000000',
    text: '#f5f5f7',
    text2: '#a1a1a6',
    text3: '#8e8e93',
  },
  fonts: {
    body: "'Zen Kaku Gothic New', system-ui, sans-serif",
    display: "'Dela Gothic One', 'Zen Kaku Gothic New', sans-serif",
    code: "'M PLUS 1 Code', ui-monospace, monospace",
    stylesheets: [
      '@fontsource/zen-kaku-gothic-new/400.css',
      '@fontsource/zen-kaku-gothic-new/700.css',
      '@fontsource/zen-kaku-gothic-new/900.css',
      '@fontsource/dela-gothic-one/400.css',
      '@fontsource/m-plus-1-code/400.css',
      '@fontsource/m-plus-1-code/500.css',
    ],
  },
  options: {
    title: null,
    lang: 'en',
    background: RANDOM_CHOICE,
    effect: RANDOM_CHOICE,
    effects: PAGE_MOVE_IDS,
    seed: null,
    space: 'constellation',
    variant: 'keynote',
    stage: 'fit',
    presenter: false,
    codeTheme: 'github-dark',
  },
};

export const PRESETS: Readonly<Record<PresetId, Preset>> = { neon: NEON };

/** Returns one `:root` rule that declares the color and font tokens of `preset`. */
export function presetCss(preset: Preset): string {
  const declarations: readonly (readonly [string, string])[] = [
    ['--ink', preset.colors.ink],
    ['--text', preset.colors.text],
    ['--text-2', preset.colors.text2],
    ['--text-3', preset.colors.text3],
    ['--font-body', preset.fonts.body],
    ['--font-display', preset.fonts.display],
    ['--font-code', preset.fonts.code],
  ];
  const body = declarations.map(([name, value]) => `  ${name}: ${value};`).join('\n');
  return `:root {\n${body}\n}\n`;
}
