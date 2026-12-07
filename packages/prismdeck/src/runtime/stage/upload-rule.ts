/**
 * The upload rule of the element texture store: an element without a snapshot shows nothing
 * until its next one, and any other error is a bug, thrown so the stage fails over.
 *
 * Chrome 158 throws `InvalidStateError` "No cached paint record for element." from both
 * `getElementImageDefaultSize()` and `drawElementImageToTexture()` for an element without a
 * snapshot: before its first `paint`, and while it is painted with `visibility: hidden` or
 * `display: none`. An element without the `drawable` attribute throws `InvalidStateError`
 * from `getElementImageDefaultSize()` and `TypeError` from `drawElementImageToTexture()`.
 */
import { DRAWABLE } from '../detect.ts';

/**
 * Whether `error`, thrown while the snapshot of `element` was measured or copied, means the
 * element has no snapshot yet. The check reads the `drawable` attribute rather than the
 * message, which Chrome may reword.
 */
export function noSnapshotYet(element: Element, error: unknown): boolean {
  return (
    error instanceof DOMException &&
    error.name === 'InvalidStateError' &&
    element.hasAttribute(DRAWABLE)
  );
}
