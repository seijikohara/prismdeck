// The Vite configuration of the server of the built sample deck. `appType: 'mpa'` serves dist/
// as a static host does: a path without a file answers 404. The default, 'spa', answers every
// path with index.html. `base` serves dist/ under a sub-path, as a project site of a static
// host does, so the tests check the URLs that the build with `base: './'` emits.
import type { UserConfig } from 'vite';

/** The sub-path that the server of the built sample deck serves dist/ under. */
export const BUILT_DECK_BASE = '/sub/';

const config: UserConfig = { appType: 'mpa', base: BUILT_DECK_BASE };

export default config;
