/**
 * Fare and walking-distance cap bounds for PR-12.
 *
 * One source for every layer that accepts a cap (preferences, share URL,
 * UI inputs), so the accepted domain can never drift. Engine semantics live
 * in edge-cost.js resolveConstraints: a cap is any finite number >= 0.
 *
 * Product decision (DECISIONS.md, PR-12 slice 1): the UI, persistence and
 * share links accept only POSITIVE caps up to these bounds. Empty input means
 * "no cap" (undefined), and 0 is treated as empty rather than as the engine's
 * literal "₱0 budget" ceiling: a zero cap excludes every paid route, which is
 * never what a commuter means to type. Direct library callers keep the exact
 * engine contract, including 0.
 */

/** Highest fare cap accepted from UI/persistence/share links (pesos). */
export const MAX_FARE_CAP = 100000;
/** Highest walking cap accepted from UI/persistence/share links (km). */
export const MAX_WALK_CAP = 1000;

/**
 * Normalizes a cap from untrusted data: a finite number in (0, max].
 * Anything else (absent, null, strings, 0, negatives, NaN/Infinity,
 * oversized) yields undefined = unconstrained.
 *
 * @param {unknown} value
 * @param {number} max
 * @returns {number|undefined}
 */
export function normalizeCap(value, max) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0 || value > max) {
    return undefined;
  }
  return value;
}

/**
 * Parses a cap from a query-string value: trimmed decimal text in (0, max].
 * Rejects empty text, non-numeric text, 0/negatives and oversized values so
 * the decoder can omit the field and fall through to the next source.
 *
 * @param {string|null|undefined} value
 * @param {number} max
 * @returns {number|undefined}
 */
export function parseCapParam(value, max) {
  if (typeof value !== 'string') {
    return undefined;
  }
  const text = value.trim();
  if (text === '') {
    return undefined;
  }
  return normalizeCap(Number(text), max);
}
