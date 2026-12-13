import React, { useState, useEffect, useMemo, useRef, lazy, Suspense } from 'react';
import { Route, AlertTriangle } from 'lucide-react';
import { findRouteAlternatives } from './utils/k-shortest';
import { loadPreferences, savePreferences, loadRecentSearches, recordRecentSearch, DEFAULT_PREFERENCES } from './utils/persistence';
import { expandDataset, DATASET_ASSET_PATH } from './utils/compact-dataset';
import { decodeRouteParams, encodeRouteParams, ROUTE_URL_PARAMS } from './utils/route-url';
import { ROUTING_PROFILES } from './utils/profiles';
import DisclaimerBanner from './components/DisclaimerBanner';
import DisclaimerModal from './components/DisclaimerModal';
import RouteSearch from './components/RouteSearch';
import RouteList from './components/RouteList';

const RouteMap = lazy(() => import('./components/RouteMap'));

/** @type {string} */
const DATASET_URL = `${import.meta.env.BASE_URL}${DATASET_ASSET_PATH}`;

// Stable empty fallbacks while the dataset loads, so memo deps on
// nodes/legs do not change identity every render.
/** @type {import('./utils/types.js').TransitNode[]} */
const EMPTY_NODES = [];
/** @type {import('./utils/types.js').TransitLeg[]} */
const EMPTY_LEGS = [];

/**
 * @param {import('./utils/persistence.js').PersistedPreferences} prefs
 * @returns {string}
 */
const prefsKey = (prefs) =>
  JSON.stringify({
    startNode: prefs.startNode,
    destinationNode: prefs.destinationNode,
    isDiscounted: prefs.isDiscounted,
    tricycleMode: prefs.tricycleMode,
    busPreference: prefs.busPreference,
    trainPreference: prefs.trainPreference,
    profileId: prefs.profileId
  });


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
  const [datasetError, setDatasetError] = useState(false);
  const [hydrated, setHydrated] = useState(false);

  const nodes = dataset?.nodes ?? EMPTY_NODES;
  const legs = dataset?.legs ?? EMPTY_LEGS;

  const validNodeIds = useMemo(() => new Set(nodes.map((n) => n.id)), [nodes]);

  const [startNode, setStartNode] = useState(DEFAULT_PREFERENCES.startNode);
  const [destinationNode, setDestinationNode] = useState(DEFAULT_PREFERENCES.destinationNode);
  const [isDiscounted, setIsDiscounted] = useState(DEFAULT_PREFERENCES.isDiscounted);

  // Transport preferences
  const [tricycleMode, setTricycleMode] = useState(DEFAULT_PREFERENCES.tricycleMode);
  const [busPreference, setBusPreference] = useState(DEFAULT_PREFERENCES.busPreference);
  const [trainPreference, setTrainPreference] = useState(DEFAULT_PREFERENCES.trainPreference);
  const [profileId, setProfileId] = useState(DEFAULT_PREFERENCES.profileId);

  const [recentSearches, setRecentSearches] = useState(
    /** @type {import('./utils/persistence.js').RecentSearchEntry[]} */ ([])
  );
  const recordedPairRef = useRef(/** @type {string | null} */ (null));
  const lastSavedPrefsKey = useRef(prefsKey(DEFAULT_PREFERENCES));

  // Load once, then hydrate inputs once. Precedence: valid URL deep-link
  // params WIN over persisted preferences, which win over defaults.
  // Invalid URL values are omitted by the decoder and fall through. The
  // URL itself is never rewritten here. Abort on unmount keeps
  // StrictMode's double effect from applying twice.
  useEffect(() => {
    const controller = new AbortController();
    fetch(DATASET_URL, { signal: controller.signal })
      .then(async (res) => {
        if (!res.ok) {
          throw new Error(`Dataset fetch failed: ${res.status}`);
        }
        return expandDataset(await res.json());
      })
      .then((expanded) => {
        const ids = new Set(expanded.nodes.map((n) => n.id));
        const persisted = loadPreferences(undefined, ids);
        const fromUrl = decodeRouteParams(
          typeof window !== 'undefined' ? window.location.search : '',
          { validNodeIds: ids, validProfileIds: Object.keys(ROUTING_PROFILES) }
        );
        const merged = { ...persisted, ...fromUrl };
        lastSavedPrefsKey.current = prefsKey(merged);
        setDataset(expanded);
        setStartNode(merged.startNode);
        setDestinationNode(merged.destinationNode);
        setIsDiscounted(merged.isDiscounted);
        setTricycleMode(merged.tricycleMode);
        setBusPreference(merged.busPreference);
        setTrainPreference(merged.trainPreference);
        setProfileId(merged.profileId);
        setRecentSearches(loadRecentSearches(undefined, ids));
        setHydrated(true);
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setDatasetError(true);
        }
      });
    return () => controller.abort();
  }, []);

  // Persist input changes (never derived results); failures are silent.
  // Runs only after hydration: the mount-time run compares against the
  // serialized hydrated prefs, so a deep link never overwrites stored
  // preferences before the user actually changes an input — even if the
  // mount effect is re-run.
  useEffect(() => {
    if (!hydrated) {
      return;
    }
    const current = {
      startNode,
      destinationNode,
      isDiscounted,
      tricycleMode,
      busPreference,
      trainPreference,
      profileId
    };
    const key = prefsKey(current);
    if (key === lastSavedPrefsKey.current) {
      return;
    }
    lastSavedPrefsKey.current = key;
    savePreferences(current);
  }, [hydrated, startNode, destinationNode, isDiscounted, tricycleMode, busPreference, trainPreference, profileId]);

  // Keep the URL in sync after user changes (replaceState only — no history
  // spam, back/forward intact). Loading and mount runs are skipped so
  // applying a deep link never rewrites the URL by itself; unrelated
  // params are preserved.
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
      encodeRouteParams({ startNode, destinationNode, profileId, isDiscounted })
    );
    for (const key of Object.values(ROUTE_URL_PARAMS)) {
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
  }, [hydrated, startNode, destinationNode, profileId, isDiscounted]);
  
  const [selectedRouteIndex, setSelectedRouteIndex] = useState(0);
  const [isDisclaimerOpen, setIsDisclaimerOpen] = useState(false);

  // ponytail: Pre-build an O(1) index map for node lookups to avoid O(N) array search on every render/leg
  const nodesById = useMemo(() => {
    return Object.fromEntries(nodes.map(n => [n.id, n]));
  }, [nodes]);

  // Node coordinates for the A* heuristic, built once per dataset. Passed
  // through to findRouteAlternatives as options.coordsById; the default
  // (Dijkstra) engine ignores it, so routing output is unchanged until an
  // algorithm:'astar' caller asks for it.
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
      maxRoutes: 15,
      coordsById
    });
  }, [legs, startNode, destinationNode, isDiscounted, profileId, tricycleMode, busPreference, trainPreference, coordsById]);

  const routes = allRoutes;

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

  // Reset selected route index when any routing input changes
  useEffect(() => {
    setSelectedRouteIndex(0);
  }, [startNode, destinationNode, isDiscounted, profileId, tricycleMode, busPreference, trainPreference]);

  const activeRoute = routes[selectedRouteIndex] || null;

  return (
    <div className="app-container">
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

      {/* Grid Dashboard */}
      <main className="main-content">
        {datasetError ? (
          <>
            <section className="sidebar-panel">
              <div className="status-placeholder glass-card animate-fade-in" role="alert">
                <AlertTriangle size={32} className="placeholder-icon text-error" />
                <h3>Couldn't load route data</h3>
                <p>The transit network failed to load, so search is unavailable. Check your connection and try again.</p>
                <button
                  type="button"
                  className="primary-btn mt-2"
                  onClick={() => window.location.reload()}
                >
                  Reload page
                </button>
              </div>
            </section>

            <section className="map-panel">
              <div className="status-placeholder glass-card animate-fade-in" style={{ height: '100%' }}>
                <h3>Map unavailable</h3>
              </div>
            </section>
          </>
        ) : !dataset ? (
          <>
            <section className="sidebar-panel">
              <div className="status-placeholder glass-card animate-fade-in">
                <h3>Loading route data...</h3>
                <p>Fetching the transit network.</p>
              </div>
            </section>

            <section className="map-panel">
              <div className="status-placeholder glass-card animate-fade-in" style={{ height: '100%' }}>
                <h3>Loading Map...</h3>
              </div>
            </section>
          </>
        ) : (
          <>
            {/* Sidebar Controls and Cards */}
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
                recentSearches={recentSearches}
                onSelectRecent={(entry) => {
                  setStartNode(entry.from);
                  setDestinationNode(entry.to);
                }}
              />

              <RouteList
                routes={routes}
                totalRoutesCount={allRoutes.length}
                selectedRouteIndex={selectedRouteIndex}
                setSelectedRouteIndex={setSelectedRouteIndex}
                nodesById={nodesById}
                startNode={startNode}
                destinationNode={destinationNode}
              />
            </section>

            {/* Map Visualization */}
            <section className="map-panel">
              <Suspense fallback={
                <div className="status-placeholder glass-card animate-fade-in" style={{ height: '100%' }}>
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
