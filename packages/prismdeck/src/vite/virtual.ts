/** The ids of the modules that the plugin generates (spec §5.2). */
export const VIRTUAL_IDS: {
  readonly deck: 'virtual:prismdeck/deck';
  readonly notes: 'virtual:prismdeck/notes';
  readonly theme: 'virtual:prismdeck/theme.css';
  readonly audience: 'virtual:prismdeck/audience';
  readonly presenter: 'virtual:prismdeck/presenter';
} = {
  deck: 'virtual:prismdeck/deck',
  notes: 'virtual:prismdeck/notes',
  theme: 'virtual:prismdeck/theme.css',
  audience: 'virtual:prismdeck/audience',
  presenter: 'virtual:prismdeck/presenter',
};

export type VirtualModule = keyof typeof VIRTUAL_IDS;

/** The prefix that marks a resolved id as virtual, so other plugins leave it alone. */
const RESOLVED_PREFIX = '\0';

/** The ids that `resolveId` returns for {@link VIRTUAL_IDS}. */
export const RESOLVED_IDS: Readonly<Record<VirtualModule, string>> = {
  deck: `${RESOLVED_PREFIX}${VIRTUAL_IDS.deck}`,
  notes: `${RESOLVED_PREFIX}${VIRTUAL_IDS.notes}`,
  theme: `${RESOLVED_PREFIX}${VIRTUAL_IDS.theme}`,
  audience: `${RESOLVED_PREFIX}${VIRTUAL_IDS.audience}`,
  presenter: `${RESOLVED_PREFIX}${VIRTUAL_IDS.presenter}`,
};

/** The URLs that the HTML entries load their entry modules from. */
export const PUBLIC_PATHS: {
  readonly audience: '/@prismdeck/audience';
  readonly presenter: '/@prismdeck/presenter';
} = {
  audience: '/@prismdeck/audience',
  presenter: '/@prismdeck/presenter',
};

const VIRTUAL_MODULES: readonly VirtualModule[] = [
  'deck',
  'notes',
  'theme',
  'audience',
  'presenter',
];

/** The virtual module that `id` names, by its virtual id or its public path, else `null`. */
export function virtualModuleOf(id: string): VirtualModule | null {
  if (id === PUBLIC_PATHS.audience) {
    return 'audience';
  }
  if (id === PUBLIC_PATHS.presenter) {
    return 'presenter';
  }
  return VIRTUAL_MODULES.find((name) => VIRTUAL_IDS[name] === id) ?? null;
}

/** The virtual module whose resolved id is `id`, else `null`. */
export function resolvedModuleOf(id: string): VirtualModule | null {
  return VIRTUAL_MODULES.find((name) => RESOLVED_IDS[name] === id) ?? null;
}
