/**
 * Dataset load-state copy (PR-16), kept out of the component file for the
 * same two reasons as `empty-state.js` and `offline-banner.js`: the contract
 * is unit-testable without a DOM, and a component module that also exports
 * copy breaks Fast Refresh.
 *
 * The rule this enforces: never tell the user a number the app cannot know.
 * An automatic retry cannot truthfully say "attempt 2 of 4", because a retry
 * is skipped while offline and abandoned on unmount. It says what it is
 * doing - still trying, on its own - and nothing more.
 */

/** Shown while waiting on the very first, still-in-flight attempt. */
export const DATASET_LOADING_COPY = Object.freeze({
  heading: 'Loading route data...',
  detail: 'Fetching the transit network.'
});

/**
 * Shown after a failed attempt while another attempt is still to come.
 *
 * @param {{offline: boolean}} state
 * @returns {{heading: string, detail: string}}
 */
export function datasetRetryingCopy({ offline }) {
  if (offline) {
    // navigator.onLine is false: no request can succeed right now, so the app
    // says it is waiting instead of claiming a retry it cannot perform.
    return {
      heading: 'Offline - waiting to reconnect',
      detail: 'Route data will load on its own when the connection comes back.'
    };
  }
  return {
    heading: 'Connection trouble - retrying...',
    detail: 'The transit network did not respond. Trying again automatically.'
  };
}

/** Shown once the retry budget is spent and the user has to act. */
export const DATASET_GAVE_UP_COPY = Object.freeze({
  heading: "Couldn't load route data",
  detail:
    'The transit network failed to load, so search is unavailable. Check your connection and try again.',
  retryLabel: 'Try again',
  reloadLabel: 'Reload page'
});

/**
 * The one line the polite live region carries: the retrying state only. The
 * give-up card is already a `role="alert"` and announces itself, and a
 * successful hydration is visible because the whole app replaces the card -
 * announcing "loaded" would be noise in both cases.
 *
 * @param {{phase: 'loading' | 'retrying' | 'gave-up', offline?: boolean}} state
 * @returns {string}
 */
export function datasetLoadAnnouncement({ phase, offline = false }) {
  if (phase !== 'retrying') {
    return '';
  }
  return offline
    ? 'Connection lost. Route data will load automatically when the connection returns.'
    : 'Route data did not load. Retrying automatically.';
}
