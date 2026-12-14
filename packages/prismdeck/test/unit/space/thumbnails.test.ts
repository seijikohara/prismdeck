// @vitest-environment happy-dom
import { makeDeck } from '../deck/decks.ts';
import { DRAWABLE } from '../../../src/runtime/detect.ts';
import type { Position } from '../../../src/runtime/deck/position.ts';
import type {
  ElementSnapshot,
  ElementTextureStore,
  PassRecorder,
  Target,
} from '../../../src/runtime/stage/backend.ts';
import {
  CARD_BLEED,
  THUMBNAIL_BUDGET_BYTES,
  THUMBNAIL_MIN_SIZE,
  THUMBNAIL_SIZE,
} from '../../../src/runtime/stage/constants.ts';
import type { PageLayer } from '../../../src/runtime/stage/page-layer.ts';
import type { DeckData } from '../../../src/deck-data.ts';
import {
  type DeckSpace,
  arrange,
  deckPerspectivePx,
} from '../../../src/runtime/stage/space/arrangement.ts';
import {
  CardList,
  cardFrame,
  deckCamera,
  deckCameraStorage,
  slideGradient,
} from '../../../src/runtime/stage/space/card-pass.ts';
import { NO_TURN, type Pose } from '../../../src/runtime/stage/space/math.ts';
import {
  type CardComposer,
  THUMBNAILS_ATTRIBUTE,
  THUMBNAIL_SHELF_CLASS,
  ThumbnailList,
  type ThumbnailSet,
  type ThumbnailStudio,
  Thumbnails,
  captureOrder,
  thumbnailBytes,
  thumbnailCards,
  thumbnailDraws,
  thumbnailFrame,
  thumbnailStageSize,
} from '../../../src/runtime/stage/space/thumbnails.ts';
import { type TexelSize, mipLevels, textureExtent } from '../../../src/runtime/stage/texels.ts';
import type { ViewState } from '../../../src/runtime/stage/types.ts';

const STAGE = { width: 1920, height: 1080 };
/** Steps of each slide of the test deck. */
const STEPS = [1, 2, 1, 3, 1, 2, 1];
const CARDS = STEPS.reduce((sum, steps) => sum + steps, 0);
const DECK = makeDeck(STEPS.map((steps) => ({ steps })));
/** The gradient of each slide of the test deck. */
const GRADIENTS = DECK.slides.map(slideGradient);
/** The slide the stage rests on in most tests. */
const MIDDLE = 3;

/** Distance between neighboring slides of LINE_SPACE, and of a step card below the one above. */
const SLIDE_SPACING_PX = 4000;
const STEP_DROP_PX = 1350;

/** Slides in a row, slide i at i × SLIDE_SPACING_PX, so the nearest of slide i are i ∓ 1. */
const LINE_SPACE: DeckSpace = {
  cards: STEPS.map((steps, slide) =>
    Array.from({ length: steps }, (_, step) => ({
      position: [slide * SLIDE_SPACING_PX, step * STEP_DROP_PX, 0] as const,
      rotation: NO_TURN,
      scale: 1,
    })),
  ),
  overview: { position: [0, 0, 0], rotation: NO_TURN, scale: 1 },
};

function cardPose(space: DeckSpace, { slide, step }: Position): Pose {
  const pose = space.cards[slide]?.[step];
  if (pose === undefined) {
    throw new RangeError(`no card ${slide}/${step}`);
  }
  return pose;
}

/** Every card of the test deck, slide by slide. */
const EVERY_CARD: readonly Position[] = STEPS.flatMap((steps, slide) =>
  Array.from({ length: steps }, (_, step) => ({ slide, step })),
);

const KEYNOTE_ON_MIDDLE: ViewState = { slide: MIDDLE, step: 0, variant: 'keynote' };

/** A store whose every uploaded element holds a snapshot. */
function fakeStore(): ElementTextureStore {
  const shown = new Set<Element>();
  return {
    upload(element) {
      shown.add(element);
      return true;
    },
    snapshot(element): ElementSnapshot | null {
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- a tag, never drawn
      const texture = { label: 'snapshot' } as unknown as GPUTexture;
      return shown.has(element)
        ? { texture, extent: textureExtent({ width: 1, height: 1 }), version: 1 }
        : null;
    },
    release(element) {
      shown.delete(element);
    },
    reset() {
      shown.clear();
    },
  };
}

/** Targets the fake studio has made, which name their textures. */
let targetsMade = 0;

function fakeTarget(size: TexelSize): Target {
  targetsMade += 1;
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- a tag, compared only
  const texture = { label: `target ${targetsMade}` } as unknown as GPUTexture;
  return { texture, ...size };
}

// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the composer is a spy
const FAKE_PASS = { label: 'pass' } as unknown as PassRecorder;

interface Harness {
  readonly canvas: HTMLCanvasElement;
  readonly thumbnails: Thumbnails;
  readonly studio: {
    readonly store: ElementTextureStore;
    readonly upload: ReturnType<typeof vi.fn<ThumbnailStudio['upload']>>;
    readonly createTarget: ReturnType<typeof vi.fn<ThumbnailStudio['createTarget']>>;
    readonly deleteTarget: ReturnType<typeof vi.fn<ThumbnailStudio['deleteTarget']>>;
    readonly compose: ReturnType<typeof vi.fn<ThumbnailStudio['compose']>>;
    readonly release: ReturnType<typeof vi.fn<ThumbnailStudio['release']>>;
  };
  readonly composer: ReturnType<typeof vi.fn<CardComposer>>;
  resting: ViewState | null;
  studioReady: boolean;
}

/** The deck a harness captures and its cards on the stage. */
interface HarnessDeck {
  readonly deck: DeckData;
  readonly space: DeckSpace;
}

function harness(
  resting: ViewState | null = KEYNOTE_ON_MIDDLE,
  { deck, space }: HarnessDeck = { deck: DECK, space: LINE_SPACE },
): Harness {
  const canvas = document.createElement('canvas');
  document.body.append(canvas);
  const studio = {
    store: fakeStore(),
    // Every step of the slide uploads, unless a test says otherwise.
    upload: vi.fn<ThumbnailStudio['upload']>(
      (layer: PageLayer) => new Set(layer.steps.map((_, step) => step)),
    ),
    createTarget: vi.fn<ThumbnailStudio['createTarget']>(fakeTarget),
    deleteTarget: vi.fn<ThumbnailStudio['deleteTarget']>(),
    compose: vi.fn<ThumbnailStudio['compose']>((_target, _frame, draw) => {
      draw(FAKE_PASS);
    }),
    release: vi.fn<ThumbnailStudio['release']>((layer: PageLayer) => {
      layer.dispose();
    }),
  };
  const composer = vi.fn<CardComposer>();
  const state: Harness = {
    canvas,
    studio,
    composer,
    resting,
    studioReady: true,
    thumbnails: new Thumbnails({
      deck,
      resting: () => state.resting,
      space: () => space,
      stage: () => STAGE,
      studio: () => (state.studioReady ? studio : null),
      compose: composer,
    }),
  };
  state.thumbnails.attach(canvas, window);
  return state;
}

/** The card on the shelf, or null when the shelf is empty. */
function shelved({ canvas }: Harness): Position | null {
  const page = canvas.querySelector<HTMLElement>(`.${THUMBNAIL_SHELF_CLASS} > section.page`);
  return page === null
    ? null
    : { slide: Number(page.dataset.slide) - 1, step: Number(page.dataset.step) - 1 };
}

function shelfDrawables({ canvas }: Harness): Element[] {
  return [...canvas.querySelectorAll(`.${THUMBNAIL_SHELF_CLASS} [${DRAWABLE}]`)];
}

/** A paint that reports every drawable on the shelf, handled as the stage handles it. */
function paintShelf(h: Harness): void {
  h.thumbnails.notePaint(shelfDrawables(h));
  h.thumbnails.capture();
}

/** Lets the timer run and captures each card it shelves; the cards in the order shelved. */
function captureAll(h: Harness): Position[] {
  const order: Position[] = [];
  for (let round = 0; round <= CARDS; round += 1) {
    vi.runOnlyPendingTimers();
    const card = shelved(h);
    if (card === null) {
      break;
    }
    order.push(card);
    paintShelf(h);
  }
  return order;
}

function setFontsStatus(
  status: FontFaceSetLoadStatus,
  ready: Promise<unknown> = Promise.resolve(),
): void {
  // happy-dom has no FontFaceSet; the capture reads only its status and waits for `ready`.
  Object.defineProperty(document, 'fonts', { configurable: true, value: { status, ready } });
}

async function flush(): Promise<void> {
  for (let i = 0; i < 10; i += 1) {
    // oxlint-disable-next-line no-await-in-loop -- each turn drains one microtask hop
    await Promise.resolve();
  }
}

beforeEach(() => {
  vi.useFakeTimers();
  setFontsStatus('loaded');
});

afterEach(() => {
  vi.useRealTimers();
  document.body.replaceChildren();
});

describe('thumbnailStageSize', () => {
  test('fits the stage into 960x540 while the budget allows', () => {
    expect(thumbnailStageSize({ width: 1920, height: 1080 }, 20)).toEqual({
      width: 960,
      height: 540,
    });
    // A 16:10 screen is bound by the height.
    expect(thumbnailStageSize({ width: 1440, height: 900 }, 20)).toEqual({
      width: 864,
      height: 540,
    });
  });

  test('scales by sqrt(budget / needed) above 96 MB and stops at 240x135', () => {
    const s = thumbnailStageSize({ width: 1920, height: 1080 }, 60);
    expect(s.width).toBeLessThan(960);
    const needed = 60 * thumbnailBytes(THUMBNAIL_SIZE);
    expect(s.width).toBeCloseTo(
      THUMBNAIL_SIZE.width * Math.sqrt(THUMBNAIL_BUDGET_BYTES / needed),
      -1,
    );
    expect(thumbnailStageSize({ width: 1920, height: 1080 }, 1000)).toEqual(THUMBNAIL_MIN_SIZE);
  });

  test('every card of 60 slides with 4 steps each gets a thumbnail within the budget', () => {
    const size = thumbnailStageSize({ width: 1920, height: 1080 }, 240);
    expect(thumbnailBytes(size) * 240).toBeLessThanOrEqual(THUMBNAIL_BUDGET_BYTES);
    // About 315×177.
    expect(size.width).toBeGreaterThanOrEqual(300);
    expect(size.height).toBe(Math.round((size.width * 9) / 16));
  });

  test('keeps the decks of every count within the budget above the floor', () => {
    const over: number[] = [];
    for (let count = 1; count <= 400; count += 7) {
      const size = thumbnailStageSize(STAGE, count);
      const aboveFloor = size.width > THUMBNAIL_MIN_SIZE.width;
      if (aboveFloor && thumbnailBytes(size) * count > THUMBNAIL_BUDGET_BYTES) {
        over.push(count);
      }
    }
    expect(over).toEqual([]);
  });
});

describe('thumbnailBytes', () => {
  test('counts the bleed and the mip chain of an rgba8 target', () => {
    const size = { width: 960, height: 540 };
    const bleed = Math.round(CARD_BLEED * size.height);
    const width = size.width + 2 * bleed;
    const height = size.height + 2 * bleed;
    let texels = 0;
    for (let level = 0; level < mipLevels(width, height); level += 1) {
      texels += Math.max(1, width >> level) * Math.max(1, height >> level);
    }
    expect(thumbnailBytes(size)).toBe(texels * 4);
    // About 4 MB per card.
    expect(thumbnailBytes(size) / 2 ** 20).toBeCloseTo(3.7, 1);
  });
});

describe('thumbnailFrame', () => {
  test('draws over the quad of a live card of the same slide', () => {
    const live = cardFrame(STAGE, 1);
    const thumbnail = thumbnailFrame(STAGE, CARDS);
    expect(thumbnail.target.width - 2 * thumbnail.bleedTexels).toBe(THUMBNAIL_SIZE.width);
    expect(thumbnail.box.x).toBeCloseTo(live.box.x, 3);
    expect(thumbnail.box.y).toBeCloseTo(live.box.y, 3);
    expect(thumbnail.box.width).toBeCloseTo(live.box.width, 3);
    expect(thumbnail.box.height).toBeCloseTo(live.box.height, 3);
  });
});

describe('captureOrder', () => {
  test('captures the nearest cards first, step cards included', () => {
    const order = captureOrder(LINE_SPACE, cardPose(LINE_SPACE, { slide: MIDDLE, step: 0 }));
    expect(order.slice(0, 6)).toEqual([
      { slide: MIDDLE, step: 0 },
      { slide: MIDDLE, step: 1 },
      { slide: MIDDLE, step: 2 },
      { slide: MIDDLE - 1, step: 0 },
      { slide: MIDDLE + 1, step: 0 },
      { slide: MIDDLE - 2, step: 0 },
    ]);
    // Every card once.
    expect(order.toSorted((a, b) => a.slide - b.slide || a.step - b.step)).toEqual(EVERY_CARD);
  });

  test('measures from the step card the stage rests on', () => {
    const below = cardPose(LINE_SPACE, { slide: 1, step: 1 });
    expect(captureOrder(LINE_SPACE, below)[0]).toEqual({ slide: 1, step: 1 });
  });
});

describe('thumbnailCards and thumbnailDraws', () => {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- a tag, compared only
  const texture = { label: 'thumb' } as unknown as GPUTexture;
  const everyCard: ThumbnailSet = { texture: () => texture, done: CARDS, total: CARDS };

  test('lists every card with a thumbnail but the live ones', () => {
    const live = [
      { slide: 1, step: 1 },
      { slide: 2, step: 0 },
    ];
    const cards = thumbnailCards(everyCard, LINE_SPACE, live, GRADIENTS);
    expect(cards).toHaveLength(CARDS - live.length);
    const poses = cards.map((card) => card.pose);
    for (const card of live) {
      expect(poses).not.toContain(cardPose(LINE_SPACE, card));
    }
    expect(poses).toContain(cardPose(LINE_SPACE, { slide: 1, step: 0 }));
  });

  test('skips the cards that have no thumbnail yet', () => {
    const firstSteps: ThumbnailSet = {
      texture: (_slide, step) => (step === 0 ? texture : null),
      done: STEPS.length,
      total: CARDS,
    };
    expect(thumbnailCards(firstSteps, LINE_SPACE, [], GRADIENTS).map((card) => card.pose)).toEqual(
      LINE_SPACE.cards.map((stack) => stack[0]),
    );
  });

  test("gives each card its slide's gradient", () => {
    const gradients = STEPS.map((_, slide) => ({
      a: [slide / STEPS.length, 0, 0] as const,
      b: [0, 0, slide / STEPS.length] as const,
    }));
    const cards = thumbnailCards(everyCard, LINE_SPACE, [], gradients);
    expect(cards.map((card) => card.gradient)).toEqual(
      LINE_SPACE.cards.flatMap((stack, slide) => stack.map(() => gradients[slide])),
    );
  });

  test('draws each card in view at the opacity, its back alike, and leaves out one out of view', () => {
    const camera = deckCamera({ position: [0, 0, 0], rotation: NO_TURN, scale: 1 }, STAGE);
    const { box } = thumbnailFrame(STAGE, CARDS);
    const gradient = { a: [1, 0, 0], b: [0, 0, 1] } as const;
    const ahead = { pose: cardPose(LINE_SPACE, { slide: 0, step: 0 }), texture, gradient };
    const behind = {
      pose: {
        position: [0, 0, 2 * deckPerspectivePx(STAGE)] as const,
        rotation: NO_TURN,
        scale: 1,
      },
      texture,
      gradient,
    };
    const drawn = thumbnailDraws(camera, [ahead, behind], box, 0.6, 0.4);
    expect(drawn).toHaveLength(1);
    expect(drawn[0]).toMatchObject({
      face: texture,
      box,
      opacity: 0.6,
      back: 0.6,
      glow: { strength: 0.4, gradient },
    });
    expect(thumbnailDraws(camera, [ahead], box, 1, 0)[0]?.glow.strength).toBe(0);
  });

  test('frame after frame, list and draw the cards in the records of the frames before', () => {
    const storage = deckCameraStorage();
    const { box } = thumbnailFrame(STAGE, CARDS);
    const thumbnails = new ThumbnailList();
    const cards = new CardList();
    const camera = { position: [0, 0, 0] as const, rotation: NO_TURN, scale: 1 };
    /** One frame of the overview's other cards, with the cards of `live` left out. */
    const frameOf = (live: readonly Position[], opacity: number) => {
      thumbnails.clear();
      cards.clear();
      const listed = thumbnailCards(everyCard, LINE_SPACE, live, GRADIENTS, thumbnails);
      thumbnailDraws(deckCamera(camera, STAGE, storage), listed, box, opacity, 0, cards);
      return {
        listed: [...listed],
        drawn: [...cards.cards],
        views: cards.cards.map((card) => card.view),
      };
    };
    const first = frameOf([{ slide: 0, step: 0 }], 1);
    const second = frameOf([{ slide: 1, step: 0 }], 0.5);
    expect(second.listed).toHaveLength(first.listed.length);
    second.listed.forEach((card, index) => expect(card).toBe(first.listed[index]));
    expect(second.drawn.length).toBeGreaterThan(0);
    second.drawn.forEach((card, index) => expect(card).toBe(first.drawn[index]));
    second.views.forEach((view, index) => expect(view).toBe(first.views[index]));
    // Written again, the records hold what fresh ones would.
    const fresh = thumbnailCards(everyCard, LINE_SPACE, [{ slide: 1, step: 0 }], GRADIENTS);
    expect(second.listed).toEqual(fresh);
    expect(second.drawn).toEqual(thumbnailDraws(deckCamera(camera, STAGE), fresh, box, 0.5, 0));
  });
});

describe('Thumbnails', () => {
  test('captures the recap card of an end slide like every other step card', () => {
    const deck = makeDeck([
      { layout: 'cover' },
      { steps: 2 },
      { layout: 'end', steps: 1, recap: true },
    ]);
    const space = arrange('constellation', deck.slides, STAGE);
    const recapCard = { slide: 2, step: 1 };
    expect(captureOrder(space, cardPose(space, { slide: 0, step: 0 }))).toContainEqual(recapCard);
    const h = harness({ slide: 0, step: 0, variant: 'keynote' }, { deck, space });
    expect(h.thumbnails.total).toBe(5);
    h.thumbnails.start();
    const order = captureAll(h);
    expect(order).toHaveLength(5);
    expect(order).toContainEqual(recapCard);
    expect(h.thumbnails.texture(recapCard.slide, recapCard.step)).not.toBeNull();
    expect(h.canvas.getAttribute(THUMBNAILS_ATTRIBUTE)).toBe('5/5');
  });

  test('captures nothing until the deck fonts have been prefetched', () => {
    const h = harness();
    expect(h.thumbnails.total).toBe(CARDS);
    vi.runOnlyPendingTimers();
    expect(shelved(h)).toBeNull();
    expect(h.canvas.getAttribute(THUMBNAILS_ATTRIBUTE)).toBe(`0/${CARDS}`);
    h.thumbnails.start();
    vi.runOnlyPendingTimers();
    expect(shelved(h)).toEqual({ slide: MIDDLE, step: 0 });
  });

  test('captures one card at a time, the nearest first, one thumbnail per step card', () => {
    const h = harness();
    h.thumbnails.start();
    const order = captureAll(h);
    expect(order).toEqual(
      captureOrder(LINE_SPACE, cardPose(LINE_SPACE, { slide: MIDDLE, step: 0 })),
    );
    expect(h.thumbnails.done).toBe(CARDS);
    expect(h.canvas.getAttribute(THUMBNAILS_ATTRIBUTE)).toBe(`${CARDS}/${CARDS}`);
    expect(h.studio.compose).toHaveBeenCalledTimes(CARDS);
    expect(h.studio.createTarget).toHaveBeenCalledTimes(CARDS);
    expect(h.studio.release).toHaveBeenCalledTimes(CARDS);
    expect(h.canvas.querySelector(`.${THUMBNAIL_SHELF_CLASS}`)).toBeNull();
    for (const card of EVERY_CARD) {
      expect(
        h.thumbnails.texture(card.slide, card.step),
        `${card.slide}/${card.step}`,
      ).not.toBeNull();
    }
    expect(h.thumbnails.texture(0, 1)).toBeNull();
  });

  test('looks a thumbnail up by slide and step, through no keyed map, null outside the deck', () => {
    const h = harness();
    h.thumbnails.start();
    captureAll(h);
    const get = vi.spyOn(Map.prototype, 'get');
    for (const card of EVERY_CARD) {
      expect(h.thumbnails.texture(card.slide, card.step)).not.toBeNull();
    }
    expect(get).not.toHaveBeenCalled();
    get.mockRestore();
    expect(h.thumbnails.texture(-1, 0)).toBeNull();
    expect(h.thumbnails.texture(EVERY_CARD.length, 0)).toBeNull();
    expect(h.thumbnails.texture(MIDDLE, 99)).toBeNull();
  });

  test('composes each card into a target of the thumbnail frame, with the step it shows', () => {
    const h = harness();
    h.thumbnails.start();
    vi.runOnlyPendingTimers();
    paintShelf(h);
    const frame = thumbnailFrame(STAGE, CARDS);
    expect(h.studio.createTarget).toHaveBeenCalledWith(frame.target);
    const [target, composedFrame] = h.studio.compose.mock.calls[0] ?? [];
    expect(composedFrame).toEqual(frame);
    expect(target).toEqual(expect.objectContaining(frame.target));
    expect(h.composer).toHaveBeenCalledTimes(1);
    const [pass, layer, step, card] = h.composer.mock.calls[0] ?? [];
    expect(pass).toBe(FAKE_PASS);
    expect(layer?.slide.index).toBe(MIDDLE);
    expect(step).toBe(0);
    expect(card).toEqual(frame);
  });

  test('shelves the slide inert and hidden from assistive technology inside the canvas', () => {
    const h = harness();
    h.thumbnails.start();
    vi.runOnlyPendingTimers();
    const shelf = h.canvas.querySelector<HTMLElement>(`.${THUMBNAIL_SHELF_CLASS}`);
    expect(shelf?.parentElement).toBe(h.canvas);
    expect(shelf?.inert).toBe(true);
    expect(shelf?.getAttribute('aria-hidden')).toBe('true');
    expect(h.canvas.querySelectorAll(':scope > section.page')).toHaveLength(0);
  });

  test('waits until every drawable of the shelved slide has been painted', () => {
    const h = harness({ slide: 1, step: 1, variant: 'keynote' });
    h.thumbnails.start();
    vi.runOnlyPendingTimers();
    const [first] = shelfDrawables(h);
    h.thumbnails.notePaint(first === undefined ? [] : [first]);
    expect(h.thumbnails.capture()).toBe(false);
    expect(h.studio.compose).not.toHaveBeenCalled();
    h.thumbnails.notePaint(shelfDrawables(h));
    expect(h.thumbnails.capture()).toBe(true);
    expect(h.thumbnails.capture()).toBe(false);
    expect(h.studio.compose).toHaveBeenCalledTimes(1);
  });

  test('waits for the repaint while web fonts load, and asks for one once they have loaded', async () => {
    const h = harness();
    const requestPaint = vi.fn<() => void>();
    Object.defineProperty(h.canvas, 'requestPaint', { configurable: true, value: requestPaint });
    h.thumbnails.start();
    vi.runOnlyPendingTimers();
    const fonts = Promise.withResolvers<void>();
    setFontsStatus('loading', fonts.promise);
    paintShelf(h);
    paintShelf(h);
    expect(h.studio.compose).not.toHaveBeenCalled();
    setFontsStatus('loaded');
    fonts.resolve();
    await flush();
    expect(requestPaint).toHaveBeenCalledTimes(1);
    paintShelf(h);
    expect(h.studio.compose).toHaveBeenCalledTimes(1);
  });

  test('asks for no paint for fonts that load after the shelf was emptied', async () => {
    const h = harness();
    const requestPaint = vi.fn<() => void>();
    Object.defineProperty(h.canvas, 'requestPaint', { configurable: true, value: requestPaint });
    h.thumbnails.start();
    vi.runOnlyPendingTimers();
    const fonts = Promise.withResolvers<void>();
    setFontsStatus('loading', fonts.promise);
    paintShelf(h);
    h.resting = null;
    h.thumbnails.hold();
    fonts.resolve();
    await flush();
    expect(requestPaint).not.toHaveBeenCalled();
  });

  test('leaves a card whose step did not upload uncaptured, and takes it again at a later rest', () => {
    const h = harness();
    h.studio.upload.mockImplementationOnce(() => new Set<number>());
    h.thumbnails.start();
    const order = captureAll(h);
    expect(order[0]).toEqual({ slide: MIDDLE, step: 0 });
    expect(order.filter((card) => card.slide === MIDDLE && card.step === 0)).toHaveLength(1);
    expect(h.thumbnails.texture(MIDDLE, 0)).toBeNull();
    expect(h.thumbnails.done).toBe(CARDS - 1);
    expect(h.canvas.getAttribute(THUMBNAILS_ATTRIBUTE)).toBe(`${CARDS - 1}/${CARDS}`);

    h.resting = null;
    h.thumbnails.hold();
    h.resting = KEYNOTE_ON_MIDDLE;
    h.thumbnails.wake();
    expect(captureAll(h)).toEqual([{ slide: MIDDLE, step: 0 }]);
    expect(h.thumbnails.done).toBe(CARDS);
  });

  test('keeps the paints of the shelf out of what the stage counts as changed', () => {
    const h = harness();
    h.thumbnails.start();
    vi.runOnlyPendingTimers();
    const shown = document.createElement('section');
    h.canvas.append(shown);
    expect([...h.thumbnails.notePaint([...shelfDrawables(h), shown])]).toEqual([shown]);
  });

  test('stops capturing when a move starts, empties the shelf, and goes on at rest', () => {
    const h = harness();
    h.thumbnails.start();
    vi.runOnlyPendingTimers();
    const painted = shelfDrawables(h);
    h.resting = null;
    h.thumbnails.hold();
    expect(h.canvas.querySelector(`.${THUMBNAIL_SHELF_CLASS}`)).toBeNull();
    expect(h.studio.release).toHaveBeenCalledTimes(1);
    h.thumbnails.notePaint(painted);
    h.thumbnails.capture();
    h.thumbnails.wake();
    vi.runOnlyPendingTimers();
    expect(shelved(h)).toBeNull();
    expect(h.studio.compose).not.toHaveBeenCalled();

    h.resting = { slide: MIDDLE + 1, step: 0, variant: 'keynote' };
    h.thumbnails.wake();
    vi.runOnlyPendingTimers();
    expect(shelved(h)).toEqual({ slide: MIDDLE + 1, step: 0 });
  });

  test('holds a timer that fires while something moves', () => {
    const h = harness();
    h.thumbnails.start();
    h.resting = null;
    vi.runOnlyPendingTimers();
    expect(shelved(h)).toBeNull();
  });

  test('captures every card again after a lost device, without deleting the lost targets', () => {
    const h = harness();
    h.thumbnails.start();
    captureAll(h);
    h.studioReady = false;
    h.thumbnails.lose();
    expect(h.thumbnails.done).toBe(0);
    expect(h.canvas.getAttribute(THUMBNAILS_ATTRIBUTE)).toBe(`0/${CARDS}`);
    expect(h.thumbnails.texture(MIDDLE, 0)).toBeNull();
    expect(h.studio.deleteTarget).not.toHaveBeenCalled();

    h.studioReady = true;
    h.thumbnails.wake();
    expect(captureAll(h)).toHaveLength(CARDS);
    expect(h.studio.createTarget).toHaveBeenCalledTimes(2 * CARDS);
  });

  test('drops a capture in progress at a lost device without releasing through the studio', () => {
    const h = harness();
    h.thumbnails.start();
    vi.runOnlyPendingTimers();
    h.studioReady = false;
    h.thumbnails.lose();
    expect(h.canvas.querySelector(`.${THUMBNAIL_SHELF_CLASS}`)).toBeNull();
    expect(h.studio.release).not.toHaveBeenCalled();
  });

  test('frees every thumbnail and captures them again when the stage changes its CSS size', () => {
    const h = harness();
    h.thumbnails.start();
    captureAll(h);
    h.thumbnails.resize();
    expect(h.thumbnails.done).toBe(0);
    expect(h.studio.deleteTarget).toHaveBeenCalledTimes(CARDS);
    h.thumbnails.wake();
    expect(captureAll(h)).toHaveLength(CARDS);
    expect(h.thumbnails.done).toBe(CARDS);
  });

  test('keeps the thumbnails of the other variant until it captures each card again', () => {
    const h = harness();
    h.thumbnails.start();
    captureAll(h);
    const keynote = h.thumbnails.texture(MIDDLE - 1, 0);
    h.resting = { ...KEYNOTE_ON_MIDDLE, variant: 'monolith' };
    h.thumbnails.wake();
    expect(h.thumbnails.done).toBe(0);
    expect(h.thumbnails.texture(MIDDLE - 1, 0)).toBe(keynote);
    vi.runOnlyPendingTimers();
    const page = h.canvas.querySelector<HTMLElement>(`.${THUMBNAIL_SHELF_CLASS} > section.page`);
    expect(page?.dataset.layout).toBe('monolith');
    paintShelf(h);
    expect(captureAll(h)).toHaveLength(CARDS - 1);
    expect(h.thumbnails.done).toBe(CARDS);
    // Same size: each card's target is drawn again, not made anew.
    expect(h.studio.createTarget).toHaveBeenCalledTimes(CARDS);
  });

  test('frees every target and empties the shelf when disposed', () => {
    const h = harness();
    h.thumbnails.start();
    captureAll(h);
    h.thumbnails.wake();
    vi.runOnlyPendingTimers();
    h.thumbnails.dispose();
    expect(h.studio.deleteTarget).toHaveBeenCalledTimes(CARDS);
    expect(h.canvas.querySelector(`.${THUMBNAIL_SHELF_CLASS}`)).toBeNull();
    h.thumbnails.start();
    vi.runOnlyPendingTimers();
    expect(shelved(h)).toBeNull();
  });
});
