import React, { useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';

// Thin direct-Leaflet wrapper replacing react-leaflet (PR-08 slice 1).
// Owns map init/teardown, the tile layer, polyline/marker layers with
// bound popups, fitBounds on bounds change, and the interaction lock.
// Popup content arrives as HTML strings built by the caller (RouteMap),
// which keeps the exact markup/classes the old JSX popups rendered.

/**
 * @typedef {Object} MapSegment
 * @property {[number, number][]} positions
 * @property {string} color
 * @property {string | null} dashArray
 * @property {string} popupHtml
 *
 * @typedef {Object} MapMarker
 * @property {string} id
 * @property {[number, number]} position
 * @property {import('leaflet').DivIcon} icon
 * @property {string} popupHtml
 *
 * @typedef {Object} Props
 * @property {MapSegment[]} segments
 * @property {MapMarker[]} markers
 * @property {[number, number][]} bounds
 * @property {boolean} isLocked
 */

// Default Valenzuela view (was RouteMap's MapContainer center/zoom).
const DEFAULT_CENTER = /** @type {[number, number]} */ ([14.6812, 120.9763]);
const DEFAULT_ZOOM = 13;

/**
 * @param {Props} props
 * @returns {import('react').JSX.Element}
 */
export default function LeafletMap(props) {
  const { segments, markers, bounds, isLocked } = props;
  const containerRef = useRef(/** @type {HTMLDivElement | null} */ (null));
  const mapRef = useRef(/** @type {import('leaflet').Map | null} */ (null));
  const groupRef = useRef(/** @type {import('leaflet').LayerGroup | null} */ (null));

  // Init once; teardown removes the map (Leaflet cleans its DOM/listeners).
  useEffect(() => {
    if (!containerRef.current) {
      return;
    }
    const map = L.map(containerRef.current, { scrollWheelZoom: true }).setView(DEFAULT_CENTER, DEFAULT_ZOOM);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
    }).addTo(map);
    groupRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;
    return () => {
      map.remove();
      mapRef.current = null;
      groupRef.current = null;
    };
  }, []);

  // Data layers: rebuild the group whenever segments/markers change.
  useEffect(() => {
    const group = groupRef.current;
    if (!group) {
      return;
    }
    group.clearLayers();
    for (const segment of segments) {
      L.polyline(segment.positions, {
        color: segment.color,
        weight: 5,
        opacity: 0.85,
        dashArray: segment.dashArray ?? undefined
      })
        .bindPopup(segment.popupHtml)
        .addTo(group);
    }
    for (const marker of markers) {
      L.marker(marker.position, { icon: marker.icon })
        .bindPopup(marker.popupHtml)
        .addTo(group);
    }
  }, [segments, markers]);

  // Lock: same handlers the old MapInteractionController toggled.
  // Leaflet's tap handler exists at runtime but is absent from @types/leaflet's Map.
  useEffect(() => {
    const map = mapRef.current;
    if (!map) {
      return;
    }
    const tapHandler = /** @type {{tap?: {disable: () => void, enable: () => void}}} */ (
      /** @type {unknown} */ (map)
    ).tap;
    if (isLocked) {
      map.dragging.disable();
      map.touchZoom.disable();
      map.doubleClickZoom.disable();
      tapHandler?.disable();
    } else {
      map.dragging.enable();
      map.touchZoom.enable();
      map.doubleClickZoom.enable();
      tapHandler?.enable();
    }
  }, [isLocked]);

  // fitBounds only when the bounds VALUES change (the old updater refit on
  // every render because `bounds` was a fresh array identity each time;
  // same animation params, no repeated re-animation).
  const boundsKey = JSON.stringify(bounds);
  useEffect(() => {
    const map = mapRef.current;
    if (map && bounds.length > 0) {
      map.fitBounds(bounds, {
        padding: [50, 50],
        maxZoom: 15,
        animate: true,
        duration: 1.2
      });
    }
    // boundsKey is the value-identity of `bounds`; bounds itself is read
    // through it on purpose.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [boundsKey]);

  return <div ref={containerRef} className="leaflet-map-container" />;
}
