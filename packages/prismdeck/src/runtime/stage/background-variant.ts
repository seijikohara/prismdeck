/**
 * The background a deck draws: the `?bg=` development parameter when it names a background,
 * else the deck's setting, where `random` draws one background per page load from the deck
 * seed. `parseDevParams` reads the parameter.
 */
import {
  BACKGROUND_IDS,
  RANDOM_CHOICE,
  type BackgroundChoice,
  type BackgroundId,
} from '../../deck-data.ts';
import { parseDevParams } from '../deck/params.ts';
import { indexFrom, mulberry32 } from '../deck/picker.ts';

/**
 * Mixed into the deck seed to seed the background's generator. `mulberry32` returns a new,
 * independent generator per call, so the background draw leaves the page-move generator of the
 * same seed untouched. The salt makes the background's sequence differ from the page moves':
 * without it, the background and the first page move would both come from the same first draw.
 */
const BACKGROUND_SEED_SALT = 0x9e_37_79_b9;

/** The background `?bg=` names in `params`, or `fallback` when it is missing or unknown. */
export function parseBackgroundVariant(
  params: URLSearchParams,
  fallback: BackgroundId,
): BackgroundId {
  return parseDevParams(params).background ?? fallback;
}

/**
 * The background of the `background` setting `setting`: the background it names, or for
 * `random` one of BACKGROUND_IDS drawn uniformly from `seed`, the same one for the same seed.
 */
export function resolveBackground(setting: BackgroundChoice, seed: number): BackgroundId {
  if (setting !== RANDOM_CHOICE) {
    return setting;
  }
  const random = mulberry32(seed ^ BACKGROUND_SEED_SALT);
  return BACKGROUND_IDS[indexFrom(random(), BACKGROUND_IDS.length)] ?? BACKGROUND_IDS[0];
}
