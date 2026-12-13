/**
 * Empty-state copy shared by the route list (visible) and App's polite
 * status (aria-live), so what a sighted user reads and what a screen reader
 * hears cannot drift apart.
 */

/** Heading for the all-modes-excluded branch. */
export const ALL_MODES_EXCLUDED_TITLE = 'All Modes Excluded';
/** Body for the all-modes-excluded branch. */
export const ALL_MODES_EXCLUDED_MESSAGE =
  'Every transport mode is excluded, so no route can be built. Re-enable the modes you can use.';

/**
 * Honest, specific zero-results copy for an active fare/walk ceiling, or
 * null when no ceiling is set (caller falls back to the generic message).
 * Names exactly the limits in force and offers the real next step. The engine
 * prunes only fares ABOVE the ceiling, so the fare wording is "within".
 *
 * @param {{maxFare?: number, maxWalkDistanceKm?: number}} caps
 * @returns {string|null}
 */
export function capLimitMessage({ maxFare, maxWalkDistanceKm }) {
  /** @type {string[]} */
  const limits = [];
  if (maxFare !== undefined) {
    limits.push(`within ₱${maxFare}`);
  }
  if (maxWalkDistanceKm !== undefined) {
    limits.push(`with at most ${maxWalkDistanceKm} km of walking`);
  }
  if (limits.length === 0) {
    return null;
  }
  return `No routes ${limits.join(' ')}. Raise the limit or clear it.`;
}
