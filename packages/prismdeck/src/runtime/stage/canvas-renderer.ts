/**
 * The renderer of the canvas mode. The slide DOM lives inside `<canvas content="drawable">`
 * (HTML in Canvas): the browser lays it out and snapshots its drawable elements, and the
 * WebGPU stage backend (`webgpu/backend.ts`) composes each frame from those snapshots. This
 * module decides what each frame draws and in which order; the backend decides how.
 *
 * A frame at rest draws, in order: the background (into a half-resolution target, scaled up
 * onto the canvas), the hero effect of a hero card (the keynote slab or the monolith glyph),
 * and the page layer (the snapshot of the step shown). Snapshots are copied into textures on
 * `paint` events only; frames animate uniforms alone. After each upload of the slide shown,
 * its steps' hit-test geometry is set and the canvas attribute `data-geometry-version` bumped,
 * which discards the stale per-point hit-test results Chrome 158 keeps. A new slide shows
 * once every drawable of it has been painted and uploaded; the first slide also waits for the
 * web fonts, then requests paints until one reports no changed element. Once the first slide
 * shows, the font subsets of every character of the deck load, then thumbnails are captured,
 * once the backend has built the cards' pipelines too. Those build after the first slide
 * shows, and a move or the overview asked for meanwhile waits for them.
 *
 * A frame reuses what it hands on: the lists of its cards, thumbnails and draws, refilled
 * frame after frame into records they keep and sorted in place; the cards' views, written into
 * the camera's storage; the poses of a move's camera and of a turning card, the background's
 * blended colors, the frames of the hero effects and the eased pointer, written in place; and
 * bound callbacks for its passes. So the code of a frame at rest, during a move and in the
 * overview makes no object. A move keeps the colors it starts from in a block of its own, made
 * as it starts. What an allocation profile of a frame still shows comes from the platform (the
 * objects WebGPU returns for a frame's encoders, passes and views, the GPU timer's readback,
 * `webgpu/timer.ts`) and from V8, which boxes a number passed to or returned from a function it
 * does not inline into a new heap number.
 *
 * Every step card of every slide stands in one 3D space (`space/arrangement.ts`), and a change
 * of view moves the camera from one card to the other (`space/flight-controller.ts`): within a
 * slide `step-descend`, a change of variant `card-flip`, into an `end` slide `grand-tour`,
 * otherwise a page move picked from a slide's `effect`: the later slide's for → and ← between
 * adjacent slides, the destination slide's for a jump (`moveForStep`, `pickPage`).
 * `particles` flies the camera on the `swoop` arc and draws the particles effect
 * (`effects/matter/`): as the move starts, both live cards are composed and the effect is
 * prepared on them (`StageBackend.effects`); each frame records the effect's simulation and
 * layer (`FrameRecorder.effect`) and draws the cards among the layer by depth
 * (`PassRecorder.effect`), the live cards hiding the cells that are in flight and fading those
 * that no particle carries. A particles move whose effect cannot draw yet flies the plain
 * `swoop` arc, and one whose card targets change size (a new device pixel ratio) ends at once
 * on its destination. The six screen-space transitions
 * (`effects/transitions/transition.ts`) hold the camera on the card it leaves: each frame
 * draws the view left and the view moved to, each over the live background, into two targets
 * of `transitionFrameSize`, and the backend's transition pass mixes them onto the canvas; the
 * camera cuts to the destination as the move ends. A screen-space move whose pipeline is not
 * built yet as it starts flies the `swoop` arc instead. A move starts once the slide it moves
 * to has been painted, uploaded and its web fonts have settled, in a task after the frame that
 * follows that paint, so no frame of it uploads anything. During a move that flies the camera,
 * and in the overview, the frame draws the background in the colors on the way, then every
 * card back to front: the live cards from card targets composed from their slides, the others
 * from thumbnails (`space/thumbnails.ts`). The overview (`O`) flies out to the deck's overview
 * camera with `overview-enter` and back in with `overview-leave`; pointer input, presses and
 * hovers alike, does not reach the slide during a move and in the overview, while the
 * background still follows the pointer.
 *
 * A move ends at once on its destination when the document hides, the device is lost, the
 * stage changes its CSS size or the renderer is disposed. A lost device pauses drawing until
 * the backend is restored; `fail` hands over to the static display when it is not restored
 * within CONTEXT_RESTORE_TIMEOUT_MS of visible time, when the backend reports an error, when a
 * frame or a `paint` handler throws, or, with a FallbackRequested, when the viewport is smaller
 * than the canvas mode supports.
 *
 * The canvas carries `data-transition` (the running move) while a move runs,
 * `data-last-transition` (the move started last), `data-geometry-version` and
 * `data-thumbnails`.
 */
import type { BackgroundId, DeckData, PageMoveId, SlideData } from '../../deck-data.ts';
import {
  FIXED_MOVE_DURATION_MS,
  type FixedMoveId,
  PAGE_MOVE_DURATION_MS,
  isPageMoveId,
  moveForStep,
} from '../deck/moves.ts';
import type { DevParams } from '../deck/params.ts';
import { createPicker, initialSeed, mulberry32 } from '../deck/picker.ts';
import type { Position } from '../deck/position.ts';
import { CANVAS_MODE_MIN_HEIGHT, CANVAS_MODE_MIN_WIDTH, DRAWABLE } from '../detect.ts';
import { deckCharacters, prefetchFonts } from '../dom/fonts.ts';
import {
  type ScreenTransitionId,
  type SideColor,
  type SideColors,
  TRANSITION_UNIFORM_FLOATS,
  isScreenTransitionId,
  transitionUniforms,
} from '../effects/transitions/transition.ts';
import { toneWeight } from '../effects/matter/schedule.ts';
import { report } from '../report.ts';
import {
  type AccentUniforms,
  accentUniforms,
  accentUniformsBlock,
  mixAccentUniforms,
} from './accent-uniforms.ts';
import type {
  Box,
  CssSize,
  EffectState,
  FrameRecorder,
  PassRecorder,
  Rgba,
  StageBackend,
  Target,
  UvMax,
} from './backend.ts';
import {
  BackgroundMotion,
  CENTER,
  type MutablePointer,
  type PointerPosition,
  backgroundBufferSize,
  followPointer,
} from './background-motion.ts';
import { resolveBackground } from './background-variant.ts';
import {
  BACKGROUND_STILL_TIME_MS,
  CONTEXT_RESTORE_TIMEOUT_MS,
  FIXED_STAGE,
  FIXED_STAGE_SIZE,
  GEOMETRY_VERSION_ATTRIBUTE,
  MAX_DEVICE_PIXEL_RATIO,
} from './constants.ts';
import { FallbackRequested } from './failover-renderer.ts';
import {
  type EffectColors,
  type MutableSlabPose,
  type SlabPose,
  neonFlicker,
  slabPose,
} from './hero-effects.ts';
import { PageLayer } from './page-layer.ts';
import { type DeckSpace, arrange } from './space/arrangement.ts';
import {
  type CardDraw,
  type CardFrame,
  CardList,
  type CardTargetPair,
  CardTargets,
  type DeckCamera,
  DrawList,
  type LiveFaces,
  type LiveGradients,
  type LivePoses,
  appendCardDraws,
  cardFrame,
  deckCamera,
  deckCameraStorage,
  liveCards,
  otherCardsOpacity,
  overviewLiveCard,
  slideGradient,
  sortByDepth,
  turnedCard,
} from './space/card-pass.ts';
import {
  FlightController,
  type FlightFrame,
  type PageMovePick,
  transitionFrameSize,
} from './space/flight-controller.ts';
import {
  cameraAtInto,
  cardFacesStorage,
  cardFlipFacesInto,
  drawsOtherCards,
  smootherstep,
} from './space/flights.ts';
import { type Pose, mutablePose } from './space/math.ts';
import { studioOf } from './space/studio.ts';
import {
  type CardComposer,
  ThumbnailList,
  type ThumbnailStudio,
  Thumbnails,
  thumbnailCards,
  thumbnailDraws,
  thumbnailFrame,
} from './space/thumbnails.ts';
import type { TexelSize } from './texels.ts';
import type {
  CanvasRendererArgs,
  CanvasRendererFactory,
  Renderer,
  TransitionKind,
  ViewState,
} from './types.ts';
import { createWebgpuBackend } from './webgpu/backend.ts';

/** Where the fixed stage lands in the viewport: its scale and its top-left corner, in CSS px. */
export interface FixedStageFit {
  readonly scale: number;
  readonly x: number;
  readonly y: number;
}

/**
 * The backing store of a canvas of `css` CSS px whose content box covers
 * `devicePixelContentBox` device pixels (null where the browser does not report it): one texel
 * per device pixel up to MAX_DEVICE_PIXEL_RATIO per CSS px, fewer beyond it.
 */
export function backingStoreSize(
  css: CssSize,
  devicePixelContentBox: TexelSize | null,
  dpr: number,
): TexelSize {
  const ratio = dpr > 0 ? dpr : 1;
  const capped = Math.min(ratio, MAX_DEVICE_PIXEL_RATIO);
  if (devicePixelContentBox !== null) {
    const scale = capped / ratio;
    return {
      width: Math.max(1, Math.round(devicePixelContentBox.width * scale)),
      height: Math.max(1, Math.round(devicePixelContentBox.height * scale)),
    };
  }
  return {
    width: Math.max(1, Math.round(css.width * capped)),
    height: Math.max(1, Math.round(css.height * capped)),
  };
}

/**
 * Lays `canvas` out as the fixed stage in `viewport`: FIXED_STAGE_SIZE CSS px, scaled to fit
 * and centered, the rest of the viewport left to the page's background. Returns where it lands.
 */
export function layOutFixedStage(canvas: HTMLElement, viewport: CssSize): FixedStageFit {
  const scale = Math.max(
    0,
    Math.min(viewport.width / FIXED_STAGE_SIZE.width, viewport.height / FIXED_STAGE_SIZE.height),
  );
  const x = (viewport.width - FIXED_STAGE_SIZE.width * scale) / 2;
  const y = (viewport.height - FIXED_STAGE_SIZE.height * scale) / 2;
  Object.assign(canvas.style, {
    width: `${FIXED_STAGE_SIZE.width}px`,
    height: `${FIXED_STAGE_SIZE.height}px`,
    transformOrigin: '0 0',
    transform: `translate(${x}px, ${y}px) scale(${scale})`,
  });
  return { scale, x, y };
}

/** Any move the camera can make. */
type MoveId = PageMoveId | FixedMoveId;

const CANVAS_CLASS = 'stage-canvas';
/** The canvas attribute that makes its drawable descendants drawable (HTML in Canvas). */
const CONTENT_ATTRIBUTE = 'content';
/** The running move, on the canvas while a move runs. */
const TRANSITION_ATTRIBUTE = 'data-transition';
/** The move started last. */
const LAST_TRANSITION_ATTRIBUTE = 'data-last-transition';
/** The frame unit of a step card, a registered length (`tokens.css`). */
const FRAME_UNIT_PROPERTY = '--u';

const SMALL_VIEWPORT_REASON = `The viewport is smaller than ${CANVAS_MODE_MIN_WIDTH}×${CANVAS_MODE_MIN_HEIGHT} CSS px, the smallest the canvas mode supports`;
const NO_ADAPTER_MESSAGE = 'No WebGPU adapter is available for the stage';
const NOT_RESTORED_MESSAGE = 'The WebGPU device of the stage was lost and no new device came';
const RESTORE_TIMEOUT_MESSAGE = `The WebGPU device of the stage was lost and not restored within ${CONTEXT_RESTORE_TIMEOUT_MS} ms`;

/** Longest wait for a new slide's first paint; afterwards it shows as far as it is uploaded. */
const FIRST_PAINT_TIMEOUT_MS = 1500;
/** Longest wait for the paint of a requested frame; afterwards the waiter goes on without it. */
const NEXT_FRAME_TIMEOUT_MS = 1500;
/** Longest wait for the web fonts and their repaints before the first slide shows. */
const FIRST_REVEAL_FONTS_TIMEOUT_MS = 2500;
/** Longest wait for web fonts still loading before a move starts. */
const TRANSITION_FONTS_TIMEOUT_MS = 1000;
/**
 * Longest wait of a move or the overview for the cards' pipelines, which build after the first
 * slide shows; afterwards it goes on, and its cards draw once they are built.
 */
const CARD_PIPELINES_TIMEOUT_MS = 5000;
/** Time constant of the slab's turn toward the pointer: faster than the background's parallax. */
const SLAB_POINTER_SMOOTHING_MS = 260;
/**
 * Share of a move after which the glyph of the slide flown to flickers on, in the move's own
 * time: it lights up as its card comes near and is fully lit before the camera lands.
 */
const GLYPH_IGNITION_SHARE = 0.4;
/** The brightness of a glyph that has finished its entry flicker. */
const FULL_GLYPH_LEVEL = 1;
/** The step card that carries the hero effect. */
const HERO_STEP = 0;
/**
 * The page move whose camera flies the swoop arc: `particles`, and a screen-space move whose
 * transition cannot draw yet.
 */
const SWOOP_MOVE: PageMoveId = 'particles';
/** The energy of a card at rest: no glow, no back plate. */
const REST_ENERGY = 0;
/** The opacity of every card in the overview at rest. */
const OVERVIEW_OPACITY = 1;

/**
 * Pointer input that does not reach the slide during a move and in the overview: presses,
 * clicks, and the moves, hovers, enters and leaves that would change the cursor and the hover
 * state of a slide that is not on the screen. The canvas listens in the capture phase, which
 * also receives the enter and leave events that do not bubble.
 */
const HELD_BACK_EVENTS: readonly string[] = [
  'pointerdown',
  'pointerup',
  'mousedown',
  'mouseup',
  'click',
  'auxclick',
  'dblclick',
  'contextmenu',
  'pointermove',
  'pointerover',
  'mouseover',
  'mousemove',
  'pointerenter',
  'mouseenter',
  'pointerout',
  'mouseout',
  'pointerleave',
  'mouseleave',
];

/**
 * The window's pointer listener, which the background follows. It listens in the capture
 * phase, which reaches the window before the canvas holds a move back, so the background
 * follows the pointer during a move and in the overview too.
 */
const POINTER_LISTENER: AddEventListenerOptions = { capture: true, passive: true };

const OPAQUE_BLACK: Rgba = [0, 0, 0, 1];
const TRANSPARENT: Rgba = [0, 0, 0, 0];
const CLEAR_BLACK = { clear: OPAQUE_BLACK } as const;
const CLEAR_TRANSPARENT = { clear: TRANSPARENT } as const;
/** A texture read in full. */
const FULL_UV: UvMax = { u: 1, v: 1 };
/**
 * Chrome 158 lays every child of the stage canvas out at the canvas's top-left corner, the
 * slide shown and a slide being prepared alike, so a slide's steps map to the canvas unmoved
 * and a step's snapshot covers the stage from its corner.
 */
const GEOMETRY_OPTIONS: UpdateElementGeometryOptions = {
  canvasTransform: { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 },
};

/** How the slab turns and shines: toward a pointer, at an animation time. */
interface Look {
  readonly pointer: PointerPosition;
  readonly timeMs: number;
}

/** The look of a still frame, which thumbnails are composed in whenever they are taken. */
const STILL_LOOK: Look = { pointer: CENTER, timeMs: BACKGROUND_STILL_TIME_MS };

/** Where a slide's hero element is laid out, in canvas CSS px, and the frame unit u. */
interface HeroBox {
  readonly box: Box;
  readonly unitPx: number;
}

/** A slide in the stage canvas. */
interface StageSlide {
  readonly layer: PageLayer;
  /** The slide gradient its card glows with (slideGradient). */
  readonly gradient: EffectColors;
  /** Its hero element's box, measured after layout; null without a hero or before a measure. */
  hero: HeroBox | null;
  /** The drawables a `paint` event has reported. */
  readonly painted: Set<Element>;
  /** Resolves once every drawable has been painted, or the slide was dropped. */
  readonly ready: Promise<void>;
  readonly markReady: () => void;
}

/** One end of a move: a step card of a slide, where it stands. */
interface MoveEnd {
  readonly slide: StageSlide;
  readonly step: number;
  readonly pose: Pose;
}

/** A page move drawn in screen space: its transition, its two views and its sides' colors. */
interface ScreenMove {
  readonly id: ScreenTransitionId;
  /** The targets the view left (`from`) and the view moved to (`to`) are drawn into. */
  readonly views: CardTargetPair;
  readonly colors: SideColors;
}

/** A move that runs: what its frames draw, while FlightController keeps its clock. */
interface RunningMove {
  readonly id: MoveId;
  /**
   * The move whose camera path the camera flies: `id`, or SWOOP_MOVE for a page move that
   * flies the camera rather than draw a transition in screen space.
   */
  readonly camera: MoveId;
  /** The transition the move draws in screen space; null for a move that flies the camera. */
  readonly screen: ScreenMove | null;
  /** Whether the move draws the particles effect, prepared as it started. */
  readonly effect: boolean;
  /** The card left; null for a move out of the overview. */
  readonly from: MoveEnd | null;
  /** The card flown to; null for a move into the overview. */
  readonly to: MoveEnd | null;
  readonly fromPose: Pose;
  readonly toPose: Pose;
  /** The poses and the gradients of both live cards of a move between cards; null otherwise. */
  readonly livePoses: LivePoses | null;
  readonly liveGradients: LiveGradients | null;
  readonly seed: number;
  /** The deck's overview camera as the move started. */
  readonly overview: Pose;
  readonly durationMs: number;
  /** The background's colors at both ends of a move to another slide; null otherwise. */
  readonly accents: { readonly from: AccentUniforms; readonly to: AccentUniforms } | null;
  /** The target the card left was composed into; composed again when it changes. */
  fromComposed: Target | null;
  readonly resolve: () => void;
}

function noop(): void {}

function pixels(value: string): number {
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function moveDurationMs(move: MoveId): number {
  return isPageMoveId(move) ? PAGE_MOVE_DURATION_MS[move] : FIXED_MOVE_DURATION_MS[move];
}

/**
 * The move whose camera path `move` flies when it flies the camera: every page move flies the
 * swoop arc of SWOOP_MOVE, a screen-space move only while its transition cannot draw.
 */
function cameraMoveOf(move: MoveId): MoveId {
  return isPageMoveId(move) ? SWOOP_MOVE : move;
}

/** The colors a side of a transition glows with: its slide gradient and spectrum flag. */
function sideColorOf(slide: {
  readonly gradient: EffectColors;
  readonly layer: PageLayer;
}): SideColor {
  return { a: slide.gradient.a, b: slide.gradient.b, spectrum: slide.layer.slide.spectrum };
}

/** The brightness of the glyph flown to at progress `t` of a move of `durationMs`. */
function ignitionLevel(t: number, durationMs: number): number {
  return neonFlicker((t - GLYPH_IGNITION_SHARE) * durationMs);
}

/**
 * The box of the hero element of `layer` in canvas CSS px, and the frame unit, or null without
 * a hero. Measured from the hero's parent, which is not drawable, and the used values of their
 * styles: the keynote slab frame is centered in the content box of its stage and the monolith
 * glyph is positioned in its decor layer. Reads layout, so the stage measures in `paint`
 * events and as a slide comes in, never in a frame. A canvas scaled by a CSS transform (the
 * fixed stage) scales its descendants' client rects alike.
 */
function measureHero(layer: PageLayer, canvas: HTMLCanvasElement, css: CssSize): HeroBox | null {
  const hero = layer.hero;
  const parent = hero?.parentElement ?? null;
  const step = layer.steps[HERO_STEP];
  const view = canvas.ownerDocument.defaultView;
  if (hero === null || parent === null || step === undefined || view === null) {
    return null;
  }
  const origin = canvas.getBoundingClientRect();
  const scale = origin.width > 0 && css.width > 0 ? origin.width / css.width : 1;
  const area = parent.getBoundingClientRect();
  const x = (area.left - origin.left) / scale;
  const y = (area.top - origin.top) / scale;
  const style = view.getComputedStyle(hero);
  const width = pixels(style.width);
  const height = pixels(style.height);
  const unitPx = pixels(view.getComputedStyle(step).getPropertyValue(FRAME_UNIT_PROPERTY));
  if (layer.variant === 'keynote') {
    const stage = view.getComputedStyle(parent);
    const left = pixels(stage.paddingLeft);
    const content = area.width / scale - left - pixels(stage.paddingRight);
    return {
      box: { x: x + left + (content - width) / 2, y: y + pixels(stage.paddingTop), width, height },
      unitPx,
    };
  }
  return {
    box: { x: x + pixels(style.left), y: y + pixels(style.top), width, height },
    unitPx,
  };
}

/**
 * Writes into `out` the pointer's offset from the stage's center, −1..1 per axis, which lights
 * the slab's rim.
 */
function writeLight(pointer: PointerPosition, out: MutablePointer): void {
  out.x = (pointer.x - CENTER.x) / CENTER.x;
  out.y = (pointer.y - CENTER.y) / CENTER.y;
}

/** A box that a frame writes in place. */
interface MutableBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** `box` moved by (`dx`, `dy`): `box` itself when it does not move, else written into `out`. */
function moved(box: Box, dx: number, dy: number, out: MutableBox): Box {
  if (dx === 0 && dy === 0) {
    return box;
  }
  out.x = box.x + dx;
  out.y = box.y + dy;
  out.width = box.width;
  out.height = box.height;
  return out;
}

/** A step card of the deck, which a frame writes in place. */
interface MutablePosition {
  slide: number;
  step: number;
}

/** Writes step `step` of slide `slide` into `out`, and returns it. */
function livePosition(out: MutablePosition, slide: number, step: number): MutablePosition {
  out.slide = slide;
  out.step = step;
  return out;
}

/** How a move is going, which a frame writes in place (FlightState). */
interface MutableFlightState {
  travel: number;
  energy: number;
}

/** A frame of the keynote slab, which a draw writes in place (SlabFrame). */
interface MutableSlabFrame {
  element: Element;
  box: Box;
  unitPx: number;
  readonly pose: SlabPose;
  readonly light: PointerPosition;
  colors: EffectColors;
  timeMs: number;
  canvas: CssSize;
}

/** A frame of the monolith glyph, which a draw writes in place (GlyphFrame). */
interface MutableGlyphFrame {
  element: Element;
  box: Box;
  unitPx: number;
  colors: EffectColors;
  level: number;
  canvas: CssSize;
}

/** Creates the canvas renderer; `mountDeck` uses it for the canvas mode by default. */
export const createCanvasRenderer: CanvasRendererFactory = (args) => new CanvasRenderer(args);

export class CanvasRenderer implements Renderer {
  readonly mode = 'canvas';
  readonly #root: HTMLElement;
  readonly #view: Window;
  readonly #params: DevParams;
  readonly #reportFailure: (error: unknown) => void;
  readonly #flights: FlightController;
  readonly #background = new BackgroundMotion();
  /**
   * The seed of the page load: `?seed=`, else the deck's `seed`, else a random value. A deck
   * update keeps it, so `background: random` keeps its pick.
   */
  readonly #seed: number;
  /** The seeded source of the page moves' picks and seeds, which a new picker continues. */
  readonly #random: () => number;
  /**
   * The background the backend draws, decided before the backend is made and again by a deck
   * update; the backend keeps it when it restores a lost device.
   */
  #backgroundId: BackgroundId;
  readonly #cardTargets = new CardTargets();
  /** The targets of a screen-space move's two views, read at one texel per pixel. */
  readonly #viewTargets = new CardTargets({ mipmaps: false, faces: false });
  /** The storage every frame's camera is made on. */
  readonly #cameraStorage = deckCameraStorage();
  #deck: DeckData;
  /** The gradient of each slide of the deck (slideGradient). */
  #gradients: readonly EffectColors[];
  #thumbnails: Thumbnails;
  #canvas: HTMLCanvasElement | null = null;
  #backend: StageBackend | null = null;
  #studio: ThumbnailStudio | null = null;
  #observer: ResizeObserver | null = null;
  /** The stage's CSS size, and the box that covers it. */
  #css: CssSize = { width: 0, height: 0 };
  #stageBox: Box = { x: 0, y: 0, width: 0, height: 0 };
  /** The canvas's backing store. */
  #backing: TexelSize = { width: 0, height: 0 };
  /**
   * The deck's cards, the live cards' layout and the thumbnails' quad on the stage as it is
   * now; null until asked for after a change of size.
   */
  #space: DeckSpace | null = null;
  #cardFrame: CardFrame | null = null;
  #thumbnailBox: Box | null = null;
  /** The background's half-resolution target. */
  #backgroundTarget: Target | null = null;
  /** The size the background's target has to have, written frame by frame. */
  readonly #backgroundSize = { width: 0, height: 0 };
  #current: StageSlide | null = null;
  /** A slide being prepared: in the canvas, not shown until it has been painted. */
  #incoming: StageSlide | null = null;
  #move: RunningMove | null = null;
  /** The running move's latest frame; null before its first. */
  #sample: FlightFrame | null = null;
  /** Whether the camera rests at the overview. */
  #overview = false;
  /** The card target that holds the current card for the overview at rest; null when stale. */
  #overviewCard: Target | null = null;
  #paintWaiters: (() => void)[] = [];
  /** Waits in progress (#waitFor), ended early when the stage stops. */
  readonly #waits = new Set<() => void>();
  /** How many of the stage's drawables the latest `paint` event reported as changed. */
  #lastPaintChanges = 0;
  /** Whether a slide has shown; the first one waits for the web fonts. */
  #revealed = false;
  /**
   * The generation of the font prefetch. It advances when a prefetch starts and when a deck
   * update schedules one, and stays 0 until the first prefetch starts: only a prefetch of the
   * latest generation lets the thumbnails be captured once it ends.
   */
  #fontPrefetches = 0;
  /** Upload every drawable on the next `paint` (the backing store changed, a device came back). */
  #uploadAll = false;
  #geometryVersion = 0;
  #frame = 0;
  /** Whether an animation frame is being handled: it draws once it has advanced. */
  #inFrame = false;
  /** The time of the frame being drawn. */
  #frameNow = 0;
  /** What the canvas pass of the frame being recorded draws: its background, cards, glyph level. */
  #frameBackground: Target | null = null;
  #frameCards: readonly CardDraw[] | null = null;
  /** The tone weight of the effect layer the canvas pass draws its cards among; null without. */
  #frameTone: number | null = null;
  #frameGlyphLevel = FULL_GLYPH_LEVEL;
  #frameAccent: AccentUniforms | null = null;
  /** The accent a move's frame mixes its ends into, written again each frame. */
  readonly #moveAccent = accentUniformsBlock();
  /** The accent a frame reads from the background's blend (accentAt), written again each frame. */
  readonly #blendAccent = accentUniformsBlock();
  /** The end of a screen-space move whose view the pass being recorded draws. */
  #frameView: MoveEnd | null = null;
  /** The transition the canvas pass of a screen-space move draws, and its uniform block. */
  #frameTransition: ScreenTransitionId | null = null;
  #frameTransitionUniforms: Float32Array | null = null;
  /** The block every frame of a screen-space move writes its uniforms into. */
  readonly #transitionUniformBlock = new Float32Array(TRANSITION_UNIFORM_FLOATS);
  /** The eased pointer the slab turns toward, written in place frame by frame. */
  readonly #slabPointer: MutablePointer = { x: CENTER.x, y: CENTER.y };
  /** The slab's pose and light, and the frames of the hero effects, written draw after draw. */
  readonly #slabPose: MutableSlabPose = { x: 0, y: 0 };
  readonly #slabLight: MutablePointer = { x: 0, y: 0 };
  #slabFrame: MutableSlabFrame | null = null;
  #glyphFrame: MutableGlyphFrame | null = null;
  /** The hero's box and the stage rectangle moved by a card target's bleed (#drawSlide). */
  readonly #movedHero: MutableBox = { x: 0, y: 0, width: 0, height: 0 };
  readonly #movedStage: MutableBox = { x: 0, y: 0, width: 0, height: 0 };
  /**
   * The cards of the frame being recorded, its draws back to front, the thumbnails it draws and
   * the live cards it leaves out of them: lists refilled frame after frame, the first three
   * into records they keep.
   */
  readonly #cardList = new CardList();
  readonly #drawList = new DrawList();
  readonly #thumbnailList = new ThumbnailList();
  readonly #liveList: MutablePosition[] = [];
  readonly #liveFrom: MutablePosition = { slide: 0, step: 0 };
  readonly #liveTo: MutablePosition = { slide: 0, step: 0 };
  /** How the running move is going, written frame by frame. */
  readonly #flightState: MutableFlightState = { travel: 0, energy: 0 };
  /** The poses of a card flip's two pages (cardFlipFacesInto), written frame by frame. */
  readonly #flipFaces = cardFacesStorage();
  /**
   * The camera of a screen-space move that flies the swoop arc (#cameraPose), written frame by
   * frame.
   */
  readonly #swoopCamera = mutablePose();
  /** The faces of the live cards' targets `#facesTargets`, made again for other targets. */
  #faces: LiveFaces | null = null;
  #facesTargets: CardTargetPair | null = null;
  /** The card #drawComposedCard composes, the layout of its target and its glyph's level. */
  #composeEnd: MoveEnd | null = null;
  #composeFrame: CardFrame | null = null;
  #composeGlyphLevel = FULL_GLYPH_LEVEL;
  /** When the current slide showed; its glyph flickers on from then. */
  #presentedAtMs = 0;
  #lost = false;
  #restoreTimer = 0;
  /** Visible time left for a lost device to come back; null while the device works. */
  #restoreRemainingMs: number | null = null;
  #restoreDeadlineMs = 0;
  #failed = false;
  #disposed = false;

  /** Calls `args.fail` with a FallbackRequested at once when the viewport is too small. */
  constructor(args: CanvasRendererArgs) {
    this.#root = args.root;
    this.#view = args.view;
    this.#params = args.params;
    this.#reportFailure = args.fail;
    this.#deck = args.deck;
    this.#gradients = args.deck.slides.map(slideGradient);
    this.#seed = args.params.seed ?? initialSeed(args.deck.settings, args.view.crypto);
    this.#random = mulberry32(this.#seed);
    this.#backgroundId = this.#backgroundOf(args.deck);
    this.#flights = new FlightController({
      picker: createPicker(args.deck.settings.effects, this.#random),
      random: this.#random,
      params: args.params,
      overview: () => this.#deckSpace().overview,
    });
    this.#flights.onEnd(this.#takeOver);
    this.#thumbnails = this.#createThumbnails();
    if (this.#viewportTooSmall()) {
      this.#fail(new FallbackRequested(SMALL_VIEWPORT_REASON));
    }
  }

  /**
   * Puts the stage canvas into the root, makes the backend and shows `view` once its slide
   * has been painted and uploaded and the web fonts are ready. Rejects without an adapter, or
   * when a pipeline of the still frame fails to build.
   */
  async mount(view: ViewState): Promise<void> {
    if (this.#failed || this.#disposed) {
      return;
    }
    const canvas = this.#mountCanvas();
    const backend = await createWebgpuBackend(canvas, {
      background: this.#backgroundId,
      cards: this.#thumbnails.total,
      onLost: this.#onLost,
      onError: this.#onBackendError,
    });
    if (this.#disposed || this.#failed) {
      // Replaced while the backend was made: nothing waits for its still frame.
      backend?.ready.catch(noop);
      backend?.dispose();
      return;
    }
    if (backend === null) {
      throw new Error(NO_ADAPTER_MESSAGE);
    }
    this.#start(canvas, backend);
    await backend.ready;
    if (!this.#disposed && !this.#failed) {
      await this.#present(view);
    }
  }

  /**
   * Moves to `view`: the move follows from the views (a variant change that a page change
   * replaced moves to the other slide), and a `jump` takes the destination slide's effect
   * between adjacent slides too (`moveForStep`). Resolves once `view` shows at rest. Shows it
   * at once when the stage cannot animate. Waits first while the cards' pipelines still build
   * after the first slide showed (#cardsBuilt).
   */
  async show(view: ViewState, kind: TransitionKind): Promise<void> {
    if (this.#awaitsCards()) {
      await this.#cardsBuilt();
    }
    this.#flights.finish();
    if (this.#overview) {
      await this.setOverview(false, view);
      return;
    }
    const current = this.#current;
    if (current === null || !this.#canAnimate()) {
      await this.#present(view);
      return;
    }
    if (this.#holds(current, view)) {
      this.#cancelIncoming();
      if (current.layer.step === view.step) {
        this.#thumbnails.wake();
        return;
      }
      await this.#fly(
        'step-descend',
        this.#end(current, current.layer.step),
        this.#end(current, view.step),
      );
      return;
    }
    const incoming = await this.#readyIncoming(view);
    const from = this.#current;
    if (incoming === null) {
      return;
    }
    if (from === null || !this.#canAnimate()) {
      this.#swapIn(incoming);
      return;
    }
    const to = this.#end(incoming, view.step);
    const fromView = this.#viewOf(from);
    if (fromView.slide === view.slide) {
      const id = fromView.step === view.step ? 'card-flip' : 'step-descend';
      await this.#fly(id, this.#end(from, fromView.step), to);
      return;
    }
    const choice = moveForStep(this.#deck, fromView, view, kind === 'jump');
    if (choice === 'grand-tour' || choice === 'step-descend') {
      await this.#fly(choice, this.#end(from, fromView.step), to);
      return;
    }
    const pick = this.#flights.pickPage(choice);
    await this.#fly(pick.move, this.#end(from, fromView.step), to, pick);
  }

  /**
   * Flies out from the card shown to the overview (`on`), or back in to it, or straight to the
   * card of `leaveTo`. Changes at once when the stage cannot animate. Resolves once the camera
   * rests. Waits first while the cards' pipelines still build, as `show` does.
   */
  async setOverview(on: boolean, leaveTo?: ViewState): Promise<void> {
    if (this.#awaitsCards()) {
      await this.#cardsBuilt();
    }
    this.#flights.finish();
    const current = this.#current;
    if (on) {
      if (this.#overview || current === null) {
        return;
      }
      if (this.#canAnimate()) {
        await this.#fly('overview-enter', this.#end(current, current.layer.step), null);
      } else {
        this.#cutOverview(true);
      }
      return;
    }
    if (!this.#overview || current === null) {
      if (leaveTo !== undefined) {
        await this.show(leaveTo, 'page');
      }
      return;
    }
    const target = leaveTo ?? this.#viewOf(current);
    if (!this.#canAnimate()) {
      this.#cutOverview(false);
      await this.#present(target);
      return;
    }
    if (this.#holds(current, target)) {
      this.#cancelIncoming();
      await this.#fly('overview-leave', null, this.#end(current, target.step));
      return;
    }
    const incoming = await this.#readyIncoming(target);
    if (incoming === null) {
      return;
    }
    if (this.#canAnimate()) {
      await this.#fly('overview-leave', null, this.#end(incoming, target.step));
    } else {
      this.#cutOverview(false);
      this.#swapIn(incoming);
    }
  }

  /**
   * Replaces the deck and shows `view` of it at once: the slide shown, its thumbnails and the
   * deck's space belong to the old deck. The thumbnails' targets are freed. The random page
   * moves pick from the new deck's `effects`, and the backend draws the background of the new
   * deck's `background` unless `?bg=` names one.
   */
  async updateDeck(deck: DeckData, view: ViewState): Promise<void> {
    this.#flights.finish();
    this.#cancelIncoming();
    this.#deck = deck;
    this.#flights.replacePicker(createPicker(deck.settings.effects, this.#random));
    const background = this.#backgroundOf(deck);
    if (background !== this.#backgroundId) {
      this.#backgroundId = background;
      this.#backend?.setBackground(background);
    }
    this.#gradients = deck.slides.map(slideGradient);
    this.#space = null;
    this.#thumbnailBox = null;
    this.#thumbnails.dispose();
    this.#thumbnails = this.#createThumbnails();
    // No move runs: the frames of a deck with more cards push more uniforms.
    this.#backend?.setCardCount(this.#thumbnails.total);
    const canvas = this.#canvas;
    if (canvas !== null) {
      this.#thumbnails.attach(canvas, this.#view);
    }
    if (this.#fontPrefetches > 0) {
      // The new deck may use characters the old one did not, also while the prefetch of the
      // old deck runs. A prefetch not started yet reads the new deck when it starts. The
      // generation advances now, so a prefetch of the old deck that ends before the next one
      // starts lets nothing be captured.
      this.#fontPrefetches += 1;
      this.#view.setTimeout(this.#prefetchFonts, 0);
    }
    this.#overview = false;
    this.#overviewCard = null;
    await this.#present(view);
  }

  /**
   * Frees the targets, the slides' textures and the backend, and takes the canvas out of the
   * root. A move or a wait in progress ends at once.
   */
  dispose(): void {
    if (this.#disposed) {
      return;
    }
    this.#disposed = true;
    this.#stopFrames();
    this.#clearRestoreTimer();
    this.#removeListeners();
    this.#flights.finish();
    // While the backend still frees what it made.
    this.#thumbnails.dispose();
    this.#cancelIncoming();
    this.#current?.layer.dispose();
    this.#current = null;
    const backend = this.#backend;
    if (backend !== null && !this.#lost) {
      this.#cardTargets.release(backend);
      this.#viewTargets.release(backend);
      if (this.#backgroundTarget !== null) {
        backend.deleteTarget(this.#backgroundTarget);
      }
    }
    this.#cardTargets.reset();
    this.#viewTargets.reset();
    this.#backgroundTarget = null;
    backend?.dispose();
    this.#backend = null;
    this.#studio = null;
    this.#canvas?.remove();
    this.#canvas = null;
    this.#endWaits();
  }

  /** `#afterNextFrame`, for the unit tests. */
  afterNextFrameForTest(): Promise<void> {
    return this.#afterNextFrame();
  }

  // ---------- Setup ----------

  /** The background of `deck`: `?bg=` when set, else the one its setting picks with the seed. */
  #backgroundOf(deck: DeckData): BackgroundId {
    return this.#params.background ?? resolveBackground(deck.settings.background, this.#seed);
  }

  #createThumbnails(): Thumbnails {
    return new Thumbnails({
      deck: this.#deck,
      resting: this.#restingView,
      space: () => this.#deckSpace(),
      stage: () => this.#css,
      studio: () => (this.#backend === null || this.#lost ? null : this.#studio),
      compose: this.#composeThumbnail,
    });
  }

  /**
   * The view the stage rests on, in the overview too, for the thumbnails; null while anything
   * moves, is prepared or cannot draw, the cards' pipelines included: a thumbnail composed
   * before the card bleed's pipeline is built would keep its target's edge unfaded.
   */
  readonly #restingView = (): ViewState | null => {
    const current = this.#current;
    const backend = this.#usable();
    return current === null ||
      this.#move !== null ||
      this.#incoming !== null ||
      backend === null ||
      !backend.cardsReady()
      ? null
      : this.#viewOf(current);
  };

  /**
   * Lets the thumbnails be captured once the cards' pipelines are built (#restingView), and
   * drops the card kept for the overview (#overviewCard), which a frame may have composed
   * before then without fading its bleed, so the next frame composes it again.
   */
  readonly #onCardsBuilt = (): void => {
    if (!this.#disposed && !this.#failed) {
      this.#overviewCard = null;
      this.#thumbnails.wake();
    }
  };

  #viewportTooSmall(): boolean {
    return (
      this.#view.innerWidth < CANVAS_MODE_MIN_WIDTH ||
      this.#view.innerHeight < CANVAS_MODE_MIN_HEIGHT
    );
  }

  #viewport(): CssSize {
    return { width: this.#view.innerWidth, height: this.#view.innerHeight };
  }

  #fixedStage(): boolean {
    return (this.#params.stage ?? this.#deck.settings.stage) === FIXED_STAGE;
  }

  /** The stage canvas, in the root, before the backend is made on it. */
  #mountCanvas(): HTMLCanvasElement {
    const canvas = this.#root.ownerDocument.createElement('canvas');
    canvas.className = CANVAS_CLASS;
    canvas.setAttribute(CONTENT_ATTRIBUTE, DRAWABLE);
    if (this.#fixedStage()) {
      layOutFixedStage(canvas, this.#viewport());
    }
    this.#root.append(canvas);
    this.#canvas = canvas;
    this.#thumbnails.attach(canvas, this.#view);
    return canvas;
  }

  /** Starts drawing on `canvas` with `backend`: sizes the stage and follows its events. */
  #start(canvas: HTMLCanvasElement, backend: StageBackend): void {
    this.#backend = backend;
    this.#studio = studioOf(backend);
    this.#setCssSize({ width: canvas.clientWidth, height: canvas.clientHeight });
    this.#setBackingStore(backingStoreSize(this.#css, null, this.#view.devicePixelRatio));
    canvas.addEventListener('paint', this.#onPaint);
    for (const type of HELD_BACK_EVENTS) {
      canvas.addEventListener(type, this.#holdBack, true);
    }
    this.#observer = new ResizeObserver(this.#onResize);
    this.#observer.observe(canvas, { box: 'device-pixel-content-box' });
    const view = this.#view;
    view.document.addEventListener('visibilitychange', this.#onVisibilityChange);
    view.addEventListener('resize', this.#onViewportResize);
    view.addEventListener('pointermove', this.#onPointerMove, POINTER_LISTENER);
    backend.cardsBuilt().then(this.#onCardsBuilt, noop);
    this.#requestFrame();
  }

  #removeListeners(): void {
    const canvas = this.#canvas;
    if (canvas !== null) {
      canvas.removeEventListener('paint', this.#onPaint);
      for (const type of HELD_BACK_EVENTS) {
        canvas.removeEventListener(type, this.#holdBack, true);
      }
    }
    this.#observer?.disconnect();
    this.#observer = null;
    const view = this.#view;
    view.document.removeEventListener('visibilitychange', this.#onVisibilityChange);
    view.removeEventListener('resize', this.#onViewportResize);
    view.removeEventListener('pointermove', this.#onPointerMove, POINTER_LISTENER);
  }

  /** The backend while it can draw: not lost, failed or disposed. */
  #usable(): StageBackend | null {
    return this.#disposed || this.#failed || this.#lost ? null : this.#backend;
  }

  #clock(): number {
    return this.#view.performance.now();
  }

  // ---------- Views ----------

  /** The view `slide` shows. */
  #viewOf(slide: StageSlide): ViewState {
    return { slide: slide.layer.slide.index, step: slide.layer.step, variant: slide.layer.variant };
  }

  /** Whether `slide` is the slide of `view` of the current deck, in its variant. */
  #holds(slide: StageSlide, view: ViewState): boolean {
    return (
      slide.layer.slide === this.#deck.slides[view.slide] && slide.layer.variant === view.variant
    );
  }

  /** Puts the slide of `view` into the canvas. */
  #place(canvas: HTMLCanvasElement, backend: StageBackend, view: ViewState): StageSlide {
    const layer = new PageLayer({ canvas, deck: this.#deck, view, store: backend.store });
    let markReady: () => void = noop;
    const ready = new Promise<void>((resolve) => {
      markReady = resolve;
    });
    return {
      layer,
      gradient: this.#gradients[view.slide] ?? slideGradient(layer.slide),
      hero: null,
      painted: new Set(),
      ready,
      markReady,
    };
  }

  /** Shows `view` without a move, once its slide has been painted and uploaded. */
  async #present(view: ViewState): Promise<void> {
    const current = this.#current;
    if (current !== null && this.#holds(current, view)) {
      this.#cancelIncoming();
      if (current.layer.step !== view.step) {
        current.layer.setStep(view.step);
        this.#overviewCard = null;
        this.#syncGeometry(current);
        this.#drawNow();
      }
      this.#thumbnails.wake();
      return;
    }
    const incoming = await this.#prepare(view);
    if (incoming !== null) {
      this.#swapIn(incoming);
    }
  }

  /**
   * Puts the slide of `view` into the canvas and waits until it can be drawn: its first paint
   * and, for the first slide, the web fonts. Resolves with null when the slide was dropped
   * meanwhile.
   */
  async #prepare(view: ViewState): Promise<StageSlide | null> {
    const canvas = this.#canvas;
    const backend = this.#backend;
    if (canvas === null || backend === null || this.#disposed) {
      return null;
    }
    // A slide on the thumbnail shelf would delay this one's paint.
    this.#thumbnails.hold();
    this.#cancelIncoming();
    const slide = this.#place(canvas, backend, view);
    this.#incoming = slide;
    if (this.#canPaint()) {
      await this.#waitFor(slide.ready, FIRST_PAINT_TIMEOUT_MS);
    }
    if (this.#incoming !== slide) {
      return null;
    }
    if (!this.#revealed && this.#canPaint()) {
      // The first slide never shows in a substitute face.
      await this.#settleFonts(FIRST_REVEAL_FONTS_TIMEOUT_MS);
    }
    return this.#incoming === slide ? slide : null;
  }

  /**
   * Prepares the slide of `view` for a move: painted and uploaded, its web fonts settled, then
   * in a task after the frame that follows, so the upload's frame and the move's first frame
   * do not hold back each other. Resolves with null when the slide was dropped meanwhile.
   */
  async #readyIncoming(view: ViewState): Promise<StageSlide | null> {
    const incoming = await this.#prepare(view);
    if (incoming === null) {
      return null;
    }
    if (this.#canvas?.ownerDocument.fonts.status === 'loading') {
      await this.#settleFonts(TRANSITION_FONTS_TIMEOUT_MS);
    }
    await this.#afterNextFrame();
    return this.#incoming === incoming ? incoming : null;
  }

  /**
   * Waits, up to `timeoutMs` in all, for the web fonts loading now, then requests paints until
   * one reports no changed drawable of the stage. Each arriving subset of a split font
   * repaints every drawable, and a subset can arrive after `fonts.ready` settles, so the wait
   * ends on a requested paint that changes nothing.
   */
  async #settleFonts(timeoutMs: number): Promise<void> {
    const canvas = this.#canvas;
    if (canvas === null) {
      return;
    }
    const fonts = canvas.ownerDocument.fonts;
    const deadline = this.#clock() + timeoutMs;
    const stays = (): boolean => this.#canvas === canvas && this.#canPaint();
    // Sequential by design: each round waits for the paint the previous one asked for.
    while (stays()) {
      const left = deadline - this.#clock();
      if (left <= 0) {
        return;
      }
      if (fonts.status === 'loading') {
        // oxlint-disable-next-line no-await-in-loop -- each round waits for the one before
        await this.#waitFor(fonts.ready, left);
        if (!stays()) {
          return;
        }
      }
      canvas.requestPaint();
      // oxlint-disable-next-line no-await-in-loop -- each round waits for the one before
      await this.#waitFor(this.#nextPaint(), NEXT_FRAME_TIMEOUT_MS);
      if (this.#lastPaintChanges === 0 && fonts.status !== 'loading') {
        return;
      }
    }
  }

  /** Shows `slide`, prepared, in place of the current slide, without a move. */
  #swapIn(slide: StageSlide): void {
    if (this.#incoming === slide) {
      this.#incoming = null;
    }
    const canvas = this.#canvas;
    if (canvas === null || this.#disposed) {
      slide.layer.dispose();
      return;
    }
    slide.hero = measureHero(slide.layer, canvas, this.#css);
    const previous = this.#current;
    if (previous !== slide) {
      previous?.layer.dispose();
    }
    this.#current = slide;
    this.#overview = false;
    this.#overviewCard = null;
    const now = this.#clock();
    const data = slide.layer.slide;
    this.#background.recolor(data.accent, data.spectrum, now, this.#revealed);
    this.#presentedAtMs = now;
    if (!this.#revealed) {
      this.#revealed = true;
      // In a task of its own: collecting the deck's characters takes a while.
      this.#view.setTimeout(this.#prefetchFonts, 0);
    }
    this.#syncGeometry(slide);
    this.#drawNow();
    this.#requestFrame();
    this.#thumbnails.wake();
  }

  /** Drops the slide being prepared. */
  #cancelIncoming(): void {
    const incoming = this.#incoming;
    if (incoming === null) {
      return;
    }
    this.#incoming = null;
    incoming.markReady();
    incoming.layer.dispose();
  }

  /** Rests at the overview, or on the card shown, at once. */
  #cutOverview(on: boolean): void {
    this.#overview = on;
    this.#overviewCard = null;
    this.#drawNow();
    this.#thumbnails.wake();
  }

  /**
   * Loads the font subsets of every character of the deck, so a slide shown later does not
   * wait for its own, then lets the thumbnails be captured in the faces they show. A prefetch
   * that a later one replaced, after a deck update, lets nothing be captured. A failure is
   * reported; slides still show once their fonts load on demand.
   */
  readonly #prefetchFonts = (): void => {
    if (this.#disposed) {
      return;
    }
    this.#fontPrefetches += 1;
    const generation = this.#fontPrefetches;
    const start = (): void => {
      if (!this.#disposed && generation === this.#fontPrefetches) {
        this.#thumbnails.start();
      }
    };
    prefetchFonts(this.#view.document.fonts, deckCharacters(this.#deck)).then(
      start,
      (error: unknown) => {
        report(error);
        start();
      },
    );
  };

  /**
   * Sets the hit-test geometry of every step of `slide` where it is drawn, then bumps the
   * canvas attribute that discards the hit-test results cached for the old geometry. The steps
   * not shown are inert and let the pointer through.
   */
  #syncGeometry(slide: StageSlide): void {
    const canvas = this.#canvas;
    if (canvas === null) {
      return;
    }
    for (const step of slide.layer.steps) {
      canvas.updateElementGeometry(step, GEOMETRY_OPTIONS);
    }
    this.#geometryVersion += 1;
    canvas.setAttribute(GEOMETRY_VERSION_ATTRIBUTE, String(this.#geometryVersion));
  }

  // ---------- Waits ----------

  /**
   * Whether a move or the overview would wait for the cards' pipelines: they still build after
   * the first slide showed. Never before the first slide, which waits for none of them.
   */
  #awaitsCards(): boolean {
    const backend = this.#usable();
    return this.#current !== null && backend !== null && !backend.cardsReady();
  }

  /**
   * Waits until the cards' pipelines are built, up to CARD_PIPELINES_TIMEOUT_MS, or until the
   * stage stops.
   */
  async #cardsBuilt(): Promise<void> {
    const backend = this.#usable();
    if (backend !== null) {
      await this.#waitFor(backend.cardsBuilt(), CARD_PIPELINES_TIMEOUT_MS);
    }
  }

  /** Whether `paint` events can arrive: none come while the document is hidden. */
  #canPaint(): boolean {
    return !this.#disposed && this.#canvas !== null && !this.#view.document.hidden;
  }

  /** Whether a move can run now; otherwise views change at once. */
  #canAnimate(): boolean {
    return (
      this.#canPaint() && this.#usable() !== null && this.#css.width > 0 && this.#css.height > 0
    );
  }

  /**
   * Resolves when `promise` settles, after `timeoutMs`, or when the stage stops (disposed,
   * failed or hidden), whichever comes first. Callers check what they waited for afterwards.
   */
  #waitFor(promise: Promise<unknown>, timeoutMs: number): Promise<void> {
    if (this.#disposed) {
      return Promise.resolve();
    }
    const view = this.#view;
    const waits = this.#waits;
    return new Promise((resolve) => {
      let timer = 0;
      const done = (): void => {
        view.clearTimeout(timer);
        waits.delete(done);
        resolve();
      };
      timer = view.setTimeout(done, timeoutMs);
      waits.add(done);
      promise.then(done, done);
    });
  }

  /** Ends every wait at once. */
  #endWaits(): void {
    // Each wait removes itself; deleting the visited entry is safe while iterating a Set.
    for (const done of this.#waits) {
      done();
    }
    this.#resolvePaintWaiters();
  }

  /**
   * Resolves in a task after the next rendering update, whose `paint` this requests, or after
   * NEXT_FRAME_TIMEOUT_MS without one. Returns at once when no paint can come: the renderer
   * is disposed or the document is hidden.
   */
  async #afterNextFrame(): Promise<void> {
    const canvas = this.#canvas;
    if (canvas === null || !this.#canPaint()) {
      return;
    }
    canvas.requestPaint();
    await this.#waitFor(this.#nextPaint(), NEXT_FRAME_TIMEOUT_MS);
    await new Promise((resolve) => {
      this.#view.setTimeout(resolve, 0);
    });
  }

  /** Resolves after the next `paint` event has been handled, or when the stage stops. */
  #nextPaint(): Promise<void> {
    if (this.#disposed) {
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      this.#paintWaiters.push(resolve);
    });
  }

  #resolvePaintWaiters(): void {
    const waiters = this.#paintWaiters;
    this.#paintWaiters = [];
    for (const waiter of waiters) {
      waiter();
    }
  }

  // ---------- Space ----------

  /** The deck's cards on the stage as it is now, arranged anew after a change of size. */
  #deckSpace(): DeckSpace {
    this.#space ??= arrange(
      this.#params.space ?? this.#deck.settings.space,
      this.#deck.slides,
      this.#css,
    );
    return this.#space;
  }

  /** Step `step` of `slide` as one end of a move. */
  #end(slide: StageSlide, step: number): MoveEnd {
    return { slide, step, pose: this.#poseOf(slide, step) };
  }

  /** Where step `step` of `slide` stands in the deck's space. */
  #poseOf(slide: StageSlide, step: number): Pose {
    const space = this.#deckSpace();
    const stack = space.cards[slide.layer.slide.index];
    return stack?.[step] ?? stack?.[0] ?? space.overview;
  }

  /** The layout of the live cards' targets: the backing store's density, capped for moves. */
  #liveCardFrame(): CardFrame {
    const css = this.#css;
    if (this.#cardFrame === null) {
      const size = transitionFrameSize(this.#backing, css);
      this.#cardFrame = cardFrame(css, css.width > 0 ? size.width / css.width : 1);
    }
    return this.#cardFrame;
  }

  #thumbnailQuad(): Box {
    this.#thumbnailBox ??= thumbnailFrame(this.#css, this.#thumbnails.total).box;
    return this.#thumbnailBox;
  }

  // ---------- Moves ----------

  /**
   * Starts `id` from the card `from` (null: the overview) to the card `to` (null: the
   * overview), with the page move `pick` picked ahead; resolves once it ends on `to`. A
   * screen-space move whose transition the backend can draw holds the camera and draws its
   * two views; any other move flies the camera. The targets a move draws into, and the bind
   * groups its frames read them through (the transition's for a screen-space move, the live
   * cards' faces for a camera move), are made before its first frame. A throw while they are
   * made fails the stage once the move has started, so the move ends as it would then. Where
   * no move can be drawn, the destination shows at once.
   */
  #fly(id: MoveId, from: MoveEnd | null, to: MoveEnd | null, pick?: PageMovePick): Promise<void> {
    this.#flights.finish();
    const canvas = this.#canvas;
    const backend = this.#usable();
    if (canvas === null || backend === null) {
      if (to === null) {
        this.#cutOverview(true);
      } else {
        to.slide.layer.setStep(to.step);
        this.#swapIn(to.slide);
      }
      return Promise.resolve();
    }
    this.#thumbnails.hold();
    if (to !== null && this.#incoming === to.slide) {
      this.#incoming = null;
    }
    const space = this.#deckSpace();
    let resolve: () => void = noop;
    const ended = new Promise<void>((settle) => {
      resolve = settle;
    });
    const fromPose = from?.pose ?? space.overview;
    const toPose = to?.pose ?? space.overview;
    const seed = pick?.seed ?? 0;
    let failure: { readonly error: unknown } | null = null;
    let screen: ScreenMove | null = null;
    let effect = false;
    try {
      screen = this.#readyScreenMove(backend, id, from, to);
      if (screen === null) {
        // Made and readied as card faces (CardTargets) before the move's first frame.
        const targets = this.#cardTargets.get(backend, this.#liveCardFrame().target);
        effect = this.#readyEffect(backend, id, from, to, targets, seed, space.overview);
      }
    } catch (error) {
      failure = { error };
    }
    const between = from !== null && to !== null;
    this.#move = {
      id,
      camera: screen === null ? cameraMoveOf(id) : id,
      screen,
      effect,
      from,
      to,
      fromPose,
      toPose,
      livePoses: between ? { from: fromPose, to: toPose } : null,
      liveGradients: between ? { from: from.slide.gradient, to: to.slide.gradient } : null,
      seed,
      overview: space.overview,
      durationMs: moveDurationMs(id),
      accents: this.#accentsTo(to),
      // The effect's preparation composed the card left already.
      fromComposed: effect
        ? this.#cardTargets.get(backend, this.#liveCardFrame().target).from
        : null,
      resolve,
    };
    this.#sample = null;
    canvas.setAttribute(TRANSITION_ATTRIBUTE, id);
    canvas.setAttribute(LAST_TRANSITION_ATTRIBUTE, id);
    this.#flights.start(id, fromPose, toPose, pick);
    if (failure !== null) {
      this.#failOnThrow(failure.error);
    }
    this.#requestFrame();
    return ended;
  }

  /**
   * The screen-space move of `id` from `from` to `to`, its views' targets made at
   * `transitionFrameSize` and the backend readied to read them; null for a move between other
   * ends than two cards, for a move that is not screen-space, and while the backend cannot
   * draw its transition yet. Throws when a target cannot be made.
   */
  #readyScreenMove(
    backend: StageBackend,
    id: MoveId,
    from: MoveEnd | null,
    to: MoveEnd | null,
  ): ScreenMove | null {
    if (from === null || to === null || !isScreenTransitionId(id) || !backend.transitionReady(id)) {
      return null;
    }
    const views = this.#viewTargets.get(backend, transitionFrameSize(this.#backing, this.#css));
    backend.prepareTransition(views.from, views.to);
    return { id, views, colors: { from: sideColorOf(from.slide), to: sideColorOf(to.slide) } };
  }

  /**
   * Readies the particles effect of a move `id` from `from` to `to` before the move's first
   * frame: composes both live cards into `targets` and prepares the effect on them, which
   * submits on its own. Returns whether the move draws the effect: false for another move, a
   * move to or from the overview, and while the backend cannot draw the effect yet, so the
   * move flies the plain swoop arc. A preparation that throws is released and rethrown.
   */
  #readyEffect(
    backend: StageBackend,
    id: MoveId,
    from: MoveEnd | null,
    to: MoveEnd | null,
    targets: CardTargetPair,
    seed: number,
    overview: Pose,
  ): boolean {
    if (id !== 'particles' || from === null || to === null || !backend.effects.ready(id)) {
      return false;
    }
    const card = this.#liveCardFrame();
    const level = this.#glyphLevel(this.#clock());
    const toLevel = to.slide === this.#current ? level : ignitionLevel(0, moveDurationMs(id));
    backend.frame((frame) => {
      this.#composeCard(frame, targets.from, card, from, level);
      this.#composeCard(frame, targets.to, card, to, toLevel);
    });
    const fromPose = from.pose;
    const toPose = to.pose;
    const camera = cameraMoveOf(id);
    // The pose each of the move's frames writes the effect's camera into.
    const effectCamera = mutablePose();
    const state: EffectState = {
      id,
      from: targets.from,
      to: targets.to,
      fromPose,
      toPose,
      // The camera the flight controller flies for the move, as a function of the progress.
      camera: (t) => cameraAtInto(camera, fromPose, toPose, t, seed, overview, effectCamera),
      frame: card,
      stage: this.#css,
      seed,
    };
    try {
      backend.effects.prepare(state);
    } catch (error) {
      backend.effects.release();
      throw error;
    }
    return true;
  }

  /**
   * The background's colors from those on screen now to those of `to`, when `to` is another
   * slide than the current one; null otherwise. The colors on screen go into a block of the
   * move's own (accentAt without a block to write into), as the move reads them every frame.
   */
  #accentsTo(to: MoveEnd | null): RunningMove['accents'] {
    const current = this.#current;
    if (to === null || current === null || to.slide === current) {
      return null;
    }
    const slide: SlideData = to.slide.layer.slide;
    const shown = current.layer.slide;
    return {
      from:
        this.#background.accentAt(this.#clock()) ?? accentUniforms(shown.accent, shown.spectrum),
      to: accentUniforms(slide.accent, slide.spectrum),
    };
  }

  /** Takes over the destination of a move that ended (FlightController `onEnd`). */
  readonly #takeOver = (): void => {
    const move = this.#move;
    this.#move = null;
    this.#sample = null;
    this.#canvas?.removeAttribute(TRANSITION_ATTRIBUTE);
    if (move === null) {
      return;
    }
    if (move.effect) {
      this.#backend?.effects.release();
    }
    if (this.#disposed) {
      if (move.to !== null && move.to.slide !== this.#current) {
        move.to.slide.layer.dispose();
      }
      move.resolve();
      return;
    }
    if (move.to === null) {
      this.#overview = true;
      this.#overviewCard = move.fromComposed;
    } else {
      this.#overview = false;
      this.#land(move, move.to);
    }
    this.#drawNow();
    this.#thumbnails.wake();
    move.resolve();
  };

  /** Makes `to`, where `move` ended, the view shown. */
  #land(move: RunningMove, to: MoveEnd): void {
    const slide = to.slide;
    const previous = this.#current;
    if (slide !== previous) {
      previous?.layer.dispose();
      this.#current = slide;
      const now = this.#clock();
      const data = slide.layer.slide;
      // The move's last frame showed the new colors already: no blend after it.
      this.#background.recolor(data.accent, data.spectrum, now, false);
      // The glyph's flicker goes on from where the move left it.
      this.#presentedAtMs = now - Math.max(0, (1 - GLYPH_IGNITION_SHARE) * move.durationMs);
    }
    if (slide.layer.step !== to.step) {
      slide.layer.setStep(to.step);
    }
    this.#overviewCard = null;
    this.#syncGeometry(slide);
  }

  /**
   * The camera of `move` at `sample`: the controller's, or the swoop arc, written into a pose
   * the renderer keeps, for a screen-space move that flies the camera because its transition
   * could not draw as it started.
   */
  #cameraPose(move: RunningMove, sample: FlightFrame): Pose {
    return move.camera === move.id
      ? sample.camera
      : cameraAtInto(
          move.camera,
          move.fromPose,
          move.toPose,
          sample.t,
          move.seed,
          move.overview,
          this.#swoopCamera,
        );
  }

  // ---------- Events ----------

  readonly #onPaint = (event: CanvasPaintEvent): void => {
    try {
      this.#handlePaint(event);
    } catch (error) {
      this.#failOnThrow(error);
    }
  };

  /**
   * Uploads the snapshots a `paint` event changed, of the slide shown, the slide being prepared
   * and the slide a move flies to, then captures the slide on the thumbnail shelf once it has
   * been painted. The slide a move leaves keeps the snapshot it had. When what shows changed,
   * the frame is drawn now, so this rendering update shows it.
   */
  #handlePaint(event: CanvasPaintEvent): void {
    const canvas = this.#canvas;
    if (canvas === null || this.#disposed) {
      return;
    }
    const changed = this.#thumbnails.notePaint(event.changedElements);
    this.#lastPaintChanges = changed.size;
    const all = this.#uploadAll;
    this.#uploadAll = false;
    const reported = [...changed];
    const backend = this.#usable();
    const move = this.#move;
    let redraw = false;
    for (const slide of this.#slidesInCanvas()) {
      const { drawables } = slide.layer;
      let touched = all;
      for (const element of drawables) {
        if (changed.has(element)) {
          slide.painted.add(element);
          touched = true;
        }
      }
      const leaving = move?.from?.slide === slide && move.to?.slide !== slide;
      if (backend !== null && touched && (all || !leaving)) {
        slide.layer.uploadChanged(all ? drawables : reported);
        slide.hero = measureHero(slide.layer, canvas, this.#css);
        this.#composedStale(slide);
        if (slide === this.#current) {
          this.#syncGeometry(slide);
        }
        redraw = true;
      }
      if (drawables.every((element) => slide.painted.has(element))) {
        slide.markReady();
      }
    }
    if (this.#thumbnails.capture() && this.#overview) {
      redraw = true;
    }
    this.#resolvePaintWaiters();
    if (redraw) {
      this.#drawNow();
    }
  }

  /** The slides in the canvas that uploads keep up to date. */
  #slidesInCanvas(): StageSlide[] {
    const slides: StageSlide[] = [];
    for (const slide of [this.#current, this.#incoming, this.#move?.to?.slide ?? null]) {
      if (slide !== null && !slides.includes(slide)) {
        slides.push(slide);
      }
    }
    return slides;
  }

  /** Forgets the card targets composed from `slide`, whose snapshots changed. */
  #composedStale(slide: StageSlide): void {
    const move = this.#move;
    if (move?.from?.slide === slide) {
      move.fromComposed = null;
    }
    if (slide === this.#current) {
      this.#overviewCard = null;
    }
  }

  readonly #onResize = (entries: readonly ResizeObserverEntry[]): void => {
    const entry = entries.at(-1);
    const canvas = this.#canvas;
    if (entry === undefined || canvas === null || this.#disposed) {
      return;
    }
    const content = entry.contentBoxSize[0];
    const device = entry.devicePixelContentBoxSize[0];
    const css =
      content === undefined
        ? { width: canvas.clientWidth, height: canvas.clientHeight }
        : { width: content.inlineSize, height: content.blockSize };
    if (css.width !== this.#css.width || css.height !== this.#css.height) {
      // The moves' poses were arranged on the old size: the running one ends on its destination.
      this.#flights.finish();
      this.#setCssSize(css);
      this.#thumbnails.resize();
      const current = this.#current;
      if (current !== null) {
        current.hero = measureHero(current.layer, canvas, css);
      }
      this.#thumbnails.wake();
    }
    const size = backingStoreSize(
      css,
      device === undefined ? null : { width: device.inlineSize, height: device.blockSize },
      this.#view.devicePixelRatio,
    );
    if (this.#setBackingStore(size)) {
      // Snapshots follow the backing store: every drawable uploads again at the new size.
      this.#uploadAll = true;
      canvas.requestPaint();
    }
    this.#drawNow();
  };

  #setCssSize(css: CssSize): void {
    this.#css = css;
    this.#stageBox = { x: 0, y: 0, width: css.width, height: css.height };
    this.#space = null;
    this.#cardFrame = null;
    this.#thumbnailBox = null;
    this.#overviewCard = null;
  }

  /** Sets the canvas's backing store; returns whether it changed. */
  #setBackingStore(size: TexelSize): boolean {
    const canvas = this.#canvas;
    this.#backing = size;
    if (canvas === null || (canvas.width === size.width && canvas.height === size.height)) {
      return false;
    }
    if (this.#move?.effect === true) {
      // The effect reads the card targets it was prepared on, which the new size replaces.
      this.#flights.finish();
    }
    canvas.width = size.width;
    canvas.height = size.height;
    this.#cardFrame = null;
    this.#overviewCard = null;
    return true;
  }

  readonly #onViewportResize = (): void => {
    if (this.#viewportTooSmall()) {
      this.#fail(new FallbackRequested(SMALL_VIEWPORT_REASON));
      return;
    }
    const canvas = this.#canvas;
    if (canvas !== null && this.#fixedStage()) {
      layOutFixedStage(canvas, this.#viewport());
    }
  };

  readonly #onVisibilityChange = (): void => {
    if (this.#view.document.hidden) {
      // No frames or paints come while hidden: the move ends on its destination, and nothing
      // waits for a paint. No move starts while hidden either, so the page moves' effect frees
      // what it keeps between moves; the next move after the tab shows makes it anew.
      this.#flights.finish();
      this.#backend?.effects.free();
      this.#thumbnails.hold();
      this.#endWaits();
      this.#stopFrames();
      this.#pauseRestoreTimer();
    } else {
      this.#requestFrame();
      this.#resumeRestoreTimer();
      this.#thumbnails.wake();
    }
  };

  readonly #onPointerMove = (event: PointerEvent): void => {
    const view = this.#view;
    if (view.innerWidth <= 0 || view.innerHeight <= 0) {
      return;
    }
    this.#background.pointTo({
      x: event.clientX / view.innerWidth,
      y: event.clientY / view.innerHeight,
    });
  };

  /** Keeps pointer input from the slide during a move and in the overview. */
  readonly #holdBack = (event: Event): void => {
    if (this.#move !== null || this.#overview) {
      event.preventDefault();
      event.stopPropagation();
    }
  };

  /** The device was lost: its targets and textures went with it. */
  readonly #onLost = (): void => {
    if (this.#disposed || this.#failed) {
      return;
    }
    this.#lost = true;
    this.#flights.finish();
    this.#stopFrames();
    this.#backgroundTarget = null;
    this.#cardTargets.reset();
    this.#viewTargets.reset();
    this.#overviewCard = null;
    this.#thumbnails.lose();
    // A loss during a restore starts the countdown again: the running timer stops first, as
    // #resumeRestoreTimer leaves a running timer alone.
    this.#pauseRestoreTimer();
    this.#restoreRemainingMs = CONTEXT_RESTORE_TIMEOUT_MS;
    this.#resumeRestoreTimer();
    this.#backend?.restore().then(
      (restored) => {
        if (restored) {
          this.#onRestored();
        } else {
          this.#fail(new Error(NOT_RESTORED_MESSAGE));
        }
      },
      (error: unknown) => {
        this.#fail(error);
      },
    );
  };

  #onRestored(): void {
    this.#clearRestoreTimer();
    this.#lost = false;
    const canvas = this.#canvas;
    if (canvas === null || this.#disposed || this.#failed) {
      return;
    }
    this.#uploadAll = true;
    canvas.requestPaint();
    this.#requestFrame();
    this.#thumbnails.wake();
    this.#backend?.cardsBuilt().then(this.#onCardsBuilt, noop);
  }

  readonly #onBackendError = (error: unknown): void => {
    this.#fail(error);
  };

  /**
   * Counts down the time a lost device has left while the document is visible: a hidden tab
   * may get no device, which is no reason to give up the stage.
   */
  #resumeRestoreTimer(): void {
    const remaining = this.#restoreRemainingMs;
    if (remaining === null || this.#restoreTimer !== 0 || this.#view.document.hidden) {
      return;
    }
    this.#restoreDeadlineMs = this.#clock() + remaining;
    this.#restoreTimer = this.#view.setTimeout(() => {
      this.#restoreTimer = 0;
      this.#fail(new Error(RESTORE_TIMEOUT_MESSAGE));
    }, remaining);
  }

  /** Stops the countdown and keeps the time left. */
  #pauseRestoreTimer(): void {
    if (this.#restoreTimer === 0) {
      return;
    }
    this.#view.clearTimeout(this.#restoreTimer);
    this.#restoreTimer = 0;
    if (this.#restoreRemainingMs !== null) {
      this.#restoreRemainingMs = Math.max(0, this.#restoreDeadlineMs - this.#clock());
    }
  }

  #clearRestoreTimer(): void {
    this.#pauseRestoreTimer();
    this.#restoreRemainingMs = null;
  }

  /**
   * Hands an exception of a frame, a `paint` handler or the readying of a move to #fail, so
   * the frames do not stop with a move that never ends. Once the stage has stopped, the
   * exception is reported.
   */
  #failOnThrow(error: unknown): void {
    if (this.#failed || this.#disposed) {
      report(error);
      return;
    }
    this.#fail(error);
  }

  /** Stops drawing for good and hands `error` to the owner, which replaces this renderer. */
  #fail(error: unknown): void {
    if (this.#failed || this.#disposed) {
      return;
    }
    this.#failed = true;
    this.#stopFrames();
    this.#clearRestoreTimer();
    this.#flights.finish();
    this.#endWaits();
    this.#reportFailure(error);
  }

  // ---------- Frames ----------

  /** Schedules one frame; each frame schedules the next while the stage draws. */
  #requestFrame(): void {
    if (
      this.#frame !== 0 ||
      this.#usable() === null ||
      this.#canvas === null ||
      this.#view.document.hidden
    ) {
      return;
    }
    this.#frame = this.#view.requestAnimationFrame(this.#onFrame);
  }

  #stopFrames(): void {
    if (this.#frame !== 0) {
      this.#view.cancelAnimationFrame(this.#frame);
      this.#frame = 0;
    }
    this.#background.pause();
  }

  readonly #onFrame = (now: number): void => {
    this.#frame = 0;
    this.#inFrame = true;
    try {
      const step = this.#background.advance(now);
      followPointer(
        this.#slabPointer,
        this.#background.pointerTarget,
        step,
        SLAB_POINTER_SMOOTHING_MS,
        this.#slabPointer,
      );
      if (this.#move !== null) {
        // The frame that reaches a move's end takes over its destination (#takeOver).
        this.#sample = this.#flights.frame(now);
      }
      this.#drawFrame(now);
    } catch (error) {
      this.#failOnThrow(error);
    } finally {
      this.#inFrame = false;
    }
    this.#requestFrame();
  };

  /**
   * Draws a frame now, outside the animation frames: after an upload, so the rendering update
   * of the `paint` event shows it, and as a view or a move's destination takes over. A running
   * move is drawn at its latest frame. Inside an animation frame, that frame draws.
   */
  #drawNow(): void {
    if (!this.#inFrame) {
      this.#drawFrame(this.#clock());
    }
  }

  #drawFrame(now: number): void {
    const backend = this.#usable();
    if (
      backend === null ||
      this.#canvas === null ||
      this.#css.width <= 0 ||
      this.#css.height <= 0
    ) {
      return;
    }
    this.#frameNow = now;
    backend.frame(this.#recordFrame);
  }

  readonly #recordFrame = (frame: FrameRecorder): void => {
    const backend = this.#backend;
    if (backend === null) {
      return;
    }
    const move = this.#move;
    const sample = this.#sample;
    if (move !== null && sample !== null) {
      if (move.screen === null) {
        this.#recordMove(frame, backend, move, sample);
      } else {
        this.#recordScreenMove(frame, backend, move, move.screen, sample);
      }
    } else if (this.#overview) {
      this.#recordOverview(frame, backend);
    } else {
      this.#frameGlyphLevel = this.#glyphLevel(this.#frameNow);
      this.#recordCanvas(frame, backend, this.#blendAccentAt(this.#frameNow), null);
    }
  };

  /** The background's colors at `now`, a blend between slides written into a kept block. */
  #blendAccentAt(now: number): AccentUniforms | null {
    return this.#background.accentAt(now, this.#blendAccent);
  }

  /** The brightness of the current slide's glyph: its entry flicker since it showed. */
  #glyphLevel(now: number): number {
    return neonFlicker(now - this.#presentedAtMs);
  }

  /**
   * A frame of `move` at `sample`: the live cards composed into their targets (the card left
   * once, the card flown to every frame, its glyph flickering on), then the background in the
   * colors on the way and every card back to front, the cards other than the live ones from
   * their thumbnails, as the move shows them.
   */
  #recordMove(
    frame: FrameRecorder,
    backend: StageBackend,
    move: RunningMove,
    sample: FlightFrame,
  ): void {
    const css = this.#css;
    const card = this.#liveCardFrame();
    const targets = this.#cardTargets.get(backend, card.target);
    const level = this.#glyphLevel(this.#frameNow);
    const { from, to } = move;
    if (from !== null && move.fromComposed !== targets.from) {
      this.#composeCard(frame, targets.from, card, from, level);
      move.fromComposed = targets.from;
    }
    if (to !== null) {
      const toLevel = to.slide === this.#current ? level : ignitionLevel(sample.t, move.durationMs);
      this.#composeCard(frame, targets.to, card, to, toLevel);
    }
    const { energy, t } = sample;
    const effect = move.effect && from !== null && to !== null;
    if (effect) {
      frame.effect(t);
    }
    const travel = smootherstep(t);
    const camera = deckCamera(this.#cameraPose(move, sample), css, this.#cameraStorage);
    const faces = this.#facesOf(targets);
    const cards = this.#cardList;
    cards.clear();
    if (from !== null && to !== null) {
      if (move.id === 'card-flip') {
        turnedCard(
          camera,
          cardFlipFacesInto(from.pose, t, css, this.#flipFaces),
          card,
          faces,
          energy,
          to.slide.gradient,
          cards,
        );
      } else if (move.livePoses !== null && move.liveGradients !== null) {
        const state = this.#flightState;
        state.travel = travel;
        state.energy = energy;
        liveCards(camera, move.livePoses, card, faces, state, move.liveGradients, effect, cards);
      }
    } else if (from !== null) {
      overviewLiveCard(camera, from.pose, card, faces.from, energy, from.slide.gradient, cards);
    } else if (to !== null) {
      overviewLiveCard(camera, to.pose, card, faces.to, energy, to.slide.gradient, cards);
    }
    const others = drawsOtherCards(move.camera) ? otherCardsOpacity(move.id, t, energy) : 0;
    if (others > 0) {
      const live = this.#liveList;
      live.length = 0;
      if (from !== null) {
        live.push(livePosition(this.#liveFrom, from.slide.layer.slide.index, from.step));
      }
      if (to !== null) {
        live.push(livePosition(this.#liveTo, to.slide.layer.slide.index, to.step));
      }
      this.#appendThumbnailsSeen(camera, live, others, energy, cards);
    }
    const accent =
      move.accents === null
        ? this.#blendAccentAt(this.#frameNow)
        : mixAccentUniforms(move.accents.from, move.accents.to, travel, this.#moveAccent);
    this.#frameTone = effect ? toneWeight(t) : null;
    this.#recordCanvas(frame, backend, accent, this.#drawsOf(cards));
    this.#frameTone = null;
  }

  /** The faces of the live cards' `targets`, made once per pair of targets. */
  #facesOf(targets: CardTargetPair): LiveFaces {
    if (this.#facesTargets !== targets || this.#faces === null) {
      this.#faces = { from: targets.from.texture, to: targets.to.texture };
      this.#facesTargets = targets;
    }
    return this.#faces;
  }

  /**
   * The draws of `cards`, back to front (byDepth), each as cardDraws lists it: the cards sorted
   * in place (sortByDepth), and the draws in a list refilled frame after frame.
   */
  #drawsOf(cards: CardList): readonly CardDraw[] {
    const sorted = sortByDepth(cards.cards);
    const draws = this.#drawList;
    draws.clear();
    for (let index = 0; index < sorted.length; index += 1) {
      const card = sorted[index];
      if (card !== undefined) {
        appendCardDraws(card, draws);
      }
    }
    return draws.draws;
  }

  /**
   * A frame of the screen-space `move` at `sample`: the view left, its glyph lit as at rest,
   * and the view moved to, its glyph flickering on, each over the live background in its
   * slide's colors, into the move's two targets; then the transition mixes them onto the
   * canvas.
   */
  #recordScreenMove(
    frame: FrameRecorder,
    backend: StageBackend,
    move: RunningMove,
    screen: ScreenMove,
    sample: FlightFrame,
  ): void {
    const { from, to } = move;
    if (from === null || to === null) {
      return;
    }
    const shown = this.#blendAccentAt(this.#frameNow);
    const level = this.#glyphLevel(this.#frameNow);
    const toLevel = to.slide === this.#current ? level : ignitionLevel(sample.t, move.durationMs);
    this.#recordView(frame, backend, screen.views.from, from, move.accents?.from ?? shown, level);
    this.#recordView(frame, backend, screen.views.to, to, move.accents?.to ?? shown, toLevel);
    this.#frameTransition = screen.id;
    this.#frameTransitionUniforms = transitionUniforms(
      screen.id,
      sample.t,
      screen.colors,
      move.seed,
      this.#backing,
      this.#transitionUniformBlock,
    );
    frame.pass('canvas', CLEAR_BLACK, this.#drawTransitionPass);
    this.#frameTransition = null;
    this.#frameTransitionUniforms = null;
  }

  /**
   * Records the view of `end` as a still frame shows it into `target`: the background in
   * `accent` (black without one), scaled up, and the step over it, its glyph at `glyphLevel`.
   */
  #recordView(
    frame: FrameRecorder,
    backend: StageBackend,
    target: Target,
    end: MoveEnd,
    accent: AccentUniforms | null,
    glyphLevel: number,
  ): void {
    let background: Target | null = null;
    if (accent !== null) {
      background = this.#backgroundTargetOf(backend);
      this.#frameAccent = accent;
      frame.pass(background, CLEAR_BLACK, this.#drawBackgroundPass);
    }
    this.#frameBackground = background;
    this.#frameView = end;
    this.#frameGlyphLevel = glyphLevel;
    frame.pass(target, CLEAR_BLACK, this.#drawViewPass);
    this.#frameBackground = null;
    this.#frameView = null;
    this.#frameAccent = null;
  }

  readonly #drawViewPass = (pass: PassRecorder): void => {
    const background = this.#frameBackground;
    if (background !== null) {
      pass.composite(background, this.#stageBox, FULL_UV, this.#css);
    }
    const end = this.#frameView;
    if (end !== null) {
      const { slide } = end;
      this.#drawSlide(
        pass,
        slide.layer,
        end.step,
        slide.hero,
        slide.gradient,
        null,
        null,
        this.#frameGlyphLevel,
      );
    }
  };

  readonly #drawTransitionPass = (pass: PassRecorder): void => {
    const id = this.#frameTransition;
    const uniforms = this.#frameTransitionUniforms;
    if (id !== null && uniforms !== null) {
      pass.transition(id, uniforms);
    }
  };

  /**
   * The overview at rest: every card in full, back to front, the current card from its slide
   * and the others from their thumbnails, over the background.
   */
  #recordOverview(frame: FrameRecorder, backend: StageBackend): void {
    const css = this.#css;
    const camera = deckCamera(this.#deckSpace().overview, css, this.#cameraStorage);
    const cards = this.#cardList;
    cards.clear();
    const live = this.#liveList;
    live.length = 0;
    const current = this.#current;
    if (current !== null) {
      const card = this.#liveCardFrame();
      const targets = this.#cardTargets.get(backend, card.target);
      const { step } = current.layer;
      if (this.#overviewCard !== targets.from) {
        const end = this.#end(current, step);
        this.#composeCard(frame, targets.from, card, end, this.#glyphLevel(this.#frameNow));
        this.#overviewCard = targets.from;
      }
      overviewLiveCard(
        camera,
        this.#poseOf(current, step),
        card,
        targets.from.texture,
        REST_ENERGY,
        current.gradient,
        cards,
      );
      live.push(livePosition(this.#liveFrom, current.layer.slide.index, step));
    }
    this.#appendThumbnailsSeen(camera, live, OVERVIEW_OPACITY, REST_ENERGY, cards);
    this.#recordCanvas(frame, backend, this.#blendAccentAt(this.#frameNow), this.#drawsOf(cards));
  }

  /** Adds to `into` the cards with a thumbnail, but `live`, as `camera` sees them. */
  #appendThumbnailsSeen(
    camera: DeckCamera,
    live: readonly Position[],
    opacity: number,
    energy: number,
    into: CardList,
  ): void {
    const thumbnails = this.#thumbnailList;
    thumbnails.clear();
    const cards = thumbnailCards(
      this.#thumbnails,
      this.#deckSpace(),
      live,
      this.#gradients,
      thumbnails,
    );
    thumbnailDraws(camera, cards, this.#thumbnailQuad(), opacity, energy, into);
  }

  /**
   * Records the background in `accent` (black before the first slide), then the canvas pass:
   * the background scaled up and, over it, `cards`, or the current slide at rest without them.
   */
  #recordCanvas(
    frame: FrameRecorder,
    backend: StageBackend,
    accent: AccentUniforms | null,
    cards: readonly CardDraw[] | null,
  ): void {
    let background: Target | null = null;
    if (accent !== null) {
      background = this.#backgroundTargetOf(backend);
      this.#frameAccent = accent;
      frame.pass(background, CLEAR_BLACK, this.#drawBackgroundPass);
    }
    this.#frameBackground = background;
    this.#frameCards = cards;
    frame.pass('canvas', CLEAR_BLACK, this.#drawCanvasPass);
    this.#frameBackground = null;
    this.#frameCards = null;
    this.#frameAccent = null;
  }

  readonly #drawBackgroundPass = (pass: PassRecorder): void => {
    const accent = this.#frameAccent;
    if (accent !== null) {
      pass.background(this.#background.timeMs, accent, this.#background.pointer);
    }
  };

  readonly #drawCanvasPass = (pass: PassRecorder): void => {
    const background = this.#frameBackground;
    if (background !== null) {
      pass.composite(background, this.#stageBox, FULL_UV, this.#css);
    }
    const cards = this.#frameCards;
    const tone = this.#frameTone;
    if (cards !== null && tone !== null) {
      pass.effect(tone, cards, this.#css);
      return;
    }
    if (cards !== null) {
      pass.cards(cards, this.#css);
      return;
    }
    const current = this.#current;
    if (current !== null) {
      const { layer } = current;
      this.#drawSlide(
        pass,
        layer,
        layer.step,
        current.hero,
        current.gradient,
        null,
        null,
        this.#frameGlyphLevel,
      );
    }
  };

  /** The background's half-resolution target, made anew when its size changes. */
  #backgroundTargetOf(backend: StageBackend): Target {
    const css = this.#css;
    const density = css.width > 0 ? this.#backing.width / css.width : 1;
    const size = backgroundBufferSize(css.width, css.height, density, this.#backgroundSize);
    const target = this.#backgroundTarget;
    if (target !== null && target.width === size.width && target.height === size.height) {
      return target;
    }
    if (target !== null) {
      backend.deleteTarget(target);
    }
    this.#backgroundTarget = backend.createTarget(size);
    return this.#backgroundTarget;
  }

  /**
   * Composes the card `end` into the card target `target` laid out as `card`: its step over
   * transparency, without the background, faded across the bleed, with its mip chain.
   */
  #composeCard(
    frame: FrameRecorder,
    target: Target,
    card: CardFrame,
    end: MoveEnd,
    glyphLevel: number,
  ): void {
    this.#composeEnd = end;
    this.#composeFrame = card;
    this.#composeGlyphLevel = glyphLevel;
    try {
      frame.pass(target, CLEAR_TRANSPARENT, this.#drawComposedCard);
    } finally {
      this.#composeEnd = null;
      this.#composeFrame = null;
    }
    frame.fadeBleed(target, card);
    frame.generateMips(target);
  }

  /** Draws the card #composeCard composes into its target's pass. */
  readonly #drawComposedCard = (pass: PassRecorder): void => {
    const end = this.#composeEnd;
    const card = this.#composeFrame;
    if (end === null || card === null) {
      return;
    }
    const { slide, step } = end;
    this.#drawSlide(
      pass,
      slide.layer,
      step,
      slide.hero,
      slide.gradient,
      card,
      null,
      this.#composeGlyphLevel,
    );
  };

  /** Composes a thumbnail as the still frame shows its card: the slab at rest, the glyph lit. */
  readonly #composeThumbnail: CardComposer = (pass, layer, step, frame) => {
    const canvas = this.#canvas;
    const hero = canvas === null ? null : measureHero(layer, canvas, this.#css);
    this.#drawSlide(
      pass,
      layer,
      step,
      hero,
      slideGradient(layer.slide),
      frame,
      STILL_LOOK,
      FULL_GLYPH_LEVEL,
    );
  };

  /**
   * Draws step `step` of `layer` into `pass`: on its hero step, the hero effect (the slab, or
   * the glyph at `glyphLevel`) under the step's snapshot. Into a card target laid out as `card`,
   * the stage rectangle starts at the bleed; onto the canvas (`card` null), at its corner. The
   * slab turns toward the eased pointer and shines at the background's time, unless `look`
   * fixes both.
   */
  #drawSlide(
    pass: PassRecorder,
    layer: PageLayer,
    step: number,
    hero: HeroBox | null,
    gradient: EffectColors,
    card: CardFrame | null,
    look: Look | null,
    glyphLevel: number,
  ): void {
    const css = card?.css ?? this.#css;
    const dx = card?.bleedPx.x ?? 0;
    const dy = card?.bleedPx.y ?? 0;
    const element = layer.hero;
    // The one condition under which a frame draws a hero, and so builds a glyph's field.
    if (step === HERO_STEP && element !== null && hero !== null) {
      const box = moved(hero.box, dx, dy, this.#movedHero);
      if (layer.variant === 'keynote') {
        const pointer = look?.pointer ?? this.#slabPointer;
        slabPose(pointer, this.#slabPose);
        writeLight(pointer, this.#slabLight);
        const timeMs = look?.timeMs ?? this.#background.timeMs;
        const frame = (this.#slabFrame ??= {
          element,
          box,
          unitPx: hero.unitPx,
          pose: this.#slabPose,
          light: this.#slabLight,
          colors: gradient,
          timeMs,
          canvas: css,
        });
        frame.element = element;
        frame.box = box;
        frame.unitPx = hero.unitPx;
        frame.colors = gradient;
        frame.timeMs = timeMs;
        frame.canvas = css;
        pass.slab(frame);
      } else {
        const frame = (this.#glyphFrame ??= {
          element,
          box,
          unitPx: hero.unitPx,
          colors: gradient,
          level: glyphLevel,
          canvas: css,
        });
        frame.element = element;
        frame.box = box;
        frame.unitPx = hero.unitPx;
        frame.colors = gradient;
        frame.level = glyphLevel;
        frame.canvas = css;
        pass.glyph(frame);
      }
    }
    const stepElement = layer.steps[step];
    const snapshot =
      stepElement === undefined ? null : (this.#backend?.store.snapshot(stepElement) ?? null);
    if (snapshot !== null) {
      const box = moved(this.#stageBox, dx, dy, this.#movedStage);
      pass.composite(snapshot.texture, box, snapshot.extent, css);
    }
  }
}
