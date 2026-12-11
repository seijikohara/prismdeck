/** The members of an `IntersectionObserverEntry` that the static display reads. */
type Entry = Pick<IntersectionObserverEntry, 'target' | 'isIntersecting'>;

/**
 * A stand-in for `IntersectionObserver`, which happy-dom does not drive: a test says which
 * observed element crosses the root, and the observer reports every observed element.
 */
export class FakeIntersectionObserver {
  /** The observer made last. */
  static latest: FakeIntersectionObserver | null = null;
  readonly options: IntersectionObserverInit | undefined;
  readonly #callback: (entries: readonly Entry[]) => void;
  readonly #targets = new Set<Element>();

  constructor(callback: (entries: readonly Entry[]) => void, options?: IntersectionObserverInit) {
    this.#callback = callback;
    this.options = options;
    FakeIntersectionObserver.latest = this;
  }

  observe(target: Element): void {
    this.#targets.add(target);
  }

  unobserve(target: Element): void {
    this.#targets.delete(target);
  }

  disconnect(): void {
    this.#targets.clear();
  }

  takeRecords(): Entry[] {
    return [];
  }

  /** Reports `element` as the only observed element that crosses the root, or none. */
  cross(element: Element | null): void {
    this.#callback(
      [...this.#targets].map((target) => ({ target, isIntersecting: target === element })),
    );
  }
}

/** Replaces `IntersectionObserver` with the fake; returns the observer made last. */
export function stubIntersectionObserver(): () => FakeIntersectionObserver {
  FakeIntersectionObserver.latest = null;
  vi.stubGlobal('IntersectionObserver', FakeIntersectionObserver);
  return () => {
    const observer = FakeIntersectionObserver.latest;
    if (observer === null) {
      throw new Error('no IntersectionObserver was made');
    }
    return observer;
  };
}
