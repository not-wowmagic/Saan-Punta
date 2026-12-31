import React, { useEffect, useLayoutEffect, useState, memo } from 'react';
import { MODE_COLORS } from '../utils/constants';
import { logger } from '../utils/logger';
import { fetchOsrmCoords } from '../utils/osrm.js';
import { traceCache, legCacheKey } from '../utils/trace-cache.js';
import {
  OSM_ATTRIBUTION_TEXT,
  OSM_COPYRIGHT_URL,
  buildMapNotice,
  buildPolylinePath,
  computeStaticMapLayout,
  describeMapLabel,
  projectPoint,
  resolveTileMode
} from '../utils/static-map.js';
import {
  fetchRoutePhotos,
  formatPhotoAttribution,
  selectPhotoStops
} from '../utils/commons-photos.js';

/**
 * @param {string} type
 * @returns {{ label: string, color: string }}
 */
function markerStyle(type) {
  if (type === 'start') return { label: 'A', color: '#334155' };
  if (type === 'end') return { label: 'B', color: '#4f46e5' };
  // PR-20 1.4.11: T pin was #3b82f6 (3.68:1 vs the white circle/label);
  // #2563eb measures 5.17:1 on white and stays distinct from A/B.
  if (type === 'transfer') return { label: 'T', color: '#2563eb' };
  return { label: '', color: '#6b7280' };
}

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

  // Fetched leg coordinates; the rendered value is derived below
  // (empty route -> no coordinates, no effect-synced clearing).
  const [fetchedLegCoordinates, setFetchedLegCoordinates] = useState(
    /** @type {Record<string, [number, number][]>} */ ({})
  );
  const legCoordinates =
    !activeRoute || activeRoute.legs.length === 0 ? {} : fetchedLegCoordinates;

  // OSRM failure is recorded against the route that produced it, so a
  // stale failure never shows on the next route.
  const [osrmFailureRoute, setOsrmFailureRoute] = useState(
    /** @type {import('../utils/types.js').RouteResult | null} */ (null)
  );
  const osrmFailed = activeRoute !== null && osrmFailureRoute === activeRoute;

  // Tile failure keyed to the route identity: broken tiles are removed and
  // the schematic fallback shows instead; selecting another route retries.
  const [tileFailureKey, setTileFailureKey] = useState(/** @type {string | null} */ (null));

  // Fetch street-accurate coordinates from OSRM (debounced & in parallel).
  // One AbortController per route; cleanup (route change or unmount) aborts
  // in-flight requests so a stale trace can never land on the new route.
  useEffect(() => {
    const controller = new AbortController();

    if (!activeRoute || activeRoute.legs.length === 0) {
      return;
    }

    const timer = setTimeout(() => {
      const fetchRoadRoute = async () => {
        const fetchPromises = activeRoute.legs.map(async (step) => {
          const fromNodeObj = nodesById[step.fromNode];
          const toNodeObj = nodesById[step.toNode];

          if (!fromNodeObj || !toNodeObj) return null;

          const legKey = legCacheKey(step);
          /** @type {[number, number][]} */
          const fallbackCoords = [
            [fromNodeObj.lat, fromNodeObj.lng],
            [toNodeObj.lat, toNodeObj.lng]
          ];

          const cachedCoords = traceCache.get(legKey);
          if (cachedCoords) {
            return { id: legKey, coords: cachedCoords, failed: false };
          }

          // Walking is drawn straight to avoid overloading the routing API.
          if (step.leg.mode === 'walk') {
            traceCache.set(legKey, fallbackCoords);
            return { id: legKey, coords: fallbackCoords, failed: false };
          }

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
        results.forEach((res) => {
          if (res) {
            newLegCoords[res.id] = res.coords;
          }
        });

        if (!controller.signal.aborted) {
          setFetchedLegCoordinates(newLegCoords);
          const anyFailed = results.some((res) => res?.failed === true);
          setOsrmFailureRoute(anyFailed ? activeRoute : null);
        }
      };

      fetchRoadRoute();
    }, 350);

    return () => {
      controller.abort();
      clearTimeout(timer);
      // Settled legs must not lose their debounced cache write.
      traceCache.flush();
    };
  }, [activeRoute, nodesById]);

  // Build the route geometry + marker list for the static map.
  /** @type {Array<{ key: string, positions: [number, number][], color: string, dashed: boolean, mode: string }>} */
  const segments = [];
  /** @type {Array<import('../utils/types.js').TransitNode & { type: string }>} */
  const routeNodes = [];

  if (activeRoute && activeRoute.legs.length > 0) {
    activeRoute.legs.forEach((step, idx) => {
      const fromNodeObj = nodesById[step.fromNode];
      const toNodeObj = nodesById[step.toNode];
      if (!fromNodeObj || !toNodeObj) return;

      const fromCoords = /** @type {[number, number]} */ ([fromNodeObj.lat, fromNodeObj.lng]);
      const toCoords = /** @type {[number, number]} */ ([toNodeObj.lat, toNodeObj.lng]);
      const positions = legCoordinates[legCacheKey(step)] || [fromCoords, toCoords];
      const mode = step.leg.mode;
      segments.push({
        key: `${legCacheKey(step)}-${idx}`,
        positions,
        color: MODE_COLORS[mode] || MODE_COLORS.jeepney,
        dashed: mode === 'walk',
        mode
      });

      if (!routeNodes.some((n) => n.id === fromNodeObj.id)) {
        routeNodes.push({ ...fromNodeObj, type: idx === 0 ? 'start' : 'transfer' });
      }
      if (!routeNodes.some((n) => n.id === toNodeObj.id)) {
        routeNodes.push({
          ...toNodeObj,
          type: idx === activeRoute.legs.length - 1 ? 'end' : 'transfer'
        });
      }
    });
  }

  // Fallback to plotting all nodes as a network overview when no route is active.
  const displayedNodes =
    routeNodes.length > 0 ? routeNodes : allNodes.map((n) => ({ ...n, type: 'generic' }));

  const mapPoints = [];
  for (const segment of segments) {
    for (const pair of segment.positions) {
      mapPoints.push({ lat: pair[0], lng: pair[1] });
    }
  }
  for (const node of displayedNodes) {
    mapPoints.push({ lat: node.lat, lng: node.lng });
  }

  const routeKey =
    activeRoute && segments.length > 0
      ? activeRoute.legs.map((step) => `${step.fromNode}>${step.toNode}:${step.leg.id}`).join('|')
      : 'overview';
  // A route-selection token: returning to a previously failed route after
  // another route was selected is a new selection and retries tiles once.
  const [routeTokenState, setRouteTokenState] = useState({ key: routeKey, token: 0 });
  let routeToken = routeTokenState.token;
  if (routeTokenState.key !== routeKey) {
    routeToken += 1;
    setRouteTokenState({ key: routeKey, token: routeToken });
  }
  const failureRouteKey = `${routeKey}#${routeToken}`;
  const schematic =
    resolveTileMode({ failureKey: tileFailureKey, routeKey: failureRouteKey }) === 'schematic';

  // Measured map viewport size -> static mosaic layout (CSS-pixel space).
  const [viewportEl, setViewportEl] = useState(/** @type {HTMLDivElement | null} */ (null));
  const [viewportSize, setViewportSize] = useState({ width: 0, height: 0 });
  useLayoutEffect(() => {
    if (!viewportEl) return;
    const measure = () => {
      const rect = viewportEl.getBoundingClientRect();
      const width = Math.round(rect.width);
      const height = Math.round(rect.height);
      setViewportSize((previous) =>
        previous.width === width && previous.height === height ? previous : { width, height }
      );
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(viewportEl);
    return () => observer.disconnect();
  }, [viewportEl]);

  const layout =
    viewportSize.width >= 2 && viewportSize.height >= 2
      ? computeStaticMapLayout({
          points: mapPoints,
          width: viewportSize.width,
          height: viewportSize.height
        })
      : null;

  const projectedSegments = layout
    ? segments.map((segment) => ({
        ...segment,
        d: buildPolylinePath(segment.positions, layout)
      }))
    : [];
  const projectedMarkers = layout
    ? displayedNodes.map((node) => {
        const point = projectPoint(node.lat, node.lng, layout);
        return { ...node, x: point.x, y: point.y };
      })
    : [];

  const startNode = routeNodes.find((node) => node.type === 'start');
  const endNode = routeNodes.find((node) => node.type === 'end');
  const mapLabel = describeMapLabel({
    startName: startNode?.name,
    destinationName: endNode?.name,
    nodeCount: displayedNodes.length
  });
  const noticeText = buildMapNotice(schematic, osrmFailed);

  // Location photos for key stops (start, destination, then transfers).
  const photoStops = activeRoute && routeNodes.length > 0 ? selectPhotoStops(routeNodes) : [];
  const photoStopKey = photoStops.map((stop) => `${stop.id}:${stop.lat}:${stop.lng}`).join('|');
  const [photoState, setPhotoState] = useState(
    /** @type {{ key: string, photos: import('../utils/commons-photos.js').LocationPhoto[] }} */ ({
      key: '',
      photos: []
    })
  );

  const [isOnline, setIsOnline] = useState(
    () => (typeof navigator === 'undefined' ? true : navigator.onLine !== false)
  );
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const updateOnline = () => setIsOnline(navigator.onLine !== false);
    window.addEventListener('online', updateOnline);
    window.addEventListener('offline', updateOnline);
    return () => {
      window.removeEventListener('online', updateOnline);
      window.removeEventListener('offline', updateOnline);
    };
  }, []);

  useEffect(() => {
    if (!photoStopKey || !isOnline) return;
    const controller = new AbortController();
    const stops = photoStops;
    const timer = setTimeout(() => {
      fetchRoutePhotos(stops, { signal: controller.signal }).then((photos) => {
        if (controller.signal.aborted) return;
        setPhotoState({ key: photoStopKey, photos });
      });
    }, 450);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
    // photoStops is derived from photoStopKey; the key is the intent identity.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [photoStopKey, isOnline]);

  const photos = photoState.key === photoStopKey ? photoState.photos : [];

  return (
    <div
      className="map-wrapper glass-card animate-fade-in"
      id="saan-punta-map-container"
    >
      <figure className="map-figure" aria-labelledby="map-caption">
        <div className="map-viewport" ref={setViewportEl} data-map-mode={schematic ? 'schematic' : 'tiles'}>
          {layout && !schematic && layout.tiles.map((tile) => (
            <img
              key={tile.key}
              className="map-tile"
              src={tile.url}
              alt=""
              draggable={false}
              decoding="async"
              style={{
                left: `${tile.left}px`,
                top: `${tile.top}px`,
                width: `${tile.size}px`,
                height: `${tile.size}px`
              }}
              onError={() => setTileFailureKey(failureRouteKey)}
            />
          ))}
          {schematic && <div className="map-schematic-bg" aria-hidden="true" />}
          {/* PR-20 1.4.11: dark scrim over the tile mosaic so the overlay
              minimum is guaranteed against arbitrary imagery (see map.css). */}
          {!schematic && layout && <div className="map-scrim" aria-hidden="true" />}

          {layout && (
            <svg
              className="map-overlay"
              width={layout.width}
              height={layout.height}
              viewBox={`0 0 ${layout.width} ${layout.height}`}
              aria-hidden="true"
              focusable="false"
            >
              <g className="map-routes">
                {projectedSegments.map((segment) => (
                  <g key={segment.key}>
                    <path
                      className="map-route-casing"
                      d={segment.d}
                      fill="none"
                      stroke="#020617"
                      strokeWidth="9"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                    <path
                      className="map-route-line"
                      data-mode={segment.mode}
                      d={segment.d}
                      fill="none"
                      stroke={segment.color}
                      strokeWidth="5"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      strokeDasharray={segment.dashed ? '7 8' : undefined}
                    />
                  </g>
                ))}
              </g>
              <g className="map-markers">
                {projectedMarkers.map((marker) => {
                  const style = markerStyle(marker.type);
                  if (marker.type === 'generic') {
                    return (
                      <circle
                        key={marker.id}
                        className="map-marker"
                        data-marker-type="generic"
                        cx={marker.x}
                        cy={marker.y}
                        r="3.5"
                        fill="#f8fafc"
                        stroke="#020617"
                        strokeWidth="1.5"
                      >
                        <title>{marker.name}</title>
                      </circle>
                    );
                  }
                  return (
                    <g
                      key={marker.id}
                      className="map-marker"
                      data-marker-type={marker.type}
                      transform={`translate(${(marker.x - 16.2).toFixed(1)} ${(marker.y - 29.7).toFixed(1)}) scale(1.35)`}
                    >
                      <title>{marker.name}</title>
                      <path
                        fill={style.color}
                        stroke="#ffffff"
                        strokeWidth="1.5"
                        d="M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7z"
                      />
                      <circle fill="#ffffff" cx="12" cy="9" r="6" />
                      <text
                        x="12"
                        y="12"
                        fill={style.color}
                        fontSize="8.5"
                        fontFamily="system-ui, sans-serif"
                        fontWeight="900"
                        textAnchor="middle"
                      >
                        {style.label}
                      </text>
                    </g>
                  );
                })}
              </g>
            </svg>
          )}

          {!schematic && layout && (
            <div className="map-attribution">
              <a href={OSM_COPYRIGHT_URL} target="_blank" rel="noopener noreferrer">
                {OSM_ATTRIBUTION_TEXT}
              </a>
            </div>
          )}

          <div
            className={noticeText ? 'map-notice' : 'map-notice-sr-only'}
            role="status"
            aria-live="polite"
          >
            {noticeText}
          </div>
        </div>
        {/* PR-20: the caption is the figure's accessible name via
            aria-labelledby; aria-hidden keeps it from being read a second
            time as figure content. */}
        <figcaption id="map-caption" className="sr-only" aria-hidden="true">
          {mapLabel}
        </figcaption>
      </figure>

      {photos.length > 0 && (
        <aside className="map-photos" aria-labelledby="map-photos-title">
          <h2 className="map-photos-title" id="map-photos-title">
            Nearby photos <span className="map-photos-source">Wikimedia Commons</span>
          </h2>
          <ul className="map-photos-list">
            {photos.map((photo) => (
              <li key={`${photo.id}-${photo.placeName}`} className="map-photo-item">
                <a
                  className="map-photo-card"
                  href={photo.descriptionUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <img
                    className="map-photo-thumb"
                    src={photo.thumbUrl}
                    alt={photo.alt}
                    loading="lazy"
                    decoding="async"
                    width="160"
                    height="100"
                    onError={(event) => {
                      event.currentTarget.hidden = true;
                    }}
                  />
                  <span className="map-photo-meta">
                    <span className="map-photo-place" title={photo.placeName}>{photo.placeName}</span>
                    <span className="map-photo-credit">{formatPhotoAttribution(photo)}</span>
                  </span>
                </a>
              </li>
            ))}
          </ul>
        </aside>
      )}
    </div>
  );
}

export default memo(RouteMap);
