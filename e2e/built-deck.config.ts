// The Vite configuration of the server of the built sample deck. `appType: 'mpa'` serves dist/
// as a static host does: a path without a file answers 404. The default, 'spa', answers every
// path with index.html.
export default { appType: 'mpa' } as const;
