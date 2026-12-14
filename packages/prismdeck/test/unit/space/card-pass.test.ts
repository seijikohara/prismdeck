import { PRESETS } from '../../../src/config/presets.ts';
import type { StageBackend, Target, TargetOptions } from '../../../src/runtime/stage/backend.ts';
import { hexToSrgb } from '../../../src/runtime/stage/color.ts';
import { CAMERA_NEAR_W, CARD_BLEED } from '../../../src/runtime/stage/constants.ts';
import { deckPerspectivePx } from '../../../src/runtime/stage/space/arrangement.ts';
import {
  type CardGlow,
  CardList,
  type CardView,
  CardTargets,
  DrawList,
  NEAR_FADE_W,
  appendCardDraws,
  byDepth,
  cardDraws,
  cardFrame,
  deckCamera,
  deckCameraStorage,
  liveCardOpacities,
  liveCards,
  nearFade,
  otherCardsOpacity,
  overviewLiveCard,
  slideGradient,
  sortByDepth,
  turnedCard,
  viewCard,
} from '../../../src/runtime/stage/space/card-pass.ts';
import { smootherstep } from '../../../src/runtime/stage/space/flights.ts';
import {
  DEGREE,
  NO_TURN,
  type Pose,
  type Vec3,
  cameraView,
  composePose,
} from '../../../src/runtime/stage/space/math.ts';
import type { TexelSize } from '../../../src/runtime/stage/texels.ts';

const STAGE = { width: 1920, height: 1080 };
const PERSPECTIVE_PX = deckPerspectivePx(STAGE);
const CAMERA: Pose = { position: [400, -300, 200], rotation: [0, 15 * DEGREE, 0], scale: 1 };
const QUARTER_TURN_DEGREES = 90;
/** Steps across the near fade, and the probe of its slope at either end. */
const NEAR_STEPS = 10;
const SLOPE_PROBE = 1e-3;
const SLOPE_LIMIT = 1e-2;

/** A card at `local` in the camera's frame, turned by `turn` in that frame. */
function seen(local: Vec3, turn: Vec3 = NO_TURN): Pose {
  return composePose(CAMERA, { position: local, rotation: turn, scale: 1 });
}

/** A card halfway between the camera's pose and the eye, turned about y by `degrees`. */
function halfwayTurned(degrees: number): Pose {
  return seen([0, 0, PERSPECTIVE_PX / 2], [0, degrees * DEGREE, 0]);
}

/** Face textures of the fakes, known by name. */
function faceOf(name: string): GPUTexture {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- a tag, compared only
  return { label: name } as unknown as GPUTexture;
}
const FROM = faceOf('from');
const TO = faceOf('to');
const THUMB = faceOf('thumb');

/** Gradients of the fakes: red to green, and blue to white, sRGB-encoded. */
const RED_GREEN = { a: [1, 0, 0], b: [0, 1, 0] } as const;
const BLUE_WHITE = { a: [0, 0, 1], b: [1, 1, 1] } as const;
const GRADIENTS = { from: RED_GREEN, to: BLUE_WHITE };
/** The glow of a card at `strength` in RED_GREEN. */
function glowOf(strength: number): CardGlow {
  return { strength, gradient: RED_GREEN };
}
/** The glow of a card at rest. */
const REST = glowOf(0);

describe('cardFrame', () => {
  test('the face is drawn over the stage rectangle grown by CARD_BLEED', () => {
    const frame = cardFrame(STAGE, 1);
    const bleed = Math.round(CARD_BLEED * STAGE.height);
    expect(frame.bleedTexels).toBe(bleed);
    expect(frame.target).toEqual({
      width: STAGE.width + 2 * bleed,
      height: STAGE.height + 2 * bleed,
    });
    expect(frame.bleedPx).toEqual({ x: bleed, y: bleed });
    expect(frame.css).toEqual({
      width: STAGE.width + 2 * bleed,
      height: STAGE.height + 2 * bleed,
    });
    expect(frame.box.x).toBeCloseTo(-bleed / STAGE.width, 12);
    expect(frame.box.y).toBeCloseTo(-bleed / STAGE.height, 12);
    expect(frame.box.width).toBeCloseTo(1 + (2 * bleed) / STAGE.width, 12);
    expect(frame.box.height).toBeCloseTo(1 + (2 * bleed) / STAGE.height, 12);
  });

  test('keeps the stage rectangle on whole texels at any density', () => {
    for (const density of [1.5, 0.5, 0.31]) {
      const frame = cardFrame(STAGE, density);
      const stageTexels = {
        width: Math.round(STAGE.width * density),
        height: Math.round(STAGE.height * density),
      };
      expect(Number.isInteger(frame.bleedTexels), `${density}`).toBe(true);
      expect(frame.target, `${density}`).toEqual({
        width: stageTexels.width + 2 * frame.bleedTexels,
        height: stageTexels.height + 2 * frame.bleedTexels,
      });
      // The bleed in CSS px, at the texels per CSS px of each axis, is the bleed in texels.
      expect((frame.bleedPx.x * stageTexels.width) / STAGE.width).toBeCloseTo(frame.bleedTexels, 9);
      expect((frame.bleedPx.y * stageTexels.height) / STAGE.height).toBeCloseTo(
        frame.bleedTexels,
        9,
      );
    }
  });
});

describe('viewCard', () => {
  test('shows the card the camera rests on face-on over the whole stage', () => {
    const view = viewCard(deckCamera(CAMERA, STAGE), CAMERA);
    expect(view?.front).toBe(true);
    expect(view?.depth).toBeCloseTo(1, 6);
    expect([...(view?.transform ?? [])]).toEqual([
      STAGE.width,
      0,
      0,
      0,
      0,
      STAGE.height,
      0,
      0,
      0,
      0,
      1,
      0,
      0,
      0,
      0,
      1,
    ]);
  });

  test('a corner with w below CAMERA_NEAR_W hides the card', () => {
    const camera = deckCamera(CAMERA, STAGE);
    // w = 1 − z / d at the card's center; every corner of a card facing the camera shares it.
    expect(viewCard(camera, seen([0, 0, PERSPECTIVE_PX * (1 - CAMERA_NEAR_W / 2)]))).toBeNull();
    expect(viewCard(camera, seen([0, 0, PERSPECTIVE_PX * 2]))).toBeNull();
    // A card turned edge-on to the view axis reaches toward the eye with one side.
    expect(viewCard(camera, seen([0, 0, PERSPECTIVE_PX * 0.5], [0, 80 * DEGREE, 0]))).toBeNull();
    expect(viewCard(camera, seen([0, 0, PERSPECTIVE_PX * (1 - CAMERA_NEAR_W * 2)]))).not.toBeNull();
  });

  test('a corner of the bleed with w below CAMERA_NEAR_W hides the card first', () => {
    const camera = deckCamera(CAMERA, STAGE);
    const { box } = cardFrame(STAGE, 1);
    // Turned about y halfway to the eye, one side comes toward it: the bleed's corners pass
    // CAMERA_NEAR_W at a smaller turn than the stage rectangle's.
    const first = Array.from({ length: QUARTER_TURN_DEGREES }, (_, degrees) => degrees).find(
      (degrees) => viewCard(camera, halfwayTurned(degrees), box) === null,
    );
    expect(first).toBeDefined();
    expect(viewCard(camera, halfwayTurned(first ?? 0))).not.toBeNull();
  });

  test('tells a card that turns its face to the eye from one that turns its back', () => {
    const camera = deckCamera(CAMERA, STAGE);
    const far = -PERSPECTIVE_PX;
    expect(viewCard(camera, seen([0, 0, far], [0, 60 * DEGREE, 0]))?.front).toBe(true);
    expect(viewCard(camera, seen([0, 0, far], [0, 180 * DEGREE, 0]))?.front).toBe(false);
    expect(viewCard(camera, seen([0, 0, far], [120 * DEGREE, 0, 0]))?.front).toBe(false);
    // Off to the side, a card facing straight ahead still shows its face.
    expect(viewCard(camera, seen([STAGE.width * 2, 0, far]))?.front).toBe(true);
  });

  test('measures depth so that a farther card sorts first', () => {
    const camera = deckCamera(CAMERA, STAGE);
    const near = viewCard(camera, seen([0, 0, 0]));
    const far = viewCard(camera, seen([300, 0, -2 * PERSPECTIVE_PX]));
    if (near === null || far === null) {
      throw new Error('both cards are in view');
    }
    expect(far.depth).toBeGreaterThan(near.depth);
    const cards: { view: CardView; name: string }[] = [
      { view: near, name: 'near' },
      { view: far, name: 'far' },
    ];
    expect(cards.toSorted(byDepth).map((card) => card.name)).toEqual(['far', 'near']);
  });

  test('sorts cards in place in the order of a stable sort by depth, equal depths in their order', () => {
    const transform = new Float32Array(16);
    const card = (depth: number, name: string): { view: CardView; name: string } => ({
      view: { transform, front: true, depth, nearest: depth },
      name,
    });
    // Depths with ties, in every rotation and in reverse: nearly sorted, reversed, mixed.
    const depths = [3, 1, 4, 1, 5, 9, 2, 6, 5, 3, 5, 8, 9, 7, 9];
    const orders = depths.flatMap((_, shift) => {
      const rotated = [...depths.slice(shift), ...depths.slice(0, shift)];
      return [rotated, rotated.toReversed()];
    });
    for (const order of [[], [1], ...orders]) {
      const cards = order.map((depth, index) => card(depth, `${depth}#${index}`));
      const expected = cards.toSorted(byDepth);
      expect(sortByDepth(cards)).toBe(cards);
      expect(cards.map(({ name }) => name)).toEqual(expected.map(({ name }) => name));
    }
  });

  test('writes the transform into the matrix it is given', () => {
    const out = new Float32Array(16);
    expect(viewCard(deckCamera(CAMERA, STAGE), CAMERA, undefined, out)?.transform).toBe(out);
  });

  test('a camera made on reused storage writes each frame into the same matrices', () => {
    const storage = deckCameraStorage();
    const first = deckCamera(CAMERA, STAGE, storage);
    const near = viewCard(first, seen([0, 0, 0]));
    const far = viewCard(first, seen([300, 0, -2 * PERSPECTIVE_PX]));
    const fresh = deckCamera(CAMERA, STAGE);
    expect(first.perspectivePx).toBe(fresh.perspectivePx);
    expect(first.stage).toBe(STAGE);
    // The views of one frame keep matrices of their own, equal to a fresh camera's.
    expect(near?.transform).not.toBe(far?.transform);
    expect([...(near?.transform ?? [])]).toEqual([
      ...(viewCard(fresh, seen([0, 0, 0]))?.transform ?? []),
    ]);

    const secondPose = seen([50, 0, 0]);
    const second = deckCamera(secondPose, STAGE, storage);
    // The next frame's camera is the same object, written again.
    expect(second).toBe(first);
    expect(second.pose).toBe(secondPose);
    expect(second.projection).toBe(first.projection);
    expect(second.view).toBe(first.view);
    // The next frame starts over with the first view and its matrix.
    const again = viewCard(second, CAMERA);
    expect(again).toBe(near);
    expect(again?.transform).toBe(near?.transform);
    expect(again).toEqual(viewCard(deckCamera(secondPose, STAGE), CAMERA));
    expect([...second.view.inverse]).toEqual([...cameraView(seen([50, 0, 0])).inverse]);
  });

  test('a card out of view takes a view of the storage too, so the next frame finds it kept', () => {
    const storage = deckCameraStorage();
    const behind = seen([0, 0, PERSPECTIVE_PX * 2]);
    const first = deckCamera(CAMERA, STAGE, storage);
    expect(viewCard(first, behind)).toBeNull();
    const shown = viewCard(first, CAMERA);
    const second = deckCamera(CAMERA, STAGE, storage);
    expect(viewCard(second, CAMERA)).not.toBe(shown);
    expect(viewCard(second, CAMERA)).toBe(shown);
  });
});

describe('nearFade', () => {
  test('leaves a card at NEAR_FADE_W or farther in full and hides one at CAMERA_NEAR_W or nearer', () => {
    expect(NEAR_FADE_W).toBeGreaterThan(CAMERA_NEAR_W);
    for (const w of [NEAR_FADE_W, 0.5, 1, 4]) {
      expect(nearFade(w), `w ${w}`).toBe(1);
    }
    for (const w of [CAMERA_NEAR_W, CAMERA_NEAR_W / 2, -1]) {
      expect(nearFade(w), `w ${w}`).toBe(0);
    }
  });

  test('fades a card out as its w approaches CAMERA_NEAR_W, without a step at either end', () => {
    let previous = 0;
    for (let step = 1; step < NEAR_STEPS; step += 1) {
      const fade = nearFade(CAMERA_NEAR_W + ((NEAR_FADE_W - CAMERA_NEAR_W) * step) / NEAR_STEPS);
      expect(fade).toBeGreaterThan(previous);
      expect(fade).toBeLessThan(1);
      previous = fade;
    }
    const span = NEAR_FADE_W - CAMERA_NEAR_W;
    expect(nearFade(CAMERA_NEAR_W + span * SLOPE_PROBE) / SLOPE_PROBE).toBeLessThan(SLOPE_LIMIT);
    expect((1 - nearFade(NEAR_FADE_W - span * SLOPE_PROBE)) / SLOPE_PROBE).toBeLessThan(
      SLOPE_LIMIT,
    );
  });

  test('is measured at the corner of the drawn quad nearest the eye', () => {
    const camera = deckCamera(CAMERA, STAGE);
    const z = PERSPECTIVE_PX / 2;
    expect(viewCard(camera, seen([0, 0, z]))?.nearest).toBeCloseTo(1 - z / PERSPECTIVE_PX, 6);
    const turned = viewCard(camera, seen([0, 0, 0], [0, 30 * DEGREE, 0]));
    expect(turned?.nearest ?? 1).toBeLessThan(turned?.depth ?? 0);
  });
});

describe('liveCardOpacities', () => {
  test('shows only the card the camera rests on at either end', () => {
    expect(liveCardOpacities({ travel: 0, energy: 0 })).toEqual({ from: 1, to: 0 });
    expect(liveCardOpacities({ travel: 1, energy: 0 })).toEqual({ from: 0, to: 1 });
  });

  test('hands the view over at the middle', () => {
    expect(liveCardOpacities({ travel: 0.3, energy: 0.6 })).toEqual({ from: 1, to: 0.6 });
    expect(liveCardOpacities({ travel: 0.7, energy: 0.6 })).toEqual({ from: 0.6, to: 1 });
  });
});

describe('otherCardsOpacity', () => {
  test('follows the energy of a move between cards', () => {
    for (const t of [0, 0.2, 0.5, 0.9, 1]) {
      expect(otherCardsOpacity('particles', t, 0.4)).toBe(0.4);
      expect(otherCardsOpacity('grand-tour', t, 0.7)).toBe(0.7);
    }
  });

  test('draws the other cards in full where the overview shows, whatever the energy', () => {
    expect(otherCardsOpacity('overview-enter', 0, 0)).toBe(0);
    expect(otherCardsOpacity('overview-enter', 1, 0)).toBe(1);
    expect(otherCardsOpacity('overview-leave', 0, 0)).toBe(1);
    expect(otherCardsOpacity('overview-leave', 1, 0)).toBe(0);
    for (const t of [0.1, 0.3, 0.6, 0.8]) {
      expect(otherCardsOpacity('overview-enter', t, 0.2)).toBeCloseTo(
        Math.max(0.2, smootherstep(t)),
        12,
      );
      expect(otherCardsOpacity('overview-leave', t, 0.2)).toBeCloseTo(
        Math.max(0.2, smootherstep(1 - t)),
        12,
      );
    }
  });
});

describe('cardDraws', () => {
  const camera = deckCamera(CAMERA, STAGE);
  const { box } = cardFrame(STAGE, 1);
  const facing = viewCard(camera, seen([0, 0, -PERSPECTIVE_PX]), box);
  const away = viewCard(camera, seen([0, 0, -PERSPECTIVE_PX], [0, 180 * DEGREE, 0]), box);
  const near = viewCard(
    camera,
    seen([0, 0, PERSPECTIVE_PX * (1 - (CAMERA_NEAR_W + NEAR_FADE_W) / 2)]),
    box,
  );
  if (facing === null || away === null || near === null) {
    throw new Error('the test cards are in view');
  }

  test('draws the face of a card facing the eye and the plate of one turned away', () => {
    const card = { face: THUMB, box, opacity: 0.8, back: 0.3, glow: REST };
    expect(cardDraws({ ...card, view: facing })).toEqual([
      { kind: 'face', face: THUMB, view: facing, box, opacity: 0.8, glow: REST },
    ]);
    expect(cardDraws({ ...card, view: away })).toEqual([
      { kind: 'back', view: away, box, strength: 0.3, glow: REST },
    ]);
  });

  test('draws nothing of a card at no opacity', () => {
    const card = { face: THUMB, box, glow: glowOf(1) };
    expect(cardDraws({ ...card, view: facing, opacity: 0, back: 0.3 })).toEqual([]);
    expect(cardDraws({ ...card, view: away, opacity: 0.8, back: 0 })).toEqual([]);
  });

  test('carries the mask of a live card to its face, never to its plate', () => {
    for (const mask of ['from', 'to'] as const) {
      const card = { face: FROM, box, opacity: 0.8, back: 0.3, glow: REST, mask };
      expect(cardDraws({ ...card, view: facing })).toEqual([
        { kind: 'face', face: FROM, view: facing, box, opacity: 0.8, glow: REST, mask },
      ]);
      expect(cardDraws({ ...card, view: away })).toEqual([
        { kind: 'back', view: away, box, strength: 0.3, glow: REST },
      ]);
    }
  });

  test("glows on the topmost draw at the card's glow times its opacity, in its gradient", () => {
    const card = { face: THUMB, box, opacity: 0.8, back: 0.3, glow: glowOf(0.5) };
    expect(cardDraws({ ...card, view: facing })).toEqual([
      { kind: 'face', face: THUMB, view: facing, box, opacity: 0.8, glow: glowOf(0.5 * 0.8) },
    ]);
    expect(cardDraws({ ...card, view: away })).toEqual([
      { kind: 'back', view: away, box, strength: 0.3, glow: glowOf(0.5 * 0.8) },
    ]);
    const turned = cardDraws({ ...card, view: facing, reverse: { view: away, face: TO } });
    expect(turned.map((draw) => draw.glow)).toEqual([glowOf(0), glowOf(0.5 * 0.8)]);
  });

  test('draws the page on the side of a turned-over card that faces the eye, over its plate, never mirrored', () => {
    const turnedOver = (view: CardView, reverse: CardView) =>
      cardDraws({
        view,
        face: FROM,
        box,
        opacity: 1,
        back: 0.5,
        glow: REST,
        reverse: { view: reverse, face: TO },
      });
    expect(turnedOver(facing, away)).toEqual([
      { kind: 'back', view: facing, box, strength: 0.5, glow: REST },
      { kind: 'face', face: FROM, view: facing, box, opacity: 1, glow: REST },
    ]);
    expect(turnedOver(away, facing)).toEqual([
      { kind: 'back', view: facing, box, strength: 0.5, glow: REST },
      { kind: 'face', face: TO, view: facing, box, opacity: 1, glow: REST },
    ]);
    for (const draw of [...turnedOver(facing, away), ...turnedOver(away, facing)]) {
      expect(draw.view.front).toBe(true);
    }
  });

  test('fades every draw of a card nearer the eye than NEAR_FADE_W', () => {
    const fade = nearFade(near.nearest);
    expect(fade).toBeGreaterThan(0);
    expect(fade).toBeLessThan(1);
    const [face] = cardDraws({
      view: near,
      face: THUMB,
      box,
      opacity: 0.8,
      back: 0.3,
      glow: glowOf(1),
    });
    expect(face?.kind === 'face' ? face.opacity : 0).toBeCloseTo(0.8 * fade, 12);
    expect(face?.glow.strength).toBeCloseTo(0.8 * fade, 12);
  });
});

describe('liveCards', () => {
  const camera = deckCamera(CAMERA, STAGE);
  const frame = cardFrame(STAGE, 1);
  const faces = { from: FROM, to: TO };
  const ahead = seen([0, 0, -PERSPECTIVE_PX]);

  test('draws the card left and the card flown to at their opacities, their backs with the energy', () => {
    const cards = liveCards(
      camera,
      { from: CAMERA, to: ahead },
      frame,
      faces,
      { travel: 0.3, energy: 0.6 },
      GRADIENTS,
    );
    expect(cards.map((card) => [card.face, card.opacity, card.back])).toEqual([
      [FROM, 1, 0.6],
      [TO, 0.6, 0.6 * 0.6],
    ]);
    expect(cards.every((card) => card.box === frame.box && card.reverse === undefined)).toBe(true);
  });

  test('leaves out a card out of view or at no opacity', () => {
    const behind = seen([0, 0, PERSPECTIVE_PX * 2]);
    const both = { travel: 0.5, energy: 1 };
    expect(
      liveCards(camera, { from: CAMERA, to: behind }, frame, faces, both, GRADIENTS),
    ).toHaveLength(1);
    const rest = { travel: 0, energy: 0 };
    expect(
      liveCards(camera, { from: CAMERA, to: ahead }, frame, faces, rest, GRADIENTS),
    ).toHaveLength(1);
  });

  test('glows not at rest and more with the energy, each card in its own slide gradient', () => {
    const poses = { from: CAMERA, to: ahead };
    const live = (travel: number, energy: number) =>
      liveCards(camera, poses, frame, faces, { travel, energy }, GRADIENTS);
    expect(live(0, 0).map((card) => card.glow)).toEqual([{ strength: 0, gradient: RED_GREEN }]);
    expect(live(1, 0).map((card) => card.glow)).toEqual([{ strength: 0, gradient: BLUE_WHITE }]);
    expect(live(0.3, 0.4).map((card) => card.glow)).toEqual([
      { strength: 0.4, gradient: RED_GREEN },
      { strength: 0.4, gradient: BLUE_WHITE },
    ]);
    const drawnGlow = (energy: number): number =>
      live(0.3, energy)
        .flatMap(cardDraws)
        .reduce((most, draw) => Math.max(most, draw.glow.strength), 0);
    expect(drawnGlow(0.2)).toBeGreaterThan(0);
    expect(drawnGlow(0.9)).toBeGreaterThan(drawnGlow(0.2));
  });

  test('masks the cells of an effect on the faces of a masked flight', () => {
    const state = { travel: 0.3, energy: 0.6 };
    const poses = { from: CAMERA, to: ahead };
    expect(
      liveCards(camera, poses, frame, faces, state, GRADIENTS, true).map((card) => card.mask),
    ).toEqual(['from', 'to']);
    expect(
      liveCards(camera, poses, frame, faces, state, GRADIENTS).map((card) => card.mask),
    ).toEqual([undefined, undefined]);
  });
});

describe('overviewLiveCard and turnedCard', () => {
  const camera = deckCamera(CAMERA, STAGE);
  const frame = cardFrame(STAGE, 1);
  const behind = seen([0, 0, PERSPECTIVE_PX * 2]);

  test('draws the one live card of an overview move in full, its back with the energy', () => {
    const ahead = seen([0, 0, -PERSPECTIVE_PX]);
    for (const energy of [0, 0.4, 1]) {
      const [card, ...rest] = overviewLiveCard(camera, ahead, frame, FROM, energy, RED_GREEN);
      expect(rest).toEqual([]);
      expect(card?.face).toBe(FROM);
      expect(card?.opacity).toBe(1);
      expect(card?.back).toBe(energy);
      expect(card?.glow).toEqual({ strength: energy, gradient: RED_GREEN });
    }
    expect(overviewLiveCard(camera, behind, frame, FROM, 1, RED_GREEN)).toEqual([]);
  });

  test('draws a turned card with the page left in front and the other page on its back', () => {
    const front = seen([0, 0, -PERSPECTIVE_PX], [0, 30 * DEGREE, 0]);
    const back = seen([0, 0, -PERSPECTIVE_PX], [0, -150 * DEGREE, 0]);
    const faces = { from: FROM, to: TO };
    const poses = { from: front, to: back };
    const [card, ...rest] = turnedCard(camera, poses, frame, faces, 0.7, RED_GREEN);
    expect(rest).toEqual([]);
    expect(card?.face).toBe(FROM);
    expect(card?.back).toBe(0.7);
    expect(card?.glow).toEqual({ strength: 0.7, gradient: RED_GREEN });
    expect(card?.reverse?.face).toBe(TO);
    expect(card?.view.front).toBe(true);
    expect(card?.reverse?.view.front).toBe(false);
    expect(turnedCard(camera, { from: behind, to: behind }, frame, faces, 1, RED_GREEN)).toEqual(
      [],
    );
  });
});

describe('CardList and DrawList', () => {
  const camera = deckCamera(CAMERA, STAGE);
  const frame = cardFrame(STAGE, 1);
  const faces = { from: FROM, to: TO };
  const ahead = seen([0, 0, -PERSPECTIVE_PX]);
  const turned = { from: ahead, to: seen([0, 0, -PERSPECTIVE_PX], [0, 180 * DEGREE, 0]) };

  test('write the cards and draws of each frame into the records of the frames before', () => {
    const cards = new CardList();
    const draws = new DrawList();
    /** One frame: a move's live cards, then a card flip's card, then their draws. */
    const frameOf = (energy: number, masked: boolean) => {
      cards.clear();
      const state = { travel: 0.3, energy };
      liveCards(camera, { from: CAMERA, to: ahead }, frame, faces, state, GRADIENTS, masked, cards);
      turnedCard(camera, turned, frame, faces, energy, RED_GREEN, cards);
      draws.clear();
      for (const card of cards.cards) {
        appendCardDraws(card, draws);
      }
      return {
        cards: [...cards.cards],
        reverses: cards.cards.map((card) => card.reverse),
        draws: [...draws.draws],
        glows: draws.draws.map((draw) => draw.glow),
      };
    };
    const first = frameOf(0.6, true);
    const second = frameOf(0.4, false);
    expect(second.cards).toHaveLength(3);
    second.cards.forEach((card, index) => expect(card).toBe(first.cards[index]));
    second.reverses.forEach((reverse, index) => expect(reverse).toBe(first.reverses[index]));
    second.draws.forEach((draw, index) => expect(draw).toBe(first.draws[index]));
    second.glows.forEach((glow, index) => expect(glow).toBe(first.glows[index]));
    // Written again, the records hold what fresh ones would.
    expect(second.cards).toEqual([
      ...liveCards(
        camera,
        { from: CAMERA, to: ahead },
        frame,
        faces,
        { travel: 0.3, energy: 0.4 },
        GRADIENTS,
      ),
      ...turnedCard(camera, turned, frame, faces, 0.4, RED_GREEN),
    ]);
    expect(second.draws).toEqual(second.cards.flatMap(cardDraws));
    expect(second.cards.map((card) => card.mask)).toEqual([undefined, undefined, undefined]);
  });

  test('make a record only for a card or a draw beyond those of every frame before', () => {
    const cards = new CardList();
    cards.clear();
    overviewLiveCard(camera, ahead, frame, FROM, 0, RED_GREEN, cards);
    const [kept] = cards.cards;
    cards.clear();
    overviewLiveCard(camera, CAMERA, frame, FROM, 0, RED_GREEN, cards);
    overviewLiveCard(camera, ahead, frame, TO, 0, RED_GREEN, cards);
    expect(cards.cards[0]).toBe(kept);
    expect(cards.cards[1]).not.toBe(kept);
    expect(cards.cards.map((card) => card.face)).toEqual([FROM, TO]);
  });
});

describe('slideGradient', () => {
  test("follows the slide's accent pair, sRGB-encoded", () => {
    for (const accent of [
      { a: '#ff2bd6', b: '#00a8ff' },
      { a: '#3dff6e', b: '#ffc800' },
    ]) {
      expect(slideGradient({ accent, spectrum: false })).toEqual({
        a: hexToSrgb(accent.a),
        b: hexToSrgb(accent.b),
      });
    }
  });

  test('runs from the first color of the spectrum to its last on a spectrum slide', () => {
    const { spectrum } = PRESETS.neon.colors;
    expect(slideGradient({ accent: { a: '#ffffff', b: '#000000' }, spectrum: true })).toEqual({
      a: hexToSrgb(spectrum[0] ?? ''),
      b: hexToSrgb(spectrum.at(-1) ?? ''),
    });
  });
});

/** A backend that notes the targets it makes, readies as card faces and deletes, in order. */
function maker() {
  const calls: string[] = [];
  let made = 0;
  const backend: Pick<StageBackend, 'createTarget' | 'deleteTarget' | 'prepareCards'> = {
    createTarget(size: TexelSize, options: TargetOptions = {}): Target {
      made += 1;
      const label = `target ${made}`;
      calls.push(
        `create ${label} ${size.width}×${size.height} mipmaps ${options.mipmaps === true}`,
      );
      return { texture: faceOf(label), ...size };
    },
    deleteTarget(target: Target): void {
      calls.push(`delete ${target.texture.label}`);
    },
    prepareCards(faces: readonly Target[]): void {
      calls.push(`ready ${faces.map(({ texture }) => texture.label).join(' and ')}`);
    },
  };
  return { backend, calls };
}

describe('CardTargets', () => {
  const SIZE: TexelSize = { width: 1056, height: 648 };
  const LARGER: TexelSize = { width: 2112, height: 1296 };

  test('makes two mipmapped targets of the size asked for, readies them as faces once, and keeps them for that size', () => {
    const { backend, calls } = maker();
    const targets = new CardTargets();
    const pair = targets.get(backend, SIZE);
    expect(targets.get(backend, { ...SIZE })).toBe(pair);
    expect(calls).toEqual([
      'create target 1 1056×648 mipmaps true',
      'create target 2 1056×648 mipmaps true',
      'ready target 1 and target 2',
    ]);
  });

  test('deletes both targets before it makes two of another size', () => {
    const { backend, calls } = maker();
    const targets = new CardTargets();
    targets.get(backend, SIZE);
    calls.length = 0;
    const pair = targets.get(backend, LARGER);
    expect(pair.from.width).toBe(LARGER.width);
    expect(calls).toEqual([
      'delete target 1',
      'delete target 2',
      'create target 3 2112×1296 mipmaps true',
      'create target 4 2112×1296 mipmaps true',
      'ready target 3 and target 4',
    ]);
  });

  test('deletes both targets once on release, and forgets those of a lost device', () => {
    const { backend, calls } = maker();
    const targets = new CardTargets({ mipmaps: false, faces: false });
    targets.get(backend, SIZE);
    targets.release(backend);
    targets.release(backend);
    targets.get(backend, SIZE);
    targets.reset();
    targets.get(backend, SIZE);
    expect(calls.filter((call) => call.startsWith('delete'))).toEqual([
      'delete target 1',
      'delete target 2',
    ]);
    expect(calls.filter((call) => call.startsWith('create'))).toHaveLength(6);
    expect(calls.every((call) => !call.includes('mipmaps true'))).toBe(true);
    // Targets that no card draws as its face are not readied as faces.
    expect(calls.filter((call) => call.startsWith('ready'))).toEqual([]);
  });
});
