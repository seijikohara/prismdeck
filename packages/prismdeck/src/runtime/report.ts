/** Hands `error` to the page's error reporting without stopping the caller. */
export function report(error: unknown): void {
  // The DOM types declare `reportError` as always present; Node.js lacks it.
  const reportError: ((error: unknown) => void) | undefined = globalThis.reportError;
  if (reportError === undefined) {
    queueMicrotask(() => {
      throw error;
    });
    return;
  }
  reportError(error);
}
