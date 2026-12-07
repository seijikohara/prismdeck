/**
 * The studio that captures thumbnails (`thumbnails.ts`) through the stage backend: it uploads
 * a shelved slide into the backend's store, makes and frees the thumbnails' targets through
 * the backend's retirement, readied as card faces as they are made, and composes a card in a
 * frame of its own, faded across its bleed and with its mip chain filled.
 */
import type { Rgba, StageBackend } from '../backend.ts';
import type { ThumbnailStudio } from './thumbnails.ts';

/** What a thumbnail's target holds outside its card: nothing. */
const TRANSPARENT: Rgba = [0, 0, 0, 0];

/** The studio of `backend`. */
export function studioOf(backend: StageBackend): ThumbnailStudio {
  return {
    store: backend.store,
    upload(layer) {
      layer.uploadChanged(layer.drawables);
      const steps = new Set<number>();
      layer.steps.forEach((element, step) => {
        if (backend.store.snapshot(element) !== null) {
          steps.add(step);
        }
      });
      return steps;
    },
    createTarget(size) {
      const target = backend.createTarget(size, { mipmaps: true });
      // A move draws the thumbnail as a card's face: its group is made now, outside the move.
      backend.prepareCards([target]);
      return target;
    },
    deleteTarget(target) {
      backend.deleteTarget(target);
    },
    compose(target, frame, draw) {
      backend.frame((recorder) => {
        recorder.pass(target, { clear: TRANSPARENT }, draw);
        recorder.fadeBleed(target, frame);
        recorder.generateMips(target);
      });
    },
    release(layer) {
      layer.dispose();
    },
  };
}
