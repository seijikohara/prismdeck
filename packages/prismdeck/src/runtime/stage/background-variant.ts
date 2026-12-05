/**
 * The background a deck draws: the `?bg=` development parameter when it names a background,
 * else the deck's setting. `parseDevParams` reads the parameter; this module only applies the
 * fallback.
 */
import type { BackgroundId } from '../../deck-data.ts';
import { parseDevParams } from '../deck/params.ts';

/** The background `?bg=` names in `params`, or `fallback` when it is missing or unknown. */
export function parseBackgroundVariant(
  params: URLSearchParams,
  fallback: BackgroundId,
): BackgroundId {
  return parseDevParams(params).background ?? fallback;
}
