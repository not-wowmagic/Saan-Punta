import React, { useState, useEffect, useMemo, useRef, lazy, Suspense } from 'react';
import { Route } from 'lucide-react';
import routesData from './data/routes.json';
import { findRouteAlternatives } from './utils/k-shortest';
import { loadPreferences, savePreferences, loadRecentSearches, recordRecentSearch } from './utils/persistence';
import { decodeRouteParams, encodeRouteParams, ROUTE_URL_PARAMS } from './utils/route-url';
import { ROUTING_PROFILES } from './utils/profiles';
import DisclaimerBanner from './components/DisclaimerBanner';
import DisclaimerModal from './components/DisclaimerModal';
import RouteSearch from './components/RouteSearch';
import RouteList from './components/RouteList';

const RouteMap = lazy(() => import('./components/RouteMap'));


/**
 * @returns {import('react').JSX.Element}
 */
export default function App() {
  // routes.json is schema-validated by `npm run validate:data`; the JSON
  // import's widened literal types are narrowed to the domain types here.
  const { nodes, legs } = /** @type {{nodes: import('./utils/types.js').TransitNode[], legs: import('./utils/types.js').TransitLeg[]}} */ (
    routesData
  );

  const validNodeIds = useMemo(() => new Set(nodes.map((n) => n.id)), [nodes]);

  // Hydrate once. Precedence: valid URL deep-link params WIN over persisted
  // preferences, which win over defaults. Invalid URL values are omitted by
  // the decoder and fall through. The URL itself is never rewritten on load.
  const [initialPrefs] = useState(() => {
    const persisted = loadPreferences(undefined, validNodeIds);
    const fromUrl = decodeRouteParams(
      typeof window !== 'undefined' ? window.location.search : '',
      { validNodeIds, validProfileIds: Object.keys(ROUTING_PROFILES) }
    );
    return { ...persisted, ...fromUrl };
  });

  const [startNode, setStartNode] = useState(initialPrefs.startNode);
  const [destinationNode, setDestinationNode] = useState(initialPrefs.destinationNode);
  const [isDiscounted, setIsDiscounted] = useState(initialPrefs.isDiscounted);

  // Transport preferences
  const [tricycleMode, setTricycleMode] = useState(initialPrefs.tricycleMode);
  const [busPreference, setBusPreference] = useState(initialPrefs.busPreference);
  const [trainPreference, setTrainPreference] = useState(initialPrefs.trainPreference);
  const [profileId, setProfileId] = useState(initialPrefs.profileId);

  const [recentSearches, setRecentSearches] = useState(() =>
    loadRecentSearches(undefined, validNodeIds)
  );
  const recordedPairRef = useRef(/** @type {string | null} */ (null));

  // Persist input changes (never derived results); failures are silent.
  // Hydrated-once guard (StrictMode-safe): the mount-time run compares
  // against the serialized hydrated prefs, so a deep link never overwrites
  // stored preferences before the user actually changes an input — even if
  // the mount effect is re-run.
  /**
   * @param {{startNode: string, destinationNode: string, isDiscounted: boolean, tricycleMode: string, busPreference: string, trainPreference: string, profileId: string}} prefs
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
  const lastSavedPrefsKey = useRef(prefsKey(initialPrefs));
  useEffect(() => {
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
  }, [startNode, destinationNode, isDiscounted, tricycleMode, busPreference, trainPreference, profileId]);

  // Keep the URL in sync after user changes (replaceState only — no history
  // spam, back/forward intact). Mount run is skipped so applying a deep
  // link never rewrites the URL by itself; unrelated params are preserved.
  const urlSyncInitialized = useRef(false);
  useEffect(() => {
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
  }, [startNode, destinationNode, profileId, isDiscounted]);
  
  const [selectedRouteIndex, setSelectedRouteIndex] = useState(0);
  const [isDisclaimerOpen, setIsDisclaimerOpen] = useState(false);

  // ponytail: Pre-build an O(1) index map for node lookups to avoid O(N) array search on every render/leg
  const nodesById = useMemo(() => {
    return Object.fromEntries(nodes.map(n => [n.id, n]));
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
      maxRoutes: 15
    });
  }, [legs, startNode, destinationNode, isDiscounted, profileId, tricycleMode, busPreference, trainPreference]);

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
