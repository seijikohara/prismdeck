import { stubGpuGlobals } from '../../fakes/gpu.ts';
import { CAMERA_NEAR_W } from '../../../src/runtime/stage/constants.ts';
import {
  CARD_BACK_ALPHA,
  CARD_BACK_RGB,
  CARD_BACK_RIM_ALPHA,
  CARD_BACK_RIM_PX,
  CARD_BACK_RIM_RGB,
  type CardDraw,
  type CardGlow,
  type CardView,
  cardDraws,
  cardFrame,
  deckCamera,
  viewCard,
} from '../../../src/runtime/stage/space/card-pass.ts';
import { DEGREE, type Pose, composePose } from '../../../src/runtime/stage/space/math.ts';
import {
  BLEED_UNIFORM_BYTES,
  CARD_AT,
  CARD_UNIFORM_BYTES,
  type CardEffect,
  CardsPass,
  LAYER_SIDES,
  MASK_SIDES,
  cardBackKey,
  cardBleedKey,
  cardFaceKey,
  cardKeys,
  cardMaskedFaceKey,
  cardSplitBackKey,
  cardSplitFaceKey,
  effectCardKeys,
} from '../../../src/runtime/stage/webgpu/cards.ts';
import type {
  PipelineCache,
  PipelineKey,
  StageProgram,
} from '../../../src/runtime/stage/webgpu/pipelines.ts';
import type { UniformRing } from '../../../src/runtime/stage/webgpu/uniforms.ts';

const CANVAS_FORMAT: GPUTextureFormat = 'bgra8unorm';
const STAGE = { width: 1920, height: 1080 };
const BOX = { x: -0.05, y: -0.1, width: 1.1, height: 1.2 };
const FLOATS = CARD_UNIFORM_BYTES / Float32Array.BYTES_PER_ELEMENT;
/** The depth terms of an effect layer: near w, scale, tolerance, and a pad. */
const LAYER_DEPTH = Float32Array.of(0.1, 2, 0.001, 0);
/** The edge glow of the test draws: halfway, in a gradient whose channels tell them apart. */
const GLOW: CardGlow = { strength: 0.5, gradient: { a: [0.1, 0.2, 0.3], b: [0.4, 0.5, 0.6] } };

beforeEach(() => {
  stubGpuGlobals();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** A view whose transform holds first, first + 1, …, so the block shows where it went. */
function viewOf(first: number): CardView {
  return {
    transform: new Float32Array(Array.from({ length: 16 }, (_, index) => first + index)),
    front: true,
    depth: 1,
    nearest: 1,
  };
}

function faceOf(name: string): GPUTexture {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- a tag, compared only
  return { label: name, createView: () => ({ of: name }) } as unknown as GPUTexture;
}

const EFFECT: CardEffect = {
  cells: faceOf('cells'),
  progress: 0.25,
  depth: faceOf('layer depth'),
  layerDepth: LAYER_DEPTH,
};

/**
 * The block a face draw pushes: its transform, quad, canvas, the card's size, the bleed past
 * the card, its opacity and its edge glow.
 */
function faceBlock(view: CardView, opacity: number, glow: CardGlow = GLOW): Float32Array {
  const block = new Float32Array(FLOATS);
  block.set(view.transform, 0);
  block.set([BOX.x, BOX.y, BOX.width, BOX.height], 16);
  block.set([STAGE.width, STAGE.height], 20);
  block.set([STAGE.width, STAGE.height], 22);
  block.set([-BOX.x * STAGE.width, -BOX.y * STAGE.height], 24);
  block[27] = opacity;
  block.set(glow.gradient.a, 44);
  block[47] = glow.strength;
  block.set(glow.gradient.b, 48);
  return block;
}

/** The block a back draw pushes: a face's, the rim and the plate. */
function backBlock(view: CardView, strength: number): Float32Array {
  const block = faceBlock(view, strength);
  block[26] = CARD_BACK_RIM_PX;
  block.set([...CARD_BACK_RGB.map((channel) => channel * CARD_BACK_ALPHA), CARD_BACK_ALPHA], 28);
  block.set(
    [...CARD_BACK_RIM_RGB.map((channel) => channel * CARD_BACK_RIM_ALPHA), CARD_BACK_RIM_ALPHA],
    32,
  );
  return block;
}

/** Sets what a draw among an effect layer pushes past a plain draw. */
function withLayer(block: Float32Array, side: number, mask = 0, progress = 0): Float32Array {
  block[36] = mask;
  block[37] = progress;
  block[38] = side;
  block.set(LAYER_DEPTH, 40);
  return block;
}

interface RecordedDraw {
  readonly pipeline: unknown;
  readonly groups: readonly unknown[];
  readonly offsets: readonly number[];
  readonly vertices: number;
}

/** A CardsPass on fakes whose pipelines are `built`, and what they saw. */
function fakes(built = true) {
  const pushes: Float32Array[] = [];
  const draws: RecordedDraw[] = [];
  const asked: PipelineKey[] = [];
  const samplers: GPUSamplerDescriptor[] = [];
  const made: (string | undefined)[] = [];
  const device = {
    createSampler(descriptor: GPUSamplerDescriptor): object {
      samplers.push(descriptor);
      return { sampler: descriptor.label };
    },
    createBindGroup(descriptor: GPUBindGroupDescriptor): object {
      made.push(descriptor.label);
      return { group: descriptor.label, entries: [...descriptor.entries].length };
    },
  };
  const layouts = new Map<string, object>();
  const pipelines = {
    get(key: PipelineKey): object | null {
      asked.push(key);
      return built ? { pipeline: key.program.label } : null;
    },
    bindGroupLayout(program: StageProgram, index: number): object {
      const name = `${program.label} ${index}`;
      const layout = layouts.get(name) ?? { layout: name };
      layouts.set(name, layout);
      return layout;
    },
  };
  const ring = {
    buffer: {},
    pushes,
    push(data: Float32Array): number {
      pushes.push(data.slice());
      return pushes.length * 256;
    },
    // The ring of these tests never grows.
    onGrow: (): void => undefined,
  };
  let groups: unknown[] = [];
  let offsets: readonly number[] = [];
  let pipeline: unknown = null;
  const encoder = {
    setPipeline(value: unknown): void {
      pipeline = value;
    },
    setBindGroup(
      index: number,
      group: unknown,
      dynamicOffsets: Iterable<number> = [],
      start = 0,
      length?: number,
    ): void {
      groups[index] = group;
      if (index === 0) {
        const all = [...dynamicOffsets];
        offsets = all.slice(start, length === undefined ? undefined : start + length);
      }
    },
    draw(vertices: number): void {
      draws.push({ pipeline, groups, offsets, vertices });
      groups = [];
    },
  };
  /* oxlint-disable typescript/no-unsafe-type-assertion -- the pass calls nothing else */
  const pass = new CardsPass(
    { device: device as unknown as GPUDevice },
    pipelines as unknown as PipelineCache,
    ring as unknown as UniformRing,
  );
  const recorder = encoder as unknown as GPURenderPassEncoder;
  /* oxlint-enable typescript/no-unsafe-type-assertion */
  return { pass, recorder, ring, draws, asked, samplers, made };
}

describe('the card pipelines', () => {
  test('draws faces and backs over their target, and multiplies a card target by the fade', () => {
    expect(cardFaceKey(CANVAS_FORMAT)).toMatchObject({ blend: 'over', format: CANVAS_FORMAT });
    expect(cardBackKey(CANVAS_FORMAT)).toMatchObject({ blend: 'over', format: CANVAS_FORMAT });
    expect(cardBleedKey('rgba8unorm')).toMatchObject({ blend: 'multiply', format: 'rgba8unorm' });
    expect(cardKeys(CANVAS_FORMAT)).toEqual([
      cardFaceKey(CANVAS_FORMAT),
      cardBackKey(CANVAS_FORMAT),
      cardBleedKey('rgba8unorm'),
    ]);
  });

  test('draws faces and backs on the stage quad, the fade on the fullscreen triangle', () => {
    for (const { program } of [cardFaceKey(CANVAS_FORMAT), cardBackKey(CANVAS_FORMAT)]) {
      expect(program.code).toContain('fn quadVertex(');
      expect(program.topology).toBe('triangle-strip');
    }
    expect(cardFaceKey(CANVAS_FORMAT).program.fragmentEntry).toBe('face');
    expect(cardBackKey(CANVAS_FORMAT).program.fragmentEntry).toBe('back');
    const bleed = cardBleedKey('rgba8unorm').program;
    expect(bleed.code).toContain('fn fullscreen(');
    expect(bleed.topology).toBe('triangle-list');
    expect(bleed.fragmentEntry).toBe('fadeBleed');
  });

  test('splits the cards among an effect layer by its depth; the effect builds those pipelines', () => {
    const entries = new Map([
      [cardMaskedFaceKey(CANVAS_FORMAT), 'maskedFace'],
      [cardSplitFaceKey(CANVAS_FORMAT), 'splitFace'],
      [cardSplitBackKey(CANVAS_FORMAT), 'splitBack'],
    ]);
    expect(effectCardKeys(CANVAS_FORMAT)).toEqual([...entries.keys()]);
    for (const [key, entry] of entries) {
      expect(key.program.code).toContain('fn keptBesideLayer(');
      expect(key.program.fragmentEntry).toBe(entry);
      expect(cardKeys(CANVAS_FORMAT)).not.toContainEqual(key);
    }
    const code = cardMaskedFaceKey(CANVAS_FORMAT).program.code;
    expect(code).toContain(`const LAYER_BEHIND: f32 = ${LAYER_SIDES.behind}.0;`);
    expect(code).toContain(`const LAYER_FRONT: f32 = ${LAYER_SIDES.front}.0;`);
    expect(code).toContain(`const MASK_FROM: f32 = ${MASK_SIDES.from}.0;`);
    expect(code).toContain(`const MASK_TO: f32 = ${MASK_SIDES.to}.0;`);
  });

  test('decides on a layer fragment before it reads the face, with the derivatives taken first', () => {
    for (const key of [cardSplitFaceKey(CANVAS_FORMAT), cardMaskedFaceKey(CANVAS_FORMAT)]) {
      const { code, fragmentEntry } = key.program;
      const entry = code.slice(code.indexOf(`fn ${fragmentEntry}(`));
      expect(entry).not.toContain('textureSample(');
      expect(entry.indexOf('discard;')).toBeGreaterThan(entry.indexOf('faceReading('));
      expect(entry.indexOf('keptFaceColor(reading)')).toBeGreaterThan(entry.indexOf('discard;'));
    }
  });
});

/** Bytes and alignment of the WGSL types of the Card block. */
const WGSL_TYPES: Readonly<Record<string, { readonly size: number; readonly align: number }>> = {
  f32: { size: 4, align: 4 },
  vec2f: { size: 8, align: 8 },
  vec3f: { size: 12, align: 16 },
  vec4f: { size: 16, align: 16 },
  mat4x4f: { size: 64, align: 16 },
};

/** The members of the WGSL struct `name` in `code` at their offsets in floats, and its size in bytes. */
function structLayout(
  code: string,
  name: string,
): { offsets: Record<string, number>; bytes: number } {
  const body = new RegExp(`struct ${name} \\{([^}]*)\\}`).exec(code)?.[1];
  if (body === undefined) {
    throw new Error(`no struct ${name}`);
  }
  const offsets: Record<string, number> = {};
  let at = 0;
  let align = 1;
  for (const [, member = '', type = ''] of body.matchAll(/^\s*(\w+): (\w+),/gm)) {
    const layout = WGSL_TYPES[type];
    if (layout === undefined) {
      throw new Error(`no layout for ${type}`);
    }
    at = Math.ceil(at / layout.align) * layout.align;
    offsets[member] = at / Float32Array.BYTES_PER_ELEMENT;
    at += layout.size;
    align = Math.max(align, layout.align);
  }
  return { offsets, bytes: Math.ceil(at / align) * align };
}

describe('the Card block', () => {
  test('lays out its members as the WGSL struct does', () => {
    const { offsets, bytes } = structLayout(cardFaceKey(CANVAS_FORMAT).program.code, 'Card');
    expect(CARD_AT).toEqual(offsets);
    expect(CARD_UNIFORM_BYTES).toBe(bytes);
    expect(Object.keys(offsets)).toEqual(expect.arrayContaining(['glow', 'glowA', 'glowB']));
  });

  test("writes the glow at its strength in the slide's gradient, and none at rest", () => {
    const { pass, recorder, ring } = fakes();
    const at = (strength: number): CardDraw => ({
      kind: 'face',
      face: faceOf('to'),
      view: viewOf(1),
      box: BOX,
      opacity: 1,
      glow: { ...GLOW, strength },
    });
    pass.draw(recorder, CANVAS_FORMAT, [at(0), at(0.8)], STAGE);
    const [rest, moving] = ring.pushes;
    expect(rest?.[CARD_AT.glow]).toBe(0);
    expect(moving?.[CARD_AT.glow]).toBeCloseTo(0.8, 6);
    expect([...(moving?.subarray(CARD_AT.glowA, CARD_AT.glowA + 3) ?? [])]).toEqual([
      ...Float32Array.from(GLOW.gradient.a),
    ]);
    expect([...(moving?.subarray(CARD_AT.glowB, CARD_AT.glowB + 3) ?? [])]).toEqual([
      ...Float32Array.from(GLOW.gradient.b),
    ]);
  });

  test('draws the edge glow in every face and back', () => {
    // The masked face's program holds every entry point of the cards drawn on the stage quad.
    const { code } = cardMaskedFaceKey(CANVAS_FORMAT).program;
    const body = (name: string): string => {
      const start = code.indexOf(`fn ${name}(`);
      return code.slice(start, code.indexOf('\n}\n', start));
    };
    expect(body('backColor')).toContain('glowColor(');
    const faces = ['face', 'splitFace', 'maskedFace'];
    expect(faces.filter((entry) => !body(entry).includes('glowColor('))).toEqual([]);
    const backs = ['back', 'splitBack'];
    expect(backs.filter((entry) => !body(entry).includes('backColor('))).toEqual([]);
  });
});

describe('CardsPass', () => {
  test('reads the faces trilinearly and anisotropically', () => {
    const { samplers } = fakes();
    expect(samplers).toHaveLength(1);
    expect(samplers[0]).toMatchObject({
      mipmapFilter: 'linear',
      minFilter: 'linear',
      magFilter: 'linear',
      maxAnisotropy: 16,
    });
  });

  test('pushes a face over its quad through its view at its opacity', () => {
    const { pass, recorder, ring, draws } = fakes();
    const draw: CardDraw = {
      kind: 'face',
      face: faceOf('to'),
      view: viewOf(1),
      box: BOX,
      opacity: 0.75,
      glow: GLOW,
    };
    pass.draw(recorder, CANVAS_FORMAT, [draw], STAGE);
    expect(ring.pushes).toEqual([faceBlock(viewOf(1), 0.75)]);
    expect(draws).toEqual([
      {
        pipeline: { pipeline: 'card face' },
        groups: [
          { group: 'card face frame', entries: 2 },
          { group: 'card face texture', entries: 1 },
        ],
        offsets: [256],
        vertices: 4,
      },
    ]);
  });

  test('pushes a back with the plate, its rim and the bleed past the card', () => {
    const { pass, recorder, ring, draws } = fakes();
    pass.draw(
      recorder,
      CANVAS_FORMAT,
      [{ kind: 'back', view: viewOf(2), box: BOX, strength: 0.5, glow: GLOW }],
      STAGE,
    );
    expect(ring.pushes).toEqual([backBlock(viewOf(2), 0.5)]);
    expect(draws).toEqual([
      {
        pipeline: { pipeline: 'card back' },
        groups: [{ group: 'card back frame', entries: 1 }],
        offsets: [256],
        vertices: 4,
      },
    ]);
  });

  test('draws allocate no arrays', () => {
    const { pass, recorder, ring } = fakes();
    const back: CardDraw = { kind: 'back', view: viewOf(2), box: BOX, strength: 0.5, glow: GLOW };
    const face: CardDraw = {
      kind: 'face',
      face: faceOf('to'),
      view: viewOf(1),
      box: BOX,
      opacity: 1,
      glow: GLOW,
    };
    const frame = [back, face];
    // The first draw of a texture makes its bind group once.
    pass.draw(recorder, CANVAS_FORMAT, frame, STAGE);
    ring.pushes.length = 0;
    const concat = vi.spyOn(Array.prototype, 'concat');
    const from = vi.spyOn(Array, 'from');
    const of = vi.spyOn(Array, 'of');
    const set = vi.spyOn(Float32Array.prototype, 'set');
    pass.draw(recorder, CANVAS_FORMAT, frame, STAGE);
    pass.draw(recorder, CANVAS_FORMAT, frame, STAGE);
    expect(concat).not.toHaveBeenCalled();
    expect(from).not.toHaveBeenCalled();
    expect(of).not.toHaveBeenCalled();
    // No block is written from an array made for it.
    expect(set.mock.calls.filter(([source]) => Array.isArray(source))).toEqual([]);
    expect(ring.pushes[0]).toEqual(ring.pushes[2]);
    expect(ring.pushes[1]).toEqual(ring.pushes[3]);
  });

  test('a card seen from behind draws the back plate, never its page', () => {
    const { pass, recorder, draws } = fakes();
    const camera = deckCamera({ position: [0, 0, 0], rotation: [0, 0, 0], scale: 1 }, STAGE);
    const frame = cardFrame(STAGE, 1);
    const turned: Pose = composePose(camera.pose, {
      position: [0, 0, -2000],
      rotation: [0, 180 * DEGREE, 0],
      scale: 1,
    });
    const view = viewCard(camera, turned, frame.box);
    if (view === null || view.nearest < CAMERA_NEAR_W) {
      throw new Error('the card is in view');
    }
    expect(view.front).toBe(false);
    pass.draw(
      recorder,
      CANVAS_FORMAT,
      cardDraws({ view, face: faceOf('page'), box: frame.box, opacity: 1, back: 1, glow: GLOW }),
      STAGE,
    );
    expect(draws.map((draw) => draw.pipeline)).toEqual([{ pipeline: 'card back' }]);
    expect(draws.flatMap((draw) => draw.groups)).not.toContainEqual(
      expect.objectContaining({ group: 'card face texture' }),
    );
  });

  test('draws in the order given, each at its own offset', () => {
    const { pass, recorder, draws } = fakes();
    pass.draw(
      recorder,
      CANVAS_FORMAT,
      [
        { kind: 'back', view: viewOf(0), box: BOX, strength: 1, glow: GLOW },
        { kind: 'face', face: faceOf('from'), view: viewOf(0), box: BOX, opacity: 1, glow: GLOW },
        { kind: 'face', face: faceOf('to'), view: viewOf(0), box: BOX, opacity: 1, glow: GLOW },
      ],
      STAGE,
    );
    expect(draws.map(({ pipeline, offsets }) => [pipeline, offsets])).toEqual([
      [{ pipeline: 'card back' }, [256]],
      [{ pipeline: 'card face' }, [512]],
      [{ pipeline: 'card face' }, [768]],
    ]);
  });

  test('reads a masked face through the cell map and the layer depth, with its sides and the progress', () => {
    const { pass, recorder, ring, draws } = fakes();
    const masked = (mask: 'from' | 'to', opacity: number): CardDraw => ({
      kind: 'face',
      face: faceOf(mask),
      view: viewOf(1),
      box: BOX,
      opacity,
      glow: GLOW,
      mask,
    });
    pass.draw(recorder, CANVAS_FORMAT, [masked('from', 1), masked('to', 0.5)], STAGE, {
      effect: EFFECT,
      side: 'behind',
    });
    expect(ring.pushes).toEqual([
      withLayer(faceBlock(viewOf(1), 1), LAYER_SIDES.behind, MASK_SIDES.from, 0.25),
      withLayer(faceBlock(viewOf(1), 0.5), LAYER_SIDES.behind, MASK_SIDES.to, 0.25),
    ]);
    const groups = [
      { group: 'card masked face frame', entries: 3 },
      { group: 'card face texture', entries: 1 },
      { group: 'card cell map', entries: 1 },
    ];
    expect(draws).toEqual([
      { pipeline: { pipeline: 'card masked face' }, groups, offsets: [256], vertices: 4 },
      { pipeline: { pipeline: 'card masked face' }, groups, offsets: [512], vertices: 4 },
    ]);
  });

  test('draws the other faces and the backs among the layer on the side asked', () => {
    const { pass, recorder, ring, draws } = fakes();
    pass.draw(
      recorder,
      CANVAS_FORMAT,
      [
        { kind: 'back', view: viewOf(0), box: BOX, strength: 1, glow: GLOW },
        { kind: 'face', face: faceOf('thumb'), view: viewOf(0), box: BOX, opacity: 1, glow: GLOW },
      ],
      STAGE,
      { effect: EFFECT, side: 'front' },
    );
    expect(ring.pushes).toEqual([
      withLayer(backBlock(viewOf(0), 1), LAYER_SIDES.front),
      withLayer(faceBlock(viewOf(0), 1), LAYER_SIDES.front),
    ]);
    expect(draws.map((draw) => [draw.pipeline, draw.groups])).toEqual([
      [{ pipeline: 'card split back' }, [{ group: 'card split back frame', entries: 2 }]],
      [
        { pipeline: 'card split face' },
        [
          { group: 'card split face frame', entries: 3 },
          { group: 'card face texture', entries: 1 },
        ],
      ],
    ]);
  });

  test('makes each bind group once, on the first draw that reads its texture', () => {
    const { pass, recorder, made } = fakes();
    const frame: CardDraw[] = [
      {
        kind: 'face',
        face: faceOf('from'),
        view: viewOf(1),
        box: BOX,
        opacity: 1,
        glow: GLOW,
        mask: 'from',
      },
      { kind: 'face', face: faceOf('thumb'), view: viewOf(0), box: BOX, opacity: 1, glow: GLOW },
      { kind: 'back', view: viewOf(0), box: BOX, strength: 1, glow: GLOW },
    ];
    const constructed = made.length;
    for (const side of ['behind', 'front'] as const) {
      pass.draw(recorder, CANVAS_FORMAT, frame, STAGE, { effect: EFFECT, side });
    }
    const first = made.slice(constructed);
    // A face's texture group is the face program's, which every face program can bind.
    expect(first).toEqual([
      'card masked face frame',
      'card face texture',
      'card cell map',
      'card split face frame',
      'card face texture',
      'card split back frame',
    ]);
    for (const side of ['behind', 'front'] as const) {
      pass.draw(recorder, CANVAS_FORMAT, frame, STAGE, { effect: EFFECT, side });
    }
    expect(made.slice(constructed)).toEqual(first);
  });

  test('makes the groups of the faces, a layer’s depth and cells as a move is prepared, none in its frames', () => {
    const { pass, recorder, made } = fakes();
    const face = {
      kind: 'face',
      face: faceOf('from'),
      view: viewOf(1),
      box: BOX,
      opacity: 1,
      glow: GLOW,
    } as const;
    const frame: CardDraw[] = [
      face,
      { kind: 'back', view: viewOf(0), box: BOX, strength: 1, glow: GLOW },
    ];
    const before = made.length;
    pass.prepareFaces([face.face]);
    pass.prepareLayer(EFFECT);
    expect(made.slice(before)).toEqual([
      'card face texture',
      'card masked face frame',
      'card split face frame',
      'card split back frame',
      'card cell map',
    ]);
    const prepared = made.length;
    const masked: CardDraw = { ...face, mask: 'from' };
    for (const side of ['behind', 'front'] as const) {
      pass.draw(recorder, CANVAS_FORMAT, [masked, ...frame], STAGE, { effect: EFFECT, side });
    }
    // Outside a layer, as a camera move draws it, the face's group serves too.
    pass.draw(recorder, CANVAS_FORMAT, frame, STAGE);
    expect(made.length).toBe(prepared);
  });

  test('throws for a masked face outside an effect layer, or a draw among one without its pipeline', () => {
    const masked: CardDraw = {
      kind: 'face',
      face: faceOf('from'),
      view: viewOf(0),
      box: BOX,
      opacity: 1,
      glow: GLOW,
      mask: 'from',
    };
    const built = fakes();
    expect(() => {
      built.pass.draw(built.recorder, CANVAS_FORMAT, [masked], STAGE);
    }).toThrow(/effect layer/);
    const unbuilt = fakes(false);
    for (const draw of [
      masked,
      { kind: 'back', view: viewOf(0), box: BOX, strength: 1, glow: GLOW } as const,
    ]) {
      expect(() => {
        unbuilt.pass.draw(unbuilt.recorder, CANVAS_FORMAT, [draw], STAGE, {
          effect: EFFECT,
          side: 'behind',
        });
      }).toThrow(/bgra8unorm/);
    }
    expect([...built.draws, ...unbuilt.draws]).toEqual([]);
  });

  test('draws no card while its pipeline is not built', () => {
    const { pass, recorder, ring, draws } = fakes(false);
    pass.draw(
      recorder,
      CANVAS_FORMAT,
      [
        { kind: 'back', view: viewOf(0), box: BOX, strength: 1, glow: GLOW },
        { kind: 'face', face: faceOf('to'), view: viewOf(0), box: BOX, opacity: 1, glow: GLOW },
      ],
      STAGE,
    );
    expect(ring.pushes).toEqual([]);
    expect(draws).toEqual([]);
  });

  test('fades a card target across its bleed, the stage rectangle counted from the top', () => {
    const { pass, recorder, ring, draws, asked } = fakes();
    const frame = cardFrame(STAGE, 0.5);
    expect(pass.fadeBleed(recorder, 'rgba8unorm', frame)).toBe(true);
    expect(asked).toEqual([cardBleedKey('rgba8unorm')]);
    const expected = new Float32Array(BLEED_UNIFORM_BYTES / Float32Array.BYTES_PER_ELEMENT);
    const bleed = frame.bleedTexels;
    expected.set([bleed, bleed, frame.target.width - bleed, frame.target.height - bleed], 0);
    expected[4] = bleed;
    expect(ring.pushes).toEqual([expected]);
    expect(draws).toEqual([
      {
        pipeline: { pipeline: 'card bleed' },
        groups: [{ group: 'card bleed frame', entries: 1 }],
        offsets: [256],
        vertices: 3,
      },
    ]);
  });

  test('fades nothing without a bleed or its pipeline', () => {
    const frame = cardFrame(STAGE, 0.5);
    const flat = fakes();
    expect(flat.pass.fadeBleed(flat.recorder, 'rgba8unorm', { ...frame, bleedTexels: 0 })).toBe(
      false,
    );
    const unbuilt = fakes(false);
    expect(unbuilt.pass.fadeBleed(unbuilt.recorder, 'rgba8unorm', frame)).toBe(false);
    expect([...flat.draws, ...unbuilt.draws, ...flat.ring.pushes, ...unbuilt.ring.pushes]).toEqual(
      [],
    );
  });
});
