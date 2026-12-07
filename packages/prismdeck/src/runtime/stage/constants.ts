/**
 * The fixed values of the stage: the fixed stage size, pixel ratios, timeouts, the
 * background, the space of cards, thumbnails, and the hit-test workaround.
 */

/** The CSS size of the fixed stage (`stage: 'fixed'`, `?stage=fixed`). */
export const FIXED_STAGE_SIZE: { readonly width: number; readonly height: number } = {
  width: 1920,
  height: 1080,
};
/** The `stage` value that lays the stage out at FIXED_STAGE_SIZE. */
export const FIXED_STAGE = 'fixed';
/** Canvases use at most this many backing-store px per CSS px. */
export const MAX_DEVICE_PIXEL_RATIO = 2;
/** Card targets during flights use at most this many texels per CSS px. */
export const TRANSITION_MAX_PIXEL_RATIO = 1.5;
/**
 * Visible time a lost device has to come back before the canvas mode switches to the static
 * display.
 */
export const CONTEXT_RESTORE_TIMEOUT_MS = 5000;
/** The brightest relative luminance the background draws. */
export const BACKGROUND_MAX_LUMINANCE = 0.02;
/** The background's resolution relative to the canvas. */
export const BACKGROUND_RESOLUTION_SCALE = 0.5;
/** Time the background takes to blend from one slide's accents to the next. */
export const BACKGROUND_ACCENT_MIX_MS = 1200;
/** The background's animation time in a still frame. */
export const BACKGROUND_STILL_TIME_MS = 6000;
/** Gap between two step cards of a slide, in stage heights. */
export const STEP_GAP = 0.25;
/** Distance of the CSS `perspective()` projection of the camera, in stage heights. */
export const DECK_PERSPECTIVE = 1.5;
/** Bleed around a card, in stage heights; its alpha fades to 0. */
export const CARD_BLEED = 0.12;
/** The box a card's thumbnail fits the stage into, in texels. */
export const THUMBNAIL_SIZE: { readonly width: number; readonly height: number } = {
  width: 960,
  height: 540,
};
/** The smallest box the thumbnails shrink to under the budget, in texels. */
export const THUMBNAIL_MIN_SIZE: { readonly width: number; readonly height: number } = {
  width: 240,
  height: 135,
};
/** GPU memory all thumbnails may take together, in bytes. */
export const THUMBNAIL_BUDGET_BYTES: number = 96 * 2 ** 20;
/** A card corner whose perspective w falls below this hides the card. */
export const CAMERA_NEAR_W = 0.1;
/**
 * The canvas attribute the stage changes right after each `updateElementGeometry()` call.
 * Chrome 158 keeps a stale per-point hit-test result until the DOM changes; the attribute
 * change discards it and does not fire `paint`.
 */
export const GEOMETRY_VERSION_ATTRIBUTE = 'data-geometry-version';
