/**
 * Offline strip copy (PR-14 slice 4), kept out of the component file for the
 * same two reasons as `empty-state.js`: the contract is unit-testable without
 * a DOM, and a component module that also exports a function breaks Fast
 * Refresh.
 *
 * The search clause is only claimed once the dataset is in memory (App
 * passes `dataset !== null`), so the strip never promises search directly
 * above the app's own "route data failed to load" alert.
 */

/**
 * The live region's text for a connection state. Empty means nothing to
 * announce.
 *
 * @param {{isOffline: boolean, restored: boolean, searchAvailable: boolean}} state
 * @returns {string}
 */
export function offlineBannerMessage({ isOffline, restored, searchAvailable }) {
  if (isOffline) {
    return `${searchAvailable ? 'Search, fares and saved trips still work. ' : ''}Road routing and map tiles need a connection.`;
  }
  return restored ? 'Back online. Road routing and map tiles are available again.' : '';
}
