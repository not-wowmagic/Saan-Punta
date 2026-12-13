import React, { useEffect, useState, memo } from 'react';
import L from 'leaflet';
import LeafletMap from './LeafletMap';
import { Lock, Unlock } from './icons';
import { MODE_COLORS, MODE_LABELS } from '../utils/constants';
import { readStorageValue, writeStorageValue } from '../utils/persistence';
import { logger } from '../utils/logger';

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
          <text x="12" y="12" fill="${bgColor}" font-size="8.5" font-family="'Outfit', sans-serif" font-weight="900" text-anchor="middle">${labelText}</text>
        </svg>
      </div>
    `,
    className: 'custom-div-icon',
    iconSize: [34, 34],
    iconAnchor: [17, 34],
    popupAnchor: [0, -34]
  });
};

// Legend entries derived once from MODE_COLORS (static constants).
const LEGEND_ITEMS = [
  { label: 'Jeepney', color: MODE_COLORS.jeepney },
  { label: 'Bus', color: MODE_COLORS.bus },
  { label: 'Tricycle', color: MODE_COLORS.tricycle },
  { label: 'Taxi', color: MODE_COLORS.taxi },
  { label: 'MC Taxi', color: MODE_COLORS.moto_taxi },
  { label: 'Train', color: MODE_COLORS.train },
  { label: 'Walk', color: MODE_COLORS.walk, dashed: true }
];

const START_MARKER_ICON = createPinMarker("#1e293b", "A"); // Slate-grey pin with 'A'
const DEST_MARKER_ICON = createPinMarker("#4f46e5", "B");  // Deep Indigo pin with 'B'
const TRANSFER_MARKER_ICON = createPinMarker("#3b82f6", "T"); // Blue pin with 'T'
const GENERIC_MARKER_ICON = createPinMarker("#6b7280", "•"); // Grey pin for other points

// Popup HTML builders. react-leaflet rendered these as JSX; direct
// Leaflet takes HTML strings, so the markup and classes below reproduce
// the old popup DOM exactly (dataset text is escaped before insertion).
/**
 * @param {string} text
 * @returns {string}
 */
const escapeHtml = (text) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// ponytail: module-level cache persisted via the persistence layer (all
// storage access goes through utils/persistence.js), capped at 200 entries.
const MAX_CACHE_SIZE = 200;
/** @type {Map<string, [number, number][]>} */
const roadCoordsCache = new Map();
try {
  const cached = readStorageValue('saan_punta_road_coords_cache');
  if (cached) {
    const parsed = /** @type {[string, [number, number] ][] | Record<string, [number, number][]>} */ (
      JSON.parse(cached)
    );
    const entries = /** @type {[string, [number, number][]][]} */ (
      Array.isArray(parsed) ? parsed : Object.entries(parsed)
    );
    for (const [k, v] of entries) {
      roadCoordsCache.set(k, v);
    }
  }
} catch (e) {
  logger.warn("Failed to load road coords cache from localStorage", e);
}

function saveCoordsCache() {
  if (roadCoordsCache.size > MAX_CACHE_SIZE) {
    // Evict oldest entries
    const keysToEvict = Array.from(roadCoordsCache.keys()).slice(0, roadCoordsCache.size - MAX_CACHE_SIZE);
    for (const key of keysToEvict) {
      roadCoordsCache.delete(key);
    }
  }
  if (!writeStorageValue('saan_punta_road_coords_cache', JSON.stringify(Array.from(roadCoordsCache.entries())))) {
    logger.warn("Failed to save road coords cache to localStorage");
  }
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
  const [isMapLocked, setIsMapLocked] = useState(window.innerWidth <= 768);

  // Fetched leg coordinates; the rendered value is derived below
  // (empty route -> no coordinates, no effect-synced clearing).
  const [fetchedLegCoordinates, setFetchedLegCoordinates] = useState(
    /** @type {Record<string, [number, number][]>} */ ({})
  );
  const legCoordinates =
    !activeRoute || activeRoute.legs.length === 0 ? {} : fetchedLegCoordinates;

  // Fetch street-accurate coordinates from OSRM (debounced & in parallel)
  useEffect(() => {
    let active = true;
    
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

          const legKey = `${step.leg.id}-${step.fromNode}-${step.toNode}`;
          
          // Fallback is straight line
          /** @type {[number, number][]} */
          const fallbackCoords = [
            [fromNodeObj.lat, fromNodeObj.lng],
            [toNodeObj.lat, toNodeObj.lng]
          ];

          // Check cache first
          if (roadCoordsCache.has(legKey)) {
            return { id: step.leg.id, coords: roadCoordsCache.get(legKey) ?? fallbackCoords };
          }

          // For walking, draw a straight line directly to avoid overloading routing API
          if (step.leg.mode === 'walk') {
            roadCoordsCache.set(legKey, fallbackCoords);
            saveCoordsCache();
            return { id: step.leg.id, coords: fallbackCoords };
          }

          /** @type {[number, number][] | null} */
          let coords = null;
          const directUrl = `https://router.project-osrm.org/route/v1/driving/${fromNodeObj.lng},${fromNodeObj.lat};${toNodeObj.lng},${toNodeObj.lat}?overview=full&geometries=geojson`;
          const proxyUrl = `https://corsproxy.io/?https://router.project-osrm.org/route/v1/driving/${fromNodeObj.lng},${fromNodeObj.lat};${toNodeObj.lng},${toNodeObj.lat}?overview=full&geometries=geojson`;

          // Try direct first with timeout
          try {
            const controller = new AbortController();
            const timeoutId = setTimeout(() => controller.abort(), 5000);
            const response = await fetch(directUrl, { signal: controller.signal });
            clearTimeout(timeoutId);
            
            if (response.ok) {
              const data = /** @type {{code?: string, routes?: Array<{geometry?: {coordinates?: [number, number][]}}>}} */ (
                await response.json()
              );
              if (data.code === 'Ok' && data.routes && data.routes[0]?.geometry?.coordinates) {
                const geojsonCoords = data.routes[0].geometry.coordinates;
                coords = geojsonCoords.map((coord) => {
                  return (/** @type {[number, number]} */ ([coord[1], coord[0]]));
                });
              }
            }
          } catch (error) {
            logger.warn(`Direct OSRM fetch failed for leg ${step.leg.id}, trying proxy...`, error);
          }

          // Try proxy if direct failed
          if (!coords) {
            try {
              const controller = new AbortController();
              const timeoutId = setTimeout(() => controller.abort(), 5000);
              const response = await fetch(proxyUrl, { signal: controller.signal });
              clearTimeout(timeoutId);

              if (response.ok) {
                const data = /** @type {{code?: string, routes?: Array<{geometry?: {coordinates?: [number, number][]}}>}} */ (
                  await response.json()
                );
                if (data.code === 'Ok' && data.routes && data.routes[0]?.geometry?.coordinates) {
                  const geojsonCoords = data.routes[0].geometry.coordinates;
                  coords = geojsonCoords.map((coord) => {
                    return (/** @type {[number, number]} */ ([coord[1], coord[0]]));
                  });
                }
              }
            } catch (error) {
              logger.warn(`Proxy OSRM fetch failed for leg ${step.leg.id}:`, error);
            }
          }

          if (coords) {
            roadCoordsCache.set(legKey, coords);
            saveCoordsCache();
            return { id: step.leg.id, coords };
          }
          return { id: step.leg.id, coords: fallbackCoords };
        });

        const results = await Promise.all(fetchPromises);
        /** @type {Record<string, [number, number][]>} */
        const newLegCoords = {};
        
        results.forEach(res => {
          if (res) {
            newLegCoords[res.id] = res.coords;
          }
        });

        if (active) {
          setFetchedLegCoordinates(newLegCoords);
        }
      };

      fetchRoadRoute();
    }, 350); // ponytail: increased debounce from 200ms to 350ms to throttle map API hits on mobile

    return () => {
      active = false;
      clearTimeout(timer);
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
        const positions = legCoordinates[step.leg.id] || [fromCoords, toCoords];

        // Add polyline segments
        polylineSegments.push({
          positions,
          color: MODE_COLORS[step.leg.mode] || "#3b82f6",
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

  return (
    <div className="map-wrapper glass-card animate-fade-in" id="saan-punta-map-container">
      <button 
        type="button" 
        className="map-lock-btn"
        onClick={() => setIsMapLocked(!isMapLocked)}
        title={isMapLocked ? "Unlock map dragging & zoom" : "Lock map dragging & zoom"}
      >
        {isMapLocked ? <Lock size={14} /> : <Unlock size={14} />}
        <span>{isMapLocked ? "Unlock Map" : "Lock Map"}</span>
      </button>
      <LeafletMap segments={mapSegments} markers={mapMarkers} bounds={bounds} isLocked={isMapLocked} />
      
      {/* Map Legend */}
      <div className="map-legend">
        <span className="legend-title">Legend:</span>
        <div className="legend-items">
          {LEGEND_ITEMS.map(item => (
            <div key={item.label} className="legend-item">
              {item.dashed ? (
                <span className="legend-line border-dashed" style={{ backgroundColor: 'transparent', borderColor: item.color }}></span>
              ) : (
                <span className="legend-line" style={{ backgroundColor: item.color }}></span>
              )}{' '}
              {item.label}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export default memo(RouteMap);
