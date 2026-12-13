import React, { useEffect, useRef, useState, memo } from 'react';
import L from 'leaflet';
import LeafletMap from './LeafletMap';
import { Lock, Unlock } from './icons';
import { MODE_COLORS, MODE_LABELS } from '../utils/constants';
import { logger } from '../utils/logger';
import { fetchOsrmCoords } from '../utils/osrm.js';
import { traceCache, legCacheKey } from '../utils/trace-cache.js';

// Custom SVG Pin Marker Factory (removes green and red circle dots)
// Start pin (A): Slate-grey background
// Destination pin (B): Deep Indigo background
// Transfer pin (T): Blue background
// Generic pin: Neutral Grey
/**
 * @param {string} bgColor
 * @param {string} labelText
 * @returns {import('leaflet').DivIcon}
 */
const createPinMarker = (bgColor, labelText) => {
  return L.divIcon({
    html: `
      <div class="custom-svg-pin-wrapper">
        <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="34" height="34" class="custom-svg-pin">
          <path fill="${bgColor}" stroke="#ffffff" stroke-width="1.5" d="M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7z"/>
          <circle fill="#ffffff" cx="12" cy="9" r="6"/>
          <text x="12" y="12" fill="${bgColor}" font-size="8.5" font-family="system-ui, sans-serif" font-weight="900" text-anchor="middle">${labelText}</text>
        </svg>
      </div>
    `,
    className: 'custom-div-icon',
    iconSize: [34, 34],
    iconAnchor: [17, 34],
    popupAnchor: [0, -34]
  });
};

// Legend generated from MODE_COLORS (single source for swatch color).
// Short labels and row order preserve the shipped legend exactly;
// the walk row is the one dashed special case, derived from its mode.
const LEGEND_LABELS = {
  jeepney: 'Jeepney',
  bus: 'Bus',
  tricycle: 'Tricycle',
  taxi: 'Taxi',
  moto_taxi: 'MC Taxi',
  train: 'Train',
  walk: 'Walk'
};
const LEGEND_ORDER = ['jeepney', 'bus', 'tricycle', 'taxi', 'moto_taxi', 'train', 'walk'];
const LEGEND_ITEMS = Object.entries(MODE_COLORS)
  .map(([mode, color]) => ({
    mode,
    label:
      LEGEND_LABELS[/** @type {keyof typeof LEGEND_LABELS} */ (mode)] ??
      MODE_LABELS[/** @type {keyof typeof MODE_LABELS} */ (mode)] ??
      mode,
    color,
    dashed: mode === 'walk'
  }))
  .sort((a, b) => {
    const rank = (/** @type {string} */ mode) => {
      const idx = LEGEND_ORDER.indexOf(mode);
      return idx === -1 ? LEGEND_ORDER.length : idx;
    };
    return rank(a.mode) - rank(b.mode);
  });

const START_MARKER_ICON = createPinMarker("#1e293b", "A"); // Slate-grey pin with 'A'
const DEST_MARKER_ICON = createPinMarker("#4f46e5", "B");  // Deep Indigo pin with 'B'
const TRANSFER_MARKER_ICON = createPinMarker("#3b82f6", "T"); // Blue pin with 'T'
const GENERIC_MARKER_ICON = createPinMarker("#6b7280", "•"); // Grey pin for other points

const NOTICE_TILES_TEXT = 'Some map tiles failed to load.';
const NOTICE_OSRM_TEXT = 'Road routing unavailable. Showing straight lines between stops.';

/**
 * @param {boolean} tiles
 * @param {boolean} osrm
 * @returns {string}
 */
const noticeTextFor = (tiles, osrm) =>
  [tiles ? NOTICE_TILES_TEXT : null, osrm ? NOTICE_OSRM_TEXT : null].filter(Boolean).join(' ');

// Popup HTML builders. react-leaflet rendered these as JSX; direct
// Leaflet takes HTML strings, so the markup and classes below reproduce
// the old popup DOM exactly (dataset text is escaped before insertion).
/**
 * @param {string} text
 * @returns {string}
 */
const escapeHtml = (text) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/**
 * @typedef {Object} Props
 * @property {import('../utils/types.js').RouteResult | null} activeRoute
 * @property {Record<string, import('../utils/types.js').TransitNode>} nodesById
 * @property {import('../utils/types.js').TransitNode[]} allNodes
 */

/**
 * @param {Props} props
 * @returns {import('react').JSX.Element}
 */
function RouteMap(props) {
  const { activeRoute, nodesById, allNodes } = props;
  // Lock precedence (PR-09 slice 8): the viewport default (locked at
  // <=768px, unlocked above) applies until the user clicks the lock
  // button; an explicit user choice then wins across resizes for the
  // rest of the session.
  const [userLockOverride, setUserLockOverride] = useState(/** @type {boolean | null} */ (null));
  const [isNarrowViewport, setIsNarrowViewport] = useState(
    () => window.matchMedia('(max-width: 768px)').matches
  );
  const isMapLocked = userLockOverride ?? isNarrowViewport;

  useEffect(() => {
    const query = window.matchMedia('(max-width: 768px)');
    const onChange = (/** @type {MediaQueryListEvent} */ event) => setIsNarrowViewport(event.matches);
    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
  }, []);

  // Fetched leg coordinates; the rendered value is derived below
  // (empty route -> no coordinates, no effect-synced clearing).
  const [fetchedLegCoordinates, setFetchedLegCoordinates] = useState(
    /** @type {Record<string, [number, number][]>} */ ({})
  );
  const legCoordinates =
    !activeRoute || activeRoute.legs.length === 0 ? {} : fetchedLegCoordinates;

  // Failure notice (slice 9): tile failures arrive per batch (Leaflet
  // `load` = quiescence; an errored batch keeps the notice, a clean
  // batch clears it); OSRM failures are recorded against the route
  // that produced them, so a stale failure never shows on the next
  // route. Dismissal is keyed to the failure signature (text + the
  // failing route) and re-arms when the signature changes.
  const [tileFailed, setTileFailed] = useState(false);
  const tileFailedRef = useRef(false);
  const tileBatchErrorRef = useRef(false);
  const [osrmFailureRoute, setOsrmFailureRoute] = useState(
    /** @type {import('../utils/types.js').RouteResult | null} */ (null)
  );
  const [dismissedNotice, setDismissedNotice] = useState(
    /** @type {{text: string, route: import('../utils/types.js').RouteResult | null} | null} */ (null)
  );
  const lockButtonRef = useRef(/** @type {HTMLButtonElement | null} */ (null));
  const osrmFailed = activeRoute !== null && osrmFailureRoute === activeRoute;

  // Fetch street-accurate coordinates from OSRM (debounced & in parallel).
  // Slice 3: one AbortController per route; cleanup (route change or
  // unmount) aborts in-flight requests so a stale trace can never land
  // on the new route and setState never fires after unmount.
  useEffect(() => {
    const controller = new AbortController();

    if (!activeRoute || activeRoute.legs.length === 0) {
      return;
    }

    // Debounce to prevent spamming requests when rapidly clicking/scrolling through routes
    const timer = setTimeout(() => {
      const fetchRoadRoute = async () => {
        const fetchPromises = activeRoute.legs.map(async (step) => {
          // ponytail: O(1) node lookup dictionary
          const fromNodeObj = nodesById[step.fromNode];
          const toNodeObj = nodesById[step.toNode];

          if (!fromNodeObj || !toNodeObj) return null;

          const legKey = legCacheKey(step);
          
          // Fallback is straight line
          /** @type {[number, number][]} */
          const fallbackCoords = [
            [fromNodeObj.lat, fromNodeObj.lng],
            [toNodeObj.lat, toNodeObj.lng]
          ];

          // Check cache first
          const cachedCoords = traceCache.get(legKey);
          if (cachedCoords) {
            return { id: legKey, coords: cachedCoords, failed: false };
          }

          // For walking, draw a straight line directly to avoid overloading routing API
          if (step.leg.mode === 'walk') {
            traceCache.set(legKey, fallbackCoords);
            return { id: legKey, coords: fallbackCoords, failed: false };
          }

          // Direct OSRM only (PR-09 slice 2: the proxy fallback is
          // gone). Any failure draws the straight-line fallback below.
          const osrm = await fetchOsrmCoords(fromNodeObj, toNodeObj, { signal: controller.signal });
          if (osrm.status === 'ok') {
            traceCache.set(legKey, osrm.coords);
            return { id: legKey, coords: osrm.coords, failed: false };
          }
          if (osrm.status === 'failed') {
            logger.warn(`OSRM fetch failed for leg ${step.leg.id} (${osrm.reason}); using straight line`);
          }
          return { id: legKey, coords: fallbackCoords, failed: osrm.status === 'failed' };
        });

        const results = await Promise.all(fetchPromises);
        /** @type {Record<string, [number, number][]>} */
        const newLegCoords = {};
        
        results.forEach(res => {
          if (res) {
            newLegCoords[res.id] = res.coords;
          }
        });

        if (!controller.signal.aborted) {
          setFetchedLegCoordinates(newLegCoords);
          const anyFailed = results.some((res) => res?.failed === true);
          setOsrmFailureRoute(anyFailed ? activeRoute : null);
          // Re-arm the dismissal only when the failure signature
          // changes; a settle for the same failures the user already
          // dismissed (e.g. tiles failed before OSRM settled) must
          // not un-dismiss it, but the same text on a new failing
          // route is a new occurrence and shows again.
          const settledText = noticeTextFor(tileFailedRef.current, anyFailed);
          const settledRoute = anyFailed ? activeRoute : null;
          setDismissedNotice((previous) =>
            previous && previous.text === settledText && previous.route === settledRoute
              ? previous
              : null
          );
        }
      };

      fetchRoadRoute();
    }, 350); // ponytail: increased debounce from 200ms to 350ms to throttle map API hits on mobile

    return () => {
      controller.abort();
      clearTimeout(timer);
      // Settled legs must not lose their debounced cache write.
      traceCache.flush();
    };
  }, [activeRoute, nodesById]);

  // Compute map bounds and active markers based on selected route
  /** @type {[number, number][]} */
  const bounds = [];
  /** @type {Array<import('../utils/types.js').TransitNode & {type: string}>} */
  const routeNodes = [];
  /** @type {Array<{positions: [number, number][], color: string, dashArray: string | null, step: import('../utils/types.js').RouteLegBreakdown}>} */
  const polylineSegments = [];

  if (activeRoute && activeRoute.legs.length > 0) {
    activeRoute.legs.forEach((step, idx) => {
      // ponytail: O(1) node lookup dictionary
      const fromNodeObj = nodesById[step.fromNode];
      const toNodeObj = nodesById[step.toNode];

      if (fromNodeObj && toNodeObj) {
        const fromCoords = /** @type {[number, number]} */ ([fromNodeObj.lat, fromNodeObj.lng]);
        const toCoords = /** @type {[number, number]} */ ([toNodeObj.lat, toNodeObj.lng]);

        bounds.push(fromCoords);
        bounds.push(toCoords);

        // Use fetched road-accurate coordinates if available, otherwise straight line
        const positions = legCoordinates[legCacheKey(step)] || [fromCoords, toCoords];

        // Add polyline segments
        polylineSegments.push({
          positions,
          color: MODE_COLORS[step.leg.mode] || MODE_COLORS.jeepney,
          dashArray: step.leg.mode === 'walk' ? '5, 8' : null,
          step
        });

        // Collect unique route nodes
        if (!routeNodes.some(n => n.id === fromNodeObj.id)) {
          routeNodes.push({
            ...fromNodeObj,
            type: idx === 0 ? 'start' : 'transfer'
          });
        }
        
        if (!routeNodes.some(n => n.id === toNodeObj.id)) {
          routeNodes.push({
            ...toNodeObj,
            type: idx === activeRoute.legs.length - 1 ? 'end' : 'transfer'
          });
        }
      }
    });
  }

  // Fallback to plotting all nodes on the map if no route is active
  const displayedNodes = routeNodes.length > 0 ? routeNodes : allNodes.map(n => ({ ...n, type: 'generic' }));

  // Direct-Leaflet layer data (LeafletMap owns the map instance).
  const mapSegments = polylineSegments.map((segment) => ({
    positions: segment.positions,
    color: segment.color,
    dashArray: segment.dashArray,
    popupHtml:
      `<div class="map-popup"><strong>${MODE_LABELS[segment.step.leg.mode]} Leg</strong>` +
      (segment.step.leg.route_name ? `<div>Route: ${escapeHtml(segment.step.leg.route_name)}</div>` : '') +
      `<div>Distance: ${segment.step.distance.toFixed(1)} km</div>` +
      `<div>Fare: ${escapeHtml(segment.step.fareDetails.text)}</div>` +
      (segment.step.leg.mode === 'moto_taxi'
        ? '<div class="text-xs text-warning mt-1">*Rough estimate, not officially sourced.</div>'
        : '') +
      '</div>'
  }));

  const mapMarkers = displayedNodes.map((node) => {
    // One branch per node type: icon and popup badge together.
    let markerIcon = GENERIC_MARKER_ICON;
    let badgeHtml = '';
    if (node.type === 'start') {
      markerIcon = START_MARKER_ICON;
      badgeHtml = '<span class="popup-badge bg-primary">Starting Point (A)</span>';
    } else if (node.type === 'end') {
      markerIcon = DEST_MARKER_ICON;
      badgeHtml = '<span class="popup-badge bg-danger">Destination (B)</span>';
    } else if (node.type === 'transfer') {
      markerIcon = TRANSFER_MARKER_ICON;
      badgeHtml = '<span class="popup-badge bg-primary">Transfer (T)</span>';
    }

    const legsInfo =
      activeRoute && activeRoute.legs.length > 0
        ? `<div class="popup-legs-info mt-2">${activeRoute.legs
            .map((step) => {
              if (step.fromNode === node.id || step.toNode === node.id) {
                return `<div class="text-xs text-muted">${step.fromNode === node.id ? 'Depart via' : 'Arrive via'} <strong>${MODE_LABELS[step.leg.mode]}</strong> (${step.distance.toFixed(1)}km)</div>`;
              }
              return '';
            })
            .join('')}</div>`
        : '';

    const popupHtml =
      `<div class="map-popup"><strong class="node-popup-title">${escapeHtml(node.name)}</strong>` +
      badgeHtml +
      legsInfo +
      '</div>';

    return {
      id: node.id,
      position: /** @type {[number, number]} */ ([node.lat, node.lng]),
      icon: markerIcon,
      popupHtml
    };
  });

  const noticeText = noticeTextFor(tileFailed, osrmFailed);
  // Derived current failure route (never the stale stored one): a
  // tile-only dismissal during a pending route must compare equal
  // to that route's successful settle (settledRoute=null).
  const currentFailureRoute = osrmFailed ? activeRoute : null;
  const noticeVisible =
    noticeText !== '' &&
    !(
      dismissedNotice &&
      dismissedNotice.text === noticeText &&
      dismissedNotice.route === currentFailureRoute
    );

  return (
    <div className="map-wrapper glass-card animate-fade-in" id="saan-punta-map-container">
      <button
        type="button"
        ref={lockButtonRef}
        className="map-lock-btn"
        onClick={() => setUserLockOverride(!isMapLocked)}
        aria-pressed={isMapLocked}
        title={isMapLocked ? "Unlock map dragging & zoom" : "Lock map dragging & zoom"}
      >
        {isMapLocked ? <Lock size={14} /> : <Unlock size={14} />}
        <span>{isMapLocked ? "Unlock Map" : "Lock Map"}</span>
      </button>
      <LeafletMap
        segments={mapSegments}
        markers={mapMarkers}
        bounds={bounds}
        isLocked={isMapLocked}
        onTileError={() => {
          tileBatchErrorRef.current = true;
          tileFailedRef.current = true;
          setTileFailed(true);
        }}
        onTileLoad={() => {
          if (tileBatchErrorRef.current) {
            // Errored batch settled: keep the notice, re-arm for the
            // next batch (a clean batch is what clears it).
            tileBatchErrorRef.current = false;
          } else if (tileFailedRef.current) {
            tileFailedRef.current = false;
            setTileFailed(false);
            setDismissedNotice(null);
          }
        }}
      />

      {/* Failure notice: the polite live region stays mounted (text
          injected into an existing region announces reliably); it
          only wears the chip styling while a failure is showing.
          No motion, so reduced-motion safe by construction. */}
      <div
        className={noticeVisible ? 'map-notice' : 'map-notice-sr-only'}
        role="status"
        aria-live="polite"
      >
        {noticeVisible && (
          <>
            <span className="map-notice-text">{noticeText}</span>
            <button
              type="button"
              className="map-notice-dismiss"
              aria-label="Dismiss map notice"
              onClick={() => {
                setDismissedNotice({ text: noticeText, route: currentFailureRoute });
                lockButtonRef.current?.focus();
              }}
            >
              <span aria-hidden="true">&#215;</span>
            </button>
          </>
        )}
      </div>
      
      {/* Map Legend */}
      <div className="map-legend">
        <span className="legend-title">Legend:</span>
        <div className="legend-items">
          {LEGEND_ITEMS.map(item => (
            <div key={item.label} className="legend-item">
              <span
                className={item.dashed ? 'legend-line legend-line--dashed' : 'legend-line'}
                style={/** @type {import('react').CSSProperties} */ ({ '--legend-color': item.color })}
              ></span>{' '}
              {item.label}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export default memo(RouteMap);
