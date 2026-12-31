import React, { useState, useReducer, useEffect, useMemo, useRef, useCallback, lazy, Suspense } from 'react';
import { Route } from './components/icons';
import { findRouteAlternatives } from './utils/k-shortest';
import { getCheapestRoute } from './utils/dijkstra';
import { loadPreferences, savePreferences, loadRecentSearches, recordRecentSearch, saveRecentSearches, loadFavorites, saveFavorites, addFavorite, removeFavorite, isFavorite, DEFAULT_PREFERENCES } from './utils/persistence';
import { expandDataset, DATASET_ASSET_PATH } from './utils/compact-dataset';
import { decodeRouteParams, encodeRouteParams, ROUTE_URL_PARAM_NAMES, ROUTE_URL_FIELD_BY_PARAM, routeSignature, findRouteIndexBySignature } from './utils/route-url';
import { capLimitMessage, ALL_MODES_EXCLUDED_MESSAGE } from './utils/empty-state';
import { ROUTING_PROFILES, sanitizeModeList, areAllModesExcluded } from './utils/profiles';
import DisclaimerBanner from './components/DisclaimerBanner';
import DisclaimerModal from './components/DisclaimerModal';
import OfflineBanner from './components/OfflineBanner';
import DatasetStatus from './components/DatasetStatus';
import { INITIAL_LOAD_STATE, loadStateReducer } from './utils/dataset-load-state';
import RouteSearch from './components/RouteSearch';
import RouteList from './components/RouteList';
import { fetchDatasetWithRetry } from './utils/dataset-retry';

const RouteMap = lazy(() => import('./components/RouteMap'));

/** @type {string} */
const DATASET_URL = `${import.meta.env.BASE_URL}${DATASET_ASSET_PATH}`;

// Stable empty fallbacks while the dataset loads, so memo deps on
// nodes/legs do not change identity every render.
/** @type {import('./utils/types.js').TransitNode[]} */
const EMPTY_NODES = [];
/** @type {import('./utils/types.js').TransitLeg[]} */
const EMPTY_LEGS = [];
/** @type {import('./utils/types.js').TransportMode[]} */
const EMPTY_MODES = [];

/**
 * One reducer for the seven persisted inputs plus the selected route
 * index (PR-08 slices 7-8). Input changes reset the selection to the
 * first route inside the reducer, so there is no reset effect.
 * Dataset load state, recents, and the disclaimer stay separate
 * useStates: different lifecycles, not persisted inputs.
 *
 * @typedef {import('./utils/persistence.js').PersistedPreferences & {selectedRouteIndex: number}} PrefsState
 * @typedef {{type: 'HYDRATE', prefs: import('./utils/persistence.js').PersistedPreferences}
 *   | {type: 'SET_PREFS', prefs: Partial<import('./utils/persistence.js').PersistedPreferences>}
 *   | {type: 'SELECT_ROUTE', index: number}} PrefsAction
 */

/**
 * @param {PrefsState} state
 * @param {PrefsAction} action
 * @returns {PrefsState}
 */
function prefsReducer(state, action) {
  switch (action.type) {
    case 'HYDRATE':
      return { ...action.prefs, selectedRouteIndex: 0 };
    case 'SET_PREFS': {
      // No-op dispatches (re-clicking the active pill/value) keep state -
      // and the selection - exactly as the old useState bailout did.
      const prefs = action.prefs;
      const changed = (Object.keys(prefs)).some(
        (key) =>
          prefs[/** @type {keyof import('./utils/persistence.js').PersistedPreferences} */ (key)] !==
          state[/** @type {keyof PrefsState} */ (key)]
      );
      return changed ? { ...state, ...prefs, selectedRouteIndex: 0 } : state;
    }
    case 'SELECT_ROUTE':
      return { ...state, selectedRouteIndex: action.index };
    default:
      return state;
  }
}

/**
 * Field-wise equality for the persist guard (replaces the old
 * JSON-serialized prefsKey hack). Same seven fields, honest compare.
 *
 * @param {import('./utils/persistence.js').PersistedPreferences} a
 * @param {import('./utils/persistence.js').PersistedPreferences} b
 * @returns {boolean}
 */
const samePrefs = (a, b) =>
  a.startNode === b.startNode &&
  a.destinationNode === b.destinationNode &&
  a.isDiscounted === b.isDiscounted &&
  a.tricycleMode === b.tricycleMode &&
  a.busPreference === b.busPreference &&
  a.trainPreference === b.trainPreference &&
  a.profileId === b.profileId &&
  a.maxFare === b.maxFare &&
  a.maxWalkDistanceKm === b.maxWalkDistanceKm &&
  sameModes(a.excludedModes, b.excludedModes);

/**
 * Order-insensitive mode-list equality (lists are stored canonically, but
 * the guard must not persist on an equal set reordered by any caller).
 *
 * @param {string[]|undefined} a
 * @param {string[]|undefined} b
 * @returns {boolean}
 */
function sameModes(a, b) {
  const left = a ?? EMPTY_MODES;
  const right = b ?? EMPTY_MODES;
  return left.length === right.length && left.every((mode) => right.includes(mode));
}

/**
 * Drops address-bar params the decoder rejected, so a link never advertises
 * state the app does not use (`budget=banana` with a persisted cap, etc.).
 * replaceState only: no history entry.
 *
 * @param {Set<string>} decodedFields
 */
function dropRejectedUrlParams(decodedFields) {
  if (typeof window === 'undefined') {
    return;
  }
  const params = new URLSearchParams(window.location.search);
  let changed = false;
  for (const [param, field] of Object.entries(ROUTE_URL_FIELD_BY_PARAM)) {
    if (params.has(param) && !decodedFields.has(field)) {
      params.delete(param);
      changed = true;
    }
  }
  if (!changed) {
    return;
  }
  const query = params.toString();
  window.history.replaceState(
    null,
    '',
    `${window.location.pathname}${query ? `?${query}` : ''}${window.location.hash}`
  );
}

/** Drops a route= signature that selected nothing (replaceState only). */
function dropRouteParamFromUrl() {
  if (typeof window === 'undefined') {
    return;
  }
  const params = new URLSearchParams(window.location.search);
  if (!params.has('route')) {
    return;
  }
  params.delete('route');
  const query = params.toString();
  window.history.replaceState(
    null,
    '',
    `${window.location.pathname}${query ? `?${query}` : ''}${window.location.hash}`
  );
}


/**
 * @returns {import('react').JSX.Element}
 */
export default function App() {
  // Dataset is fetched lazily as the compact build, then expanded once.
  // Until it arrives, nodes/legs are empty and the render shows the
  // loading placeholder below; search stays unavailable, never wrong.
  const [dataset, setDataset] = useState(
    /** @type {{nodes: import('./utils/types.js').TransitNode[], legs: import('./utils/types.js').TransitLeg[]} | null} */ (null)
  );
  // Load state for the two placeholder panels plus the live region (PR-16).
  // Mutually exclusive by construction: loading -> (retrying)* -> ready
  // (recovered) or gave-up, and a manual retry re-runs the load effect.
  const [loadState, dispatchLoadState] = useReducer(loadStateReducer, INITIAL_LOAD_STATE);
  const [hydrated, setHydrated] = useState(false);

  const nodes = dataset?.nodes ?? EMPTY_NODES;
  const legs = dataset?.legs ?? EMPTY_LEGS;

  const validNodeIds = useMemo(() => new Set(nodes.map((n) => n.id)), [nodes]);

  const [prefsState, dispatchPrefs] = useReducer(prefsReducer, {
    ...DEFAULT_PREFERENCES,
    selectedRouteIndex: 0
  });
  const { startNode, destinationNode, isDiscounted, tricycleMode, busPreference, trainPreference, profileId, maxFare, maxWalkDistanceKm, excludedModes: excludedModesPref, selectedRouteIndex } = prefsState;
  const excludedModes = excludedModesPref ?? EMPTY_MODES;
  const activeProfileConfig = ROUTING_PROFILES[profileId];
  const allModesExcluded = areAllModesExcluded(excludedModes, activeProfileConfig);

  // Stable setter identities so memoized RouteSearch/RouteList keep
  // bailing out on unrelated renders (dispatch itself is stable).
  const setPrefs = useCallback(
    /** @param {Partial<import('./utils/persistence.js').PersistedPreferences>} prefs */
    (prefs) => dispatchPrefs({ type: 'SET_PREFS', prefs }),
    []
  );
  const setStartNode = useCallback((/** @type {string} */ value) => setPrefs({ startNode: value }), [setPrefs]);
  const setDestinationNode = useCallback((/** @type {string} */ value) => setPrefs({ destinationNode: value }), [setPrefs]);
  const setIsDiscounted = useCallback((/** @type {boolean} */ value) => setPrefs({ isDiscounted: value }), [setPrefs]);
  const setTricycleMode = useCallback((/** @type {'shared'|'special'} */ value) => setPrefs({ tricycleMode: value }), [setPrefs]);
  const setBusPreference = useCallback((/** @type {'aircon'|'ordinary'} */ value) => setPrefs({ busPreference: value }), [setPrefs]);
  const setTrainPreference = useCallback((/** @type {'svc'|'sjt'} */ value) => setPrefs({ trainPreference: value }), [setPrefs]);
  const setProfileId = useCallback((/** @type {import('./utils/types.js').RoutingProfileId} */ value) => setPrefs({ profileId: value }), [setPrefs]);
  const setMaxFare = useCallback((/** @type {number|undefined} */ value) => setPrefs({ maxFare: value }), [setPrefs]);
  const setMaxWalkDistanceKm = useCallback((/** @type {number|undefined} */ value) => setPrefs({ maxWalkDistanceKm: value }), [setPrefs]);
  const clearCaps = useCallback(
    () => setPrefs({ maxFare: undefined, maxWalkDistanceKm: undefined }),
    [setPrefs]
  );
  const setExcludedModes = useCallback(
    (/** @type {import('./utils/types.js').TransportMode[]} */ modes) =>
      setPrefs({ excludedModes: modes.length === 0 ? undefined : sanitizeModeList(modes) }),
    [setPrefs]
  );
  const clearExcludedModes = useCallback(() => setPrefs({ excludedModes: undefined }), [setPrefs]);
  const setSelectedRouteIndex = useCallback(
    (/** @type {number} */ index) => dispatchPrefs({ type: 'SELECT_ROUTE', index }),
    []
  );

  const [recentSearches, setRecentSearches] = useState(
    /** @type {import('./utils/persistence.js').RecentSearchEntry[]} */ ([])
  );
  const [favorites, setFavorites] = useState(
    /** @type {import('./utils/persistence.js').FavoriteEntry[]} */ ([])
  );
  const recordedPairRef = useRef(/** @type {string | null} */ (null));
  const lastSavedPrefs = useRef({ ...DEFAULT_PREFERENCES });
  // Route selection requested by a share link, applied once results settle
  // (the route list needs the dataset and the active inputs first).
  const pendingRouteSignature = useRef(/** @type {string | null} */ (null));
  // Bumped by "Try again" to re-run the load effect in place (PR-16). The
  // effect itself is unchanged, so a manual retry hydrates through exactly
  // the same path a first successful load does - once.
  const [loadAttemptId, setLoadAttemptId] = useState(0);
  // Guards the one-shot hydration against a stale attempt finishing after a
  // newer one already won (or after an unmount), and against StrictMode's
  // double effect applying the same load twice.
  const hydrationClaimed = useRef(false);

  /**
   * Hydrate inputs once, from a successfully expanded dataset. Precedence:
   * valid URL deep-link params WIN over persisted preferences, which win over
   * defaults. Invalid URL values are omitted by the decoder and fall through.
   * The URL itself is never rewritten here.
   *
   * @param {{nodes: import('./utils/types.js').TransitNode[], legs: import('./utils/types.js').TransitLeg[]}} expanded
   */
  const hydrateFromDataset = useCallback(
    /** @param {{nodes: import('./utils/types.js').TransitNode[], legs: import('./utils/types.js').TransitLeg[]}} expanded */
    (expanded) => {
      const ids = new Set(expanded.nodes.map((n) => n.id));
      const persisted = loadPreferences(undefined, ids);
      const fromUrl = decodeRouteParams(
        typeof window !== 'undefined' ? window.location.search : '',
        { validNodeIds: ids, validProfileIds: Object.keys(ROUTING_PROFILES) }
      );
      const { routeSignature: requestedRoute, ...fromUrlPrefs } = fromUrl;
      dropRejectedUrlParams(new Set(Object.keys(fromUrl)));
      const merged = { ...persisted, ...fromUrlPrefs };
      lastSavedPrefs.current = { ...merged };
      pendingRouteSignature.current = requestedRoute ?? null;
      setDataset(expanded);
      dispatchPrefs({ type: 'HYDRATE', prefs: merged });
      setRecentSearches(loadRecentSearches(undefined, ids));
      setFavorites(loadFavorites(undefined, ids));
      setHydrated(true);
    },
    []
  );

  // Fetch the compact dataset with a bounded automatic retry (PR-16), then
  // hydrate once. Abort on unmount keeps StrictMode's double effect from
  // applying twice; a "Try again" press re-runs this whole effect, which is
  // what makes recovery in place identical to a first successful load.
  useEffect(() => {
    const controller = new AbortController();
    dispatchLoadState({ type: 'FIRST_ATTEMPT' });
    fetchDatasetWithRetry(DATASET_URL, {
      fetchImpl: fetch,
      signal: controller.signal,
      onRetry: ({ delayMs }) => {
        // null delay = the next attempt waits for the connection, not a timer.
        dispatchLoadState({ type: 'RETRYING', offline: delayMs === null });
      }
    })
      .then((result) => {
        if (result.ok) {
          // Expand BEFORE claiming the hydrate: a body that parses as JSON
          // but not as a dataset must not burn the one-shot claim, or a later
          // "Try again" could never hydrate.
          const expanded = expandDataset(result.data);
          if (!hydrationClaimed.current) {
            hydrationClaimed.current = true;
            hydrateFromDataset(expanded);
          }
          return;
        }
        if (!result.aborted) {
          dispatchLoadState({ type: 'GAVE_UP' });
        }
      })
      .catch(() => {
        // A body that fails to expand lands here, not in the policy. Retrying
        // the same malformed asset from the same deployment on a timer changes
        // nothing, so this gives up honestly - but the hydrate claim above is
        // deliberately not burned, so "Try again" is a real second fetch (useful
        // mid-rollout, when the next request can get a good copy).
        if (!controller.signal.aborted) {
          dispatchLoadState({ type: 'GAVE_UP' });
        }
      });
    // Only the abort belongs here. A state reset for a superseded attempt is
    // the next effect run's job (it dispatches FIRST_ATTEMPT synchronously),
    // and dispatching on unmount would be a state update nobody can see.
    return () => controller.abort();
  }, [loadAttemptId, hydrateFromDataset]);

  // Persist input changes (never derived results); failures are silent.
  // Runs only after hydration: the mount-time run compares against the
  // hydrated prefs, so a deep link never overwrites stored preferences
  // before the user actually changes an input — even if the mount
  // effect is re-run.
  useEffect(() => {
    if (!hydrated) {
      return;
    }
    /** @type {import('./utils/persistence.js').PersistedPreferences} */
    const current = {
      startNode,
      destinationNode,
      isDiscounted,
      tricycleMode,
      busPreference,
      trainPreference,
      profileId,
      maxFare,
      maxWalkDistanceKm,
      excludedModes
    };
    if (samePrefs(current, lastSavedPrefs.current)) {
      return;
    }
    lastSavedPrefs.current = current;
    savePreferences(current);
  }, [hydrated, startNode, destinationNode, isDiscounted, tricycleMode, busPreference, trainPreference, profileId, maxFare, maxWalkDistanceKm, excludedModes]);

  const [isDisclaimerOpen, setIsDisclaimerOpen] = useState(false);

  // ponytail: Pre-build an O(1) index map for node lookups to avoid O(N) array search on every render/leg
  const nodesById = useMemo(() => {
    return Object.fromEntries(nodes.map(n => [n.id, n]));
  }, [nodes]);

  // Coordinates for the optional A* heuristic (see RoutingOptions.coordsById);
  // the default Dijkstra path ignores them.
  const coordsById = useMemo(() => {
    return new Map(nodes.map((n) => [n.id, { lat: n.lat, lng: n.lng }]));
  }, [nodes]);

  // ponytail: memoize route computation and display list to prevent recalculations on every render
  const allRoutes = useMemo(() => {
    if (!startNode || !destinationNode || startNode === destinationNode) {
      return [];
    }
    // Explicit K=15: up to 15 distinct fare-band alternatives from the engine.
    return findRouteAlternatives(legs, startNode, destinationNode, isDiscounted, {
      profileId,
      tricycleMode,
      busPreference,
      trainPreference,
      maxFare,
      maxWalkDistanceKm,
      maxRoutes: 15,
      excludedModes,
      coordsById
    });
  }, [legs, startNode, destinationNode, isDiscounted, profileId, tricycleMode, busPreference, trainPreference, maxFare, maxWalkDistanceKm, excludedModes, coordsById]);

  // Is the fare/walk ceiling the actual cause of an empty result? Only ask
  // when a capped search came back empty: re-run once WITHOUT the caps but
  // with the same modes/profile. If that yields routes, the cap filtered
  // them; if it also yields nothing, the exclusions are to blame and the
  // generic copy is the honest one. One extra search only in the empty case.
  const capped = maxFare !== undefined || maxWalkDistanceKm !== undefined;
  const capsAreCause = useMemo(() => {
    if (
      !capped ||
      allRoutes.length > 0 ||
      !startNode ||
      !destinationNode ||
      startNode === destinationNode
    ) {
      return false;
    }
    return (
      getCheapestRoute(legs, startNode, destinationNode, {
        profileId,
        tricycleMode,
        busPreference,
        trainPreference,
        isDiscounted,
        excludedModes,
        coordsById
      }) !== null
    );
  }, [
    capped,
    allRoutes.length,
    legs,
    startNode,
    destinationNode,
    isDiscounted,
    profileId,
    tricycleMode,
    busPreference,
    trainPreference,
    excludedModes,
    coordsById
  ]);

  // Record a search only when it actually ran successfully: both endpoints
  // set and distinct, and at least one route computed. Recomputations for
  // the same pair (profile/discount changes) do not re-record; selecting a
  // pair again after leaving it records it again (move-to-front).
  useEffect(() => {
    if (!startNode || !destinationNode || startNode === destinationNode) {
      recordedPairRef.current = null;
      return;
    }
    if (allRoutes.length === 0) {
      return;
    }
    const pairKey = `${startNode}->${destinationNode}`;
    if (recordedPairRef.current === pairKey) {
      return;
    }
    recordedPairRef.current = pairKey;
    setRecentSearches(
      recordRecentSearch({ from: startNode, to: destinationNode }, undefined, validNodeIds)
    );
  }, [startNode, destinationNode, allRoutes.length, validNodeIds]);

  // Favorite pairs (PR-13 slice 2): the saved unit is one ordered journey,
  // so unpinning is keyed by the pair and cannot erase another trip that
  // shares an endpoint. Every mutation writes the same sanitized payload the
  // hook will reload, so the storage key never drifts from the UI.
  const toggleFavorite = useCallback(() => {
    if (!startNode || !destinationNode || startNode === destinationNode) {
      return false;
    }
    const pair = { from: startNode, to: destinationNode };
    const next = isFavorite(favorites, pair)
      ? removeFavorite(favorites, pair)
      : addFavorite(favorites, pair, validNodeIds);
    // Never claim a save the browser refused (quota/denied): the UI only
    // moves when storage accepted the same payload it will reload.
    if (!saveFavorites(next)) {
      return false;
    }
    setFavorites(next);
    return true;
  }, [favorites, startNode, destinationNode, validNodeIds]);

  const removeFavoritePair = useCallback(
    (/** @type {import('./utils/persistence.js').FavoriteEntry} */ entry) => {
      const next = removeFavorite(favorites, entry);
      if (!saveFavorites(next)) {
        return false;
      }
      setFavorites(next);
      return true;
    },
    [favorites]
  );

  // Recent-search curation (PR-13 slice 3): removing one pair or clearing
  // the list writes the same sanitized payload the hook reloads, so a
  // reload can never resurrect a cleared entry.
  const removeRecentSearch = useCallback(
    (/** @type {import('./utils/persistence.js').RecentSearchEntry} */ entry) => {
      const next = recentSearches.filter(
        (saved) => !(saved.from === entry.from && saved.to === entry.to)
      );
      // Same rule as favorites: the row only changes when storage accepted
      // the payload, so the UI never claims a removal a reload would undo.
      if (!saveRecentSearches(next)) {
        return false;
      }
      setRecentSearches(next);
      return true;
    },
    [recentSearches]
  );

  const clearRecentSearches = useCallback(() => {
    if (!saveRecentSearches([])) {
      return false;
    }
    setRecentSearches([]);
    return true;
  }, []);

  const activeRoute = allRoutes[selectedRouteIndex] || null;
  const activeSignature = activeRoute ? routeSignature(activeRoute) : undefined;

  // Apply a share link's selected route once results exist. The pending
  // signature is consumed exactly once: an unknown route (caps/profile
  // changed it away) leaves the default first-route selection alone.
  useEffect(() => {
    if (!hydrated) {
      return;
    }
    const pending = pendingRouteSignature.current;
    if (pending === null) {
      return;
    }
    // Consume the pending signature on the first hydrated render even when
    // the endpoints are unusable: a later unrelated search must not adopt it.
    pendingRouteSignature.current = null;
    if (!startNode || !destinationNode) {
      dropRouteParamFromUrl();
      return;
    }
    const index = findRouteIndexBySignature(allRoutes, pending);
    if (index >= 0) {
      if (index !== selectedRouteIndex) {
        setSelectedRouteIndex(index);
      }
      return;
    }
    // Unknown route: keep the default selection and drop the stale param so
    // the address bar never advertises a route that is not displayed.
    dropRouteParamFromUrl();
  }, [hydrated, startNode, destinationNode, allRoutes, selectedRouteIndex, setSelectedRouteIndex]);

  // Keep the URL in sync after user changes (replaceState only — no history
  // spam, back/forward intact). Loading and mount runs are skipped so
  // applying a deep link never rewrites the URL by itself; unrelated
  // params are preserved. Selection changes ride the same replaceState.
  const urlSyncInitialized = useRef(false);
  useEffect(() => {
    if (!hydrated) {
      return;
    }
    if (!urlSyncInitialized.current) {
      urlSyncInitialized.current = true;
      return;
    }
    if (typeof window === 'undefined') {
      return;
    }
    const params = new URLSearchParams(window.location.search);
    const encoded = new URLSearchParams(
      encodeRouteParams({
        startNode,
        destinationNode,
        profileId,
        isDiscounted,
        maxFare,
        maxWalkDistanceKm,
        tricycleMode,
        busPreference,
        trainPreference,
        excludedModes,
        routeSignature: activeSignature
      })
    );
    for (const key of ROUTE_URL_PARAM_NAMES) {
      if (encoded.has(key)) {
        params.set(key, encoded.get(key) ?? '');
      } else {
        params.delete(key);
      }
    }
    const query = params.toString();
    window.history.replaceState(
      null,
      '',
      `${window.location.pathname}${query ? `?${query}` : ''}${window.location.hash}`
    );
  }, [hydrated, startNode, destinationNode, profileId, isDiscounted, maxFare, maxWalkDistanceKm, tricycleMode, busPreference, trainPreference, excludedModes, activeSignature]);


  // Polite results announcement (PR-11 slices 4+9 review; split by PR-20
  // into results vs selection). The result-set sentence announces once,
  // after the list updates; a route selection announces only "Route N
  // selected." and only when the selection actually changed while the
  // result set stayed the same. Unrelated renders (opening preferences,
  // focusing a field) change neither text, so the region stays quiet.
  const [announcement, setAnnouncement] = useState('');
  const resultsAnnouncement = useMemo(() => {
    if (!startNode || !destinationNode) {
      return '';
    }
    if (startNode === destinationNode) {
      return 'Starting point and destination are the same location.';
    }
    if (allModesExcluded) {
      return ALL_MODES_EXCLUDED_MESSAGE;
    }
    if (allRoutes.length === 0) {
      return (
        (capsAreCause ? capLimitMessage({ maxFare, maxWalkDistanceKm }) : null) ??
        `No routes found from ${nodesById[startNode]?.name ?? startNode} to ${nodesById[destinationNode]?.name ?? destinationNode}.`
      );
    }
    const topOption = allRoutes[0]?.fareText ? ` Top option ${allRoutes[0].fareText}.` : '';
    return `${allRoutes.length} route option${allRoutes.length === 1 ? '' : 's'} available from ${nodesById[startNode]?.name ?? startNode} to ${nodesById[destinationNode]?.name ?? destinationNode}.${topOption}`;
  }, [startNode, destinationNode, allRoutes, nodesById, maxFare, maxWalkDistanceKm, allModesExcluded, capsAreCause]);

  useEffect(() => {
    const timer = setTimeout(() => setAnnouncement(resultsAnnouncement), 300);
    return () => clearTimeout(timer);
  }, [resultsAnnouncement, allRoutes]);

  const lastSelectionRef = useRef({
    results: resultsAnnouncement,
    index: selectedRouteIndex,
    routes: allRoutes
  });
  useEffect(() => {
    const previous = lastSelectionRef.current;
    lastSelectionRef.current = { results: resultsAnnouncement, index: selectedRouteIndex, routes: allRoutes };
    // A changed result set is not a user selection (profile/prefs reset the
    // index to 0): only a selection on the SAME route list announces.
    if (
      previous.results !== resultsAnnouncement ||
      previous.routes !== allRoutes ||
      previous.index === selectedRouteIndex
    ) {
      return;
    }
    if (!startNode || !destinationNode || startNode === destinationNode || allRoutes.length === 0) {
      return;
    }
    const timer = setTimeout(() => setAnnouncement(`Route ${selectedRouteIndex + 1} selected.`), 300);
    return () => clearTimeout(timer);
  }, [resultsAnnouncement, selectedRouteIndex, startNode, destinationNode, allRoutes]);

  // PR-20 (1.3.2 / 2.4.3): on mobile the map panel is visually above the
  // search column (CSS order:1). Render the DOM in the same order there so
  // keyboard focus and screen-reader reading order match the screen; on
  // desktop the sidebar is the left column and stays first in the DOM.
  const [compactLayout, setCompactLayout] = useState(
    () =>
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(max-width: 768px)').matches
  );
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return;
    }
    const query = window.matchMedia('(max-width: 768px)');
    const onChange = () => setCompactLayout(query.matches);
    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
  }, []);

  const sidebarSection = (
    <section className="sidebar-panel">
      <RouteSearch
        nodes={nodes}
        startNode={startNode}
        setStartNode={setStartNode}
        destinationNode={destinationNode}
        setDestinationNode={setDestinationNode}
        isDiscounted={isDiscounted}
        setIsDiscounted={setIsDiscounted}
        tricycleMode={tricycleMode}
        setTricycleMode={setTricycleMode}
        busPreference={busPreference}
        setBusPreference={setBusPreference}
        trainPreference={trainPreference}
        setTrainPreference={setTrainPreference}
        profileId={profileId}
        setProfileId={setProfileId}
        maxFare={maxFare}
        setMaxFare={setMaxFare}
        maxWalkDistanceKm={maxWalkDistanceKm}
        setMaxWalkDistanceKm={setMaxWalkDistanceKm}
        excludedModes={excludedModes}
        setExcludedModes={setExcludedModes}
        routeSignature={activeSignature}
        recentSearches={recentSearches}
        onSelectRecent={(entry) => {
          setPrefs({ startNode: entry.from, destinationNode: entry.to });
        }}
        onRemoveRecent={removeRecentSearch}
        onClearRecents={clearRecentSearches}
        favorites={favorites}
        onToggleFavorite={toggleFavorite}
        onRemoveFavorite={removeFavoritePair}
        onSelectFavorite={(entry) => {
          setPrefs({ startNode: entry.from, destinationNode: entry.to });
        }}
      />

      <RouteList
        routes={allRoutes}
        selectedRouteIndex={selectedRouteIndex}
        setSelectedRouteIndex={setSelectedRouteIndex}
        nodesById={nodesById}
        startNode={startNode}
        destinationNode={destinationNode}
        maxFare={maxFare}
        maxWalkDistanceKm={maxWalkDistanceKm}
        onClearCaps={clearCaps}
        allModesExcluded={allModesExcluded}
        capsAreCause={capsAreCause}
        onClearExcludedModes={clearExcludedModes}
        isDiscounted={isDiscounted}
        profileLabel={activeProfileConfig.label}
      />
    </section>
  );

  const mapSection = (
    <section className="map-panel">
      <Suspense fallback={
        <div className="status-placeholder status-placeholder--fill glass-card animate-fade-in">
          <h3>Loading Map...</h3>
        </div>
      }>
        <RouteMap
          activeRoute={activeRoute}
          nodesById={nodesById}
          allNodes={nodes}
        />
      </Suspense>
    </section>
  );

  const panels = compactLayout
    ? [
        <React.Fragment key="map">{mapSection}</React.Fragment>,
        <React.Fragment key="sidebar">{sidebarSection}</React.Fragment>
      ]
    : [
        <React.Fragment key="sidebar">{sidebarSection}</React.Fragment>,
        <React.Fragment key="map">{mapSection}</React.Fragment>
      ];

  return (
    <div className="app-container">
      <div className="sr-only" role="status" aria-live="polite" id="routes-live">
        {announcement}
      </div>
      {/* Polite load-state announcements (PR-16) live inside DatasetStatus,
          beside the card they describe. The give-up card is a role="alert"
          and announces itself, so that region stays empty there. */}
      {/* Main Branding Header */}
      <header className="app-header">
        <div className="header-content">
          <div className="brand">
            <div className="logo-icon">
              <Route size={22} strokeWidth={2.5} />
            </div>
            <div className="brand-text">
              <h1>Saan Punta</h1>
              <p>Commute Route Finder & Fare Calculator</p>
            </div>
          </div>
        </div>
      </header>

      {/* Offline status (PR-14 slice 4): announced politely, clears on
          reconnect; the map keeps its own failure notice for degraded
          geometry. The search clause waits for the dataset so the strip
          never promises search over the app's own load-failure alert. */}
      <OfflineBanner searchAvailable={dataset !== null} />

      {/* Grid Dashboard */}
      <main className="main-content">
        {!dataset ? (
          <DatasetStatus
            state={loadState}
            onRetry={() => {
              // Bumps the load effect in place: no navigation, so the URL,
              // the deep link and the scroll position all survive.
              setLoadAttemptId((id) => id + 1);
            }}
            onReload={() => window.location.reload()}
          />
        ) : (
          <>
            {/* Sidebar Controls and Cards; on mobile (<=768px) the map is
                visually above this column, so the DOM order matches. Keyed
                fragments keep both panels mounted when the breakpoint is
                crossed (React moves them; local state survives). */}
            {panels}
          </>
        )}
      </main>


      {/* Persistent Disclaimer Footer */}
      <DisclaimerBanner onOpenModal={() => setIsDisclaimerOpen(true)} />

      {/* Acknowledgment Modal (First-load auto-popup or manually reopened) */}
      <DisclaimerModal
        isOpenOverride={isDisclaimerOpen ? true : undefined}
        onCloseOverride={() => setIsDisclaimerOpen(false)}
      />
    </div>
  );
}
