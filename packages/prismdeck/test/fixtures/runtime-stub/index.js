/**
 * A stand-in for `prismdeck/runtime` in the Vite plugin tests. Each mount function marks the
 * page body with the entry that called it.
 */

export function mountDeck() {
  document.body.setAttribute('data-mounted', 'audience');
  return {
    updateDeck() {
      document.body.setAttribute('data-mounted', 'audience-updated');
    },
    dispose() {
      document.body.removeAttribute('data-mounted');
    },
  };
}

export function mountPresenter() {
  document.body.setAttribute('data-mounted', 'presenter');
  return {
    dispose() {
      document.body.removeAttribute('data-mounted');
    },
  };
}
