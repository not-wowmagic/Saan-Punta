/**
 * Fare and walking-distance cap bounds for PR-12.
 *
 * One source for every layer that accepts a cap (preferences, share URL,
 * UI inputs), so the accepted domain can never drift. Engine semantics live
 * in edge-cost.js resolveConstraints: a cap is any finite number >= 0.
 *
 * Product decision (DECISIONS.md, PR-12 slice 1): the UI, persistence and
 * share links accept only POSITIVE caps up to these bounds. Empty input means
 * "no cap" (undefined). 0 is never a usable cap: persistence and URLs ignore
 * it (fall back to unconstrained) and the panel flags it as invalid instead
 * of silently clearing the cap, because a zero budget is never what a
 * commuter means to type. Direct library callers keep the exact engine
 * contract, including 0.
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
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return undefined;
  }
  const rounded = Math.round(value * 100) / 100;
  if (rounded <= 0 || rounded > max) {
    return undefined;
  }
  return rounded;
}

/**
 * Parses a cap from a query-string value: plain trimmed decimal text
 * (`12`, `12.5`) in (0, max], rounded to cents like every other layer.
 * Rejects empty text, signs, exponents, hex, 0/negatives and oversized
 * values so the decoder can omit the field and fall through to the next
 * source and the restored value can never be one the panel flags as invalid.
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
  if (!/^\d+(\.\d+)?$/.test(text)) {
    return undefined;
  }
  return normalizeCap(Number(text), max);
}

/**
 * Validates one cap input field's draft text for the preferences UI.
 * Empty text is a deliberate "no cap"; thousands separators are accepted
 * because the error message prints the bound with them. A valid value is
 * rounded to two decimals; a value that rounds to 0 (e.g. 0.004) is invalid,
 * because the UI domain is positive caps only.
 *
 * @param {string} text
 * @param {number} max
 * @returns {{status: 'empty'} | {status: 'valid', value: number} | {status: 'invalid'}}
 */
export function validateCapInput(text, max) {
  const raw = typeof text === 'string' ? text.trim() : '';
  if (raw === '') {
    return { status: 'empty' };
  }
  // Accept a well-formed thousands grouping only ("50,000", not "1,2,3" or
  // a European "1,5" misread as fifteen).
  const wellGrouped = /^\d{1,3}(,\d{3})+(\.\d+)?$/.test(raw);
  const normalized = wellGrouped ? raw.replace(/,/g, '') : raw;
  const parsed = Number(normalized);
  if (!Number.isFinite(parsed)) {
    return { status: 'invalid' };
  }
  const value = Math.round(parsed * 100) / 100;
  if (value <= 0 || value > max) {
    return { status: 'invalid' };
  }
  return { status: 'valid', value };
}

/**
 * Renders a stored cap for an input field ('' when unset).
 *
 * @param {number|undefined} value
 * @returns {string}
 */
export function formatCap(value) {
  return value === undefined ? '' : String(value);
}

