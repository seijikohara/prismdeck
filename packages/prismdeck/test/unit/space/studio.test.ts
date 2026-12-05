// @vitest-environment happy-dom
import { makeDeck } from '../deck/decks.ts';
import { DRAWABLE } from '../../../src/runtime/detect.ts';
import type {
  ElementSnapshot,
  ElementTextureStore,
  FrameRecorder,
  PassRecorder,
  StageBackend,
  Target,
  TargetOptions,
} from '../../../src/runtime/stage/backend.ts';
import { PageLayer } from '../../../src/runtime/stage/page-layer.ts';
import type { DeckSpace } from '../../../src/runtime/stage/space/arrangement.ts';
import { type CardFrame, cardFrame } from '../../../src/runtime/stage/space/card-pass.ts';
import { NO_TURN } from '../../../src/runtime/stage/space/math.ts';
import { studioOf } from '../../../src/runtime/stage/space/studio.ts';
import { THUMBNAIL_SHELF_CLASS, Thumbnails } from '../../../src/runtime/stage/space/thumbnails.ts';
import { type TexelSize, textureExtent } from '../../../src/runtime/stage/texels.ts';

const STAGE = { width: 1920, height: 1080 };
const DECK = makeDeck([{}, { steps: 3 }, {}]);
const CARD: CardFrame = cardFrame(STAGE, 0.5);

function tag(label: string): GPUTexture {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- a tag, compared only
  return { label } as unknown as GPUTexture;
}

// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the draws are spies
const PASS = { label: 'pass' } as unknown as PassRecorder;

/**
 * A stage backend that notes what the studio asks of it, in order. Its store holds a
 * snapshot of every element uploaded, except those in `blank`.
 */
function recordingBackend() {
  const calls: string[] = [];
  const made: { target: Target; mipmaps: boolean }[] = [];
  const deleted: Target[] = [];
  const released: Element[] = [];
  const blank = new Set<Element>();
  const shown = new Set<Element>();
  const store: ElementTextureStore = {
    upload(element, options) {
      calls.push(`upload mipmaps ${options.mipmaps}`);
      if (!blank.has(element)) {
        shown.add(element);
      }
      return true;
    },
    snapshot(element): ElementSnapshot | null {
      return shown.has(element)
        ? { texture: tag('snapshot'), extent: textureExtent({ width: 1, height: 1 }), version: 1 }
        : null;
    },
    release(element) {
      released.push(element);
      shown.delete(element);
    },
    reset() {
      shown.clear();
    },
  };
  const recorder: FrameRecorder = {
    pass(target, load, draw) {
      const into = target === 'canvas' ? 'canvas' : target.texture.label;
      calls.push(`pass ${into} ${load === 'keep' ? 'keep' : `clear ${load.clear.join(',')}`}`);
      draw(PASS);
    },
    generateMips(target) {
      calls.push(`generateMips ${target.texture.label}`);
    },
    fadeBleed(target, frame) {
      calls.push(`fadeBleed ${target.texture.label} ${frame.bleedTexels}`);
    },
    effect(t) {
      calls.push(`effect ${t}`);
    },
  };
  const backend: Pick<
    StageBackend,
    'store' | 'createTarget' | 'deleteTarget' | 'frame' | 'prepareCards'
  > = {
    store,
    createTarget(size: TexelSize, options: TargetOptions = {}): Target {
      const target = { texture: tag(`target ${made.length + 1}`), ...size };
      made.push({ target, mipmaps: options.mipmaps === true });
      calls.push(`createTarget ${target.texture.label}`);
      return target;
    },
    prepareCards(faces) {
      calls.push(`prepareCards ${faces.map(({ texture }) => texture.label).join(', ')}`);
    },
    deleteTarget(target) {
      deleted.push(target);
      calls.push(`deleteTarget ${target.texture.label}`);
    },
    frame(record) {
      calls.push('frame');
      record(recorder);
      calls.push('submit');
    },
  };
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the studio calls nothing else
  return { backend: backend as StageBackend, calls, made, deleted, released, blank };
}

function layerOf(store: ElementTextureStore): PageLayer {
  const canvas = document.createElement('canvas');
  document.body.append(canvas);
  return new PageLayer({
    canvas,
    deck: DECK,
    view: { slide: 1, step: 0, variant: 'keynote' },
    store,
  });
}

afterEach(() => {
  vi.useRealTimers();
  document.body.replaceChildren();
});

describe('studioOf', () => {
  test('uploads every drawable of the slide and reports the steps that hold a snapshot', () => {
    const fakes = recordingBackend();
    const studio = studioOf(fakes.backend);
    expect(studio.store).toBe(fakes.backend.store);
    const layer = layerOf(fakes.backend.store);
    const second = layer.steps[1];
    if (second === undefined) {
      throw new Error('the slide has three steps');
    }
    fakes.blank.add(second);
    expect(studio.upload(layer)).toEqual(new Set([0, 2]));
    expect(fakes.calls).toEqual(layer.drawables.map(() => 'upload mipmaps false'));
  });

  test('makes mipmapped targets through the backend, readied as card faces, and deletes them there', () => {
    const fakes = recordingBackend();
    const studio = studioOf(fakes.backend);
    const target = studio.createTarget(CARD.target);
    expect(fakes.made).toEqual([{ target, mipmaps: true }]);
    // Readied as it is made, outside any frame: a move draws it without making its group.
    expect(fakes.calls).toEqual(['createTarget target 1', 'prepareCards target 1']);
    studio.deleteTarget(target);
    expect(fakes.deleted).toEqual([target]);
  });

  test('composes a card over transparency, fades its bleed and fills its mip chain in one frame', () => {
    const fakes = recordingBackend();
    const studio = studioOf(fakes.backend);
    const target = studio.createTarget(CARD.target);
    fakes.calls.length = 0;
    const draw = vi.fn<(pass: PassRecorder) => void>();
    studio.compose(target, CARD, draw);
    expect(draw).toHaveBeenCalledWith(PASS);
    expect(fakes.calls).toEqual([
      'frame',
      'pass target 1 clear 0,0,0,0',
      `fadeBleed target 1 ${CARD.bleedTexels}`,
      'generateMips target 1',
      'submit',
    ]);
  });

  test('frees every texture of a slide released and takes it out', () => {
    const fakes = recordingBackend();
    const studio = studioOf(fakes.backend);
    const layer = layerOf(fakes.backend.store);
    studio.upload(layer);
    studio.release(layer);
    expect(fakes.released).toEqual(layer.drawables);
    expect(layer.root.isConnected).toBe(false);
  });

  test('frees each thumbnail target when the stage is disposed', () => {
    vi.useFakeTimers();
    Object.defineProperty(document, 'fonts', {
      configurable: true,
      value: { status: 'loaded', ready: Promise.resolve() },
    });
    const fakes = recordingBackend();
    const canvas = document.createElement('canvas');
    document.body.append(canvas);
    const space: DeckSpace = {
      cards: DECK.slides.map((slide, index) =>
        slide.steps.map((_, step) => ({
          position: [index * 4000, step * 1350, 0] as const,
          rotation: NO_TURN,
          scale: 1,
        })),
      ),
      overview: { position: [0, 0, 0], rotation: NO_TURN, scale: 1 },
    };
    const thumbnails = new Thumbnails({
      deck: DECK,
      resting: () => ({ slide: 0, step: 0, variant: 'keynote' }),
      space: () => space,
      stage: () => STAGE,
      studio: () => studioOf(fakes.backend),
      compose: () => undefined,
    });
    thumbnails.attach(canvas, window);
    thumbnails.start();
    for (let card = 0; card < thumbnails.total; card += 1) {
      vi.runOnlyPendingTimers();
      thumbnails.notePaint(canvas.querySelectorAll(`.${THUMBNAIL_SHELF_CLASS} [${DRAWABLE}]`));
      thumbnails.capture();
    }
    expect(thumbnails.done).toBe(thumbnails.total);
    const targets = fakes.made.map(({ target }) => target);
    expect(targets).toHaveLength(thumbnails.total);
    thumbnails.dispose();
    expect(
      fakes.deleted.toSorted((a, b) => a.texture.label.localeCompare(b.texture.label)),
    ).toEqual(targets.toSorted((a, b) => a.texture.label.localeCompare(b.texture.label)));
  });
});
