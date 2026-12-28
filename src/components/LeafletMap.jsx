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
 * @property {() => void} [onTileError] Fired per failed tile.
 * @property {() => void} [onTileLoad] Fired on the layer `load` event
 *   (a whole batch of tiles finished), never per tile.
 */

// Default Valenzuela view (was RouteMap's MapContainer center/zoom).
const DEFAULT_CENTER = /** @type {[number, number]} */ ([14.6812, 120.9763]);
const DEFAULT_ZOOM = 13;

/**
 * @param {Props} props
 * @returns {import('react').JSX.Element}
 */
export default function LeafletMap(props) {
  const { segments, markers, bounds, isLocked, onTileError, onTileLoad } = props;
  // Tile callbacks are read through a ref so the init-once tile layer
  // always calls the caller's latest handlers.
  const tileCallbacks = useRef({ onTileError, onTileLoad });
  useEffect(() => {
    tileCallbacks.current = { onTileError, onTileLoad };
  });
  const containerRef = useRef(/** @type {HTMLDivElement | null} */ (null));
  const mapRef = useRef(/** @type {import('leaflet').Map | null} */ (null));
  const groupRef = useRef(/** @type {import('leaflet').LayerGroup | null} */ (null));
  // Live layers keyed for in-place reconciliation (segments by index,
  // markers by id), so updates never discard layers or close popups.
  const segmentLayers = useRef(new Map());
  const markerLayers = useRef(new Map());

  // Init once; teardown removes the map (Leaflet cleans its DOM/listeners).
  useEffect(() => {
    if (!containerRef.current) {
      return;
    }
    const map = L.map(containerRef.current, { scrollWheelZoom: true }).setView(DEFAULT_CENTER, DEFAULT_ZOOM);
    // Accessible names for Leaflet's own controls (PR-11 slice 8): the
    // zoom +/- anchors rely on title alone, and the popup close glyph
    // announces as a bare multiplication sign. Name both explicitly;
    // the popup close arrives later, so name it on popupopen.
    containerRef.current.querySelector('.leaflet-control-zoom-in')?.setAttribute('aria-label', 'Zoom in');
    containerRef.current.querySelector('.leaflet-control-zoom-out')?.setAttribute('aria-label', 'Zoom out');
    map.on('popupopen', () => {
      containerRef.current?.querySelector('.leaflet-popup-close-button')?.setAttribute('aria-label', 'Close popup');
    });
    const tiles = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
    }).addTo(map);
    tiles.on('tileerror', (event) => {
      // Ignore errors from tiles superseded by pan/zoom (aborted loads
      // of tiles no longer tracked): only visible-tile failures count.
      // `_tiles` keys are `x:y:z` (GridLayer._tileCoordsToKey).
      const tracked = /** @type {{_tiles?: Record<string, unknown>}} */ (
        /** @type {unknown} */ (tiles)
      )._tiles;
      const coords = /** @type {{coords?: {x: number, y: number, z: number}}} */ (
        /** @type {unknown} */ (event)
      ).coords;
      if (!tracked || !coords || `${coords.x}:${coords.y}:${coords.z}` in tracked) {
        tileCallbacks.current.onTileError?.();
      }
    });
    // Batch quiescence, not per-tile: the caller decides failure per
    // batch (errored batch keeps the notice, clean batch clears it).
    tiles.on('load', () => tileCallbacks.current.onTileLoad?.());
    groupRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;
    // The container can resize without a window resize: the offline strip
    // pushes the dashboard down and back up, and Leaflet only re-reads its
    // size on a window resize. Without this the exposed band stays part of
    // the stale viewport until a pan or zoom.
    const resizeObserver = new ResizeObserver(() => {
      mapRef.current?.invalidateSize({ pan: false });
    });
    resizeObserver.observe(containerRef.current);
    const segmentsByIndex = segmentLayers.current;
    const markersById = markerLayers.current;
    return () => {
      resizeObserver.disconnect();
      map.remove();
      mapRef.current = null;
      groupRef.current = null;
      // Layers belonged to the removed map; a StrictMode remount must
      // re-create them in the new group, not reconcile detached ones.
      segmentsByIndex.clear();
      markersById.clear();
    };
  }, []);

  // Data layers: reconcile in place, keyed like react-leaflet's children
  // were (segment order, marker id), so position/style/content updates
  // keep layer instances - and any open popup - alive across lock
  // toggles, rerenders, and OSRM coordinate arrivals.
  useEffect(() => {
    const group = groupRef.current;
    if (!group) {
      return;
    }
    const seenSegments = new Set();
    segments.forEach((segment, idx) => {
      seenSegments.add(idx);
      const style = {
        color: segment.color,
        weight: 5,
        opacity: 0.85,
        dashArray: segment.dashArray ?? undefined
      };
      const existing = segmentLayers.current.get(idx);
      if (!existing) {
        segmentLayers.current.set(
          idx,
          L.polyline(segment.positions, style).bindPopup(segment.popupHtml).addTo(group)
        );
      } else {
        existing.setLatLngs(segment.positions);
        existing.setStyle(style);
        existing.bindPopup(segment.popupHtml);
      }
    });
    for (const [idx, layer] of segmentLayers.current) {
      if (!seenSegments.has(idx)) {
        group.removeLayer(layer);
        segmentLayers.current.delete(idx);
      }
    }

    const seenMarkers = new Set();
    for (const marker of markers) {
      seenMarkers.add(marker.id);
      const existing = markerLayers.current.get(marker.id);
      if (!existing) {
        markerLayers.current.set(
          marker.id,
          L.marker(marker.position, { icon: marker.icon }).bindPopup(marker.popupHtml).addTo(group)
        );
      } else {
        existing.setLatLng(marker.position);
        existing.setIcon(marker.icon);
        existing.bindPopup(marker.popupHtml);
      }
    }
    for (const [id, layer] of markerLayers.current) {
      if (!seenMarkers.has(id)) {
        group.removeLayer(layer);
        markerLayers.current.delete(id);
      }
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

  // Reduced motion (PR-11 slice 7): CSS motion is already killed by the
  // global PR-10 media rule; the JS-driven fitBounds flight is the one
  // motion source CSS cannot reach. Track the preference in a ref (with
  // a live listener) so toggling the OS setting applies to the next fit
  // without refitting on toggle.
  const reducedMotionRef = useRef(false);
  useEffect(() => {
    const query = window.matchMedia('(prefers-reduced-motion: reduce)');
    reducedMotionRef.current = query.matches;
    /** @param {MediaQueryListEvent} event */
    const onChange = (event) => { reducedMotionRef.current = event.matches; };
    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
  }, []);

  // fitBounds only when the bounds VALUES change (the old updater refit on
  // every render because `bounds` was a fresh array identity each time;
  // same animation params, no repeated re-animation).
  const boundsKey = JSON.stringify(bounds);
  useEffect(() => {
    const map = mapRef.current;
    if (map && bounds.length > 0) {
      const reduced = reducedMotionRef.current;
      map.fitBounds(bounds, {
        padding: [50, 50],
        maxZoom: 15,
        animate: !reduced,
        duration: reduced ? 0 : 1.2
      });
    }
    // boundsKey is the value-identity of `bounds`; `bounds` is read
    // through it on purpose.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [boundsKey]);

  return <div ref={containerRef} className="leaflet-map-container" />;
}
