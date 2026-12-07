import {
  loadVariant,
  saveVariant,
  VARIANT_STORAGE_KEY,
} from '../../../src/runtime/deck/settings.ts';

function memoryStorage(initial: Record<string, string> = {}) {
  const items = new Map(Object.entries(initial));
  return {
    items,
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => {
      items.set(key, value);
    },
  };
}

const throwing = {
  getItem: (): string | null => {
    throw new DOMException('blocked', 'SecurityError');
  },
  setItem: (): void => {
    throw new DOMException('full', 'QuotaExceededError');
  },
};

test('stores the variant under prismdeck:variant', () => {
  expect(VARIANT_STORAGE_KEY).toBe('prismdeck:variant');
  const storage = memoryStorage();
  saveVariant('monolith', storage);
  expect(storage.items.get('prismdeck:variant')).toBe('monolith');
  expect(loadVariant('keynote', storage)).toBe('monolith');
});

test('falls back on a missing stored value and on an unknown stored value', () => {
  expect(loadVariant('monolith', memoryStorage())).toBe('monolith');
  expect(loadVariant('keynote', memoryStorage({ [VARIANT_STORAGE_KEY]: 'poster' }))).toBe(
    'keynote',
  );
});

test('falls back on a throwing storage and ignores a failing write', () => {
  expect(loadVariant('monolith', throwing)).toBe('monolith');
  expect(() => saveVariant('keynote', throwing)).not.toThrow();
});

test('falls back when the page has no storage or its accessor throws', () => {
  try {
    vi.stubGlobal('localStorage', undefined);
    expect(loadVariant('monolith')).toBe('monolith');
    expect(() => saveVariant('keynote')).not.toThrow();

    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      get: () => {
        throw new DOMException('denied', 'SecurityError');
      },
    });
    expect(loadVariant('keynote')).toBe('keynote');
    expect(() => saveVariant('monolith')).not.toThrow();
  } finally {
    vi.unstubAllGlobals();
  }
});

test('reads the page storage when no storage is passed', () => {
  const storage = memoryStorage({ [VARIANT_STORAGE_KEY]: 'monolith' });
  try {
    vi.stubGlobal('localStorage', storage);
    expect(loadVariant('keynote')).toBe('monolith');
    saveVariant('keynote');
    expect(storage.items.get(VARIANT_STORAGE_KEY)).toBe('keynote');
  } finally {
    vi.unstubAllGlobals();
  }
});
