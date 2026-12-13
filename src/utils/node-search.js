/**
 * Node search normalization and ranking (PR-13 slices 8-9).
 *
 * UI-only: this ranks the location dropdown, never route results. Matching
 * is case- and diacritic-insensitive (NFD + combining-mark strip) so a
 * commuter typing "pena" finds "Peña", and characters we do not know are
 * kept rather than silently dropped. Ranking tiers are exact > prefix >
 * word-start > substring, with DATASET ORDER as the stable tiebreak inside a
 * tier: the dataset is already curated geographically, and alphabetical
 * order would reshuffle familiar stops for no user benefit.
 */

const COMBINING_MARKS = /\p{M}+/gu;
const WHITESPACE_RUN = /\s+/g;

/**
 * Normalizes text for search: NFKC-safe lowercase with diacritics stripped
 * and whitespace collapsed.
 *
 * @param {unknown} value
 * @returns {string}
 */
export function normalizeSearchText(value) {
  if (typeof value !== 'string') {
    return '';
  }
  return value
    .normalize('NFD')
    .replace(COMBINING_MARKS, '')
    .toLowerCase()
    .trim()
    .replace(WHITESPACE_RUN, ' ');
}

/**
 * @typedef {{value: string, label: string}} NodeSearchOption
 */

const TIER_EXACT = 0;
const TIER_PREFIX = 1;
const TIER_WORD_START = 2;
const TIER_SUBSTRING = 3;

/** True when the character is a letter or a digit (Unicode-aware). */
const isWordChar = (/** @type {string} */ char) => /[\p{L}\p{N}]/u.test(char);

/**
 * Ranks dropdown options for a query. An empty/whitespace query keeps every
 * option in dataset order; a non-match is dropped.
 *
 * @param {NodeSearchOption[]} options
 * @param {string} query
 * @returns {NodeSearchOption[]}
 */
export function rankNodeOptions(options, query) {
  const needle = normalizeSearchText(query);
  if (needle === '') {
    return [...options];
  }
  /** @type {Array<{option: NodeSearchOption, tier: number, index: number, order: number}>} */
  const ranked = [];
  options.forEach((option, order) => {
    const haystack = normalizeSearchText(option.label);
    const index = haystack.indexOf(needle);
    if (index === -1) {
      return;
    }
    let tier = TIER_SUBSTRING;
    if (index === 0) {
      tier = haystack === needle ? TIER_EXACT : TIER_PREFIX;
    } else if (!isWordChar(haystack[index - 1])) {
      tier = TIER_WORD_START;
    }
    ranked.push({ option, tier, index, order });
  });
  ranked.sort((a, b) => a.tier - b.tier || a.order - b.order);
  return ranked.map((entry) => entry.option);
}
