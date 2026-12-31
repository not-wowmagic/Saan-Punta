/**
 * Dataset load-state machine (PR-16), split from the component for the same
 * reasons as the copy module: it is unit-testable without a DOM, and a
 * component file that also exports a reducer breaks Fast Refresh.
 *
 * The states are mutually exclusive on purpose. The bug this PR fixes was
 * visible as an unrecoverable terminal state; the reducer makes sure a
 * retrying card can never render beside the terminal alert, and that the
 * alert cannot survive a successful recovery.
 */

/**
 * @typedef {'loading' | 'retrying' | 'gave-up'} DatasetPhase
 * @typedef {{phase: DatasetPhase, offline: boolean}} LoadState
 * @typedef {{type: 'FIRST_ATTEMPT'}
 *   | {type: 'RETRYING', offline: boolean}
 *   | {type: 'GAVE_UP'}} LoadAction
 */

/** @type {LoadState} */
export const INITIAL_LOAD_STATE = Object.freeze({ phase: 'loading', offline: false });

/**
 * @param {LoadState} state
 * @param {LoadAction} action
 * @returns {LoadState}
 */
export function loadStateReducer(state, action) {
  switch (action.type) {
    case 'FIRST_ATTEMPT':
      // A fresh attempt (mount, StrictMode re-run, or a manual "Try again"):
      // back to the quiet loading state, never a stale retrying claim.
      return state.phase === 'loading' && !state.offline
        ? state
        : { phase: 'loading', offline: false };
    case 'RETRYING':
      return { phase: 'retrying', offline: action.offline };
    case 'GAVE_UP':
      return { phase: 'gave-up', offline: false };
    default:
      return state;
  }
}
