/**
 * The viewer's variant choice, kept in `localStorage`. Storage can be missing or throw
 * (private browsing, blocked site data), so every access is guarded and falls back.
 */
import { VARIANTS, type Variant } from '../../deck-data.ts';

export const VARIANT_STORAGE_KEY = 'prismdeck:variant';

/** `globalThis.localStorage`, read inside the caller's guard because the accessor can throw. */
function pageStorage(): Storage | undefined {
  // The DOM types declare `localStorage` as always present; it is absent outside browsers.
  const storage: Storage | undefined = globalThis.localStorage;
  return storage;
}

/**
 * The storage of `view`. Each call reads `view.localStorage` inside the guards of
 * `loadVariant` and `saveVariant`, because the accessor can throw.
 */
export function storageOf(view: Window): Pick<Storage, 'getItem' | 'setItem'> {
  return {
    getItem: (key) => view.localStorage.getItem(key),
    setItem: (key, value) => {
      view.localStorage.setItem(key, value);
    },
  };
}

/** The variant that the variant key switches to from `variant`. */
export function otherVariant(variant: Variant): Variant {
  return VARIANTS.find((candidate) => candidate !== variant) ?? variant;
}

/** The stored variant, or `fallback` when the value is missing or unknown or storage fails. */
export function loadVariant(fallback: Variant, storage?: Pick<Storage, 'getItem'>): Variant {
  try {
    const stored = (storage ?? pageStorage())?.getItem(VARIANT_STORAGE_KEY);
    return VARIANTS.find((variant) => variant === stored) ?? fallback;
  } catch {
    return fallback;
  }
}

/** Stores `variant`; a missing or failing storage leaves the choice to the current page. */
export function saveVariant(variant: Variant, storage?: Pick<Storage, 'setItem'>): void {
  try {
    (storage ?? pageStorage())?.setItem(VARIANT_STORAGE_KEY, variant);
  } catch {
    // The page keeps the variant in memory; only the next visit loses it.
  }
}
