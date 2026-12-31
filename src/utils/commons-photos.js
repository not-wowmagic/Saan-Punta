// Wikimedia Commons location photos (PR-19).
//
// Fetches nearby photographs for a route's key stops from the free
// Commons geosearch API (origin=*, no key), filters to actual photos
// with free licenses inside a small radius, formats attribution text,
// and caches results per stop in memory. Pure parsing/formatting is
// separated so it is unit-testable without network.

/** @type {string} */
export const COMMONS_API_URL = 'https://commons.wikimedia.org/w/api.php';
/** @type {number} */
export const COMMONS_RADIUS_METERS = 400;
/** @type {number} */
export const COMMONS_PER_STOP_LIMIT = 2;
/** @type {number} */
export const COMMONS_TOTAL_LIMIT = 6;
/** @type {number} */
export const COMMONS_MAX_STOPS = 4;
/** @type {number} */
export const COMMONS_THUMB_WIDTH = 320;
/** @type {number} */
export const COMMONS_TIMEOUT_MS = 6000;
const CACHE_MAX_ENTRIES = 32;
const MAX_AUTHOR_LENGTH = 80;
const ALLOWED_MIME = /^image\/(jpeg|png|webp)$/i;

/**
 * @typedef {{ lat: number, lng: number }} LatLng
 * @typedef {{ id: string, name: string, lat: number, lng: number, type?: string }} PhotoStop
 * @typedef {Object} LocationPhoto
 * @property {string} id
 * @property {string} title
 * @property {string} thumbUrl
 * @property {string} descriptionUrl
 * @property {string} author
 * @property {string} license
 * @property {number} distanceMeters
 * @property {number} lat
 * @property {number} lng
 * @property {string} placeName
 * @property {string} alt
 */

/**
 * Great-circle distance in metres.
 * @param {LatLng} a
 * @param {LatLng} b
 * @returns {number}
 */
export function haversineMeters(a, b) {
  const toRad = (/** @type {number} */ deg) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * Builds the Commons geosearch + imageinfo URL for one stop.
 * @param {{ lat: number, lng: number, radiusMeters?: number, limit?: number }} options
 * @returns {string}
 */
export function buildCommonsPhotoUrl(options) {
  const {
    lat,
    lng,
    radiusMeters = COMMONS_RADIUS_METERS,
    limit = 8
  } = options;
  const params = new URLSearchParams({
    action: 'query',
    generator: 'geosearch',
    ggscoord: `${lat}|${lng}`,
    ggsradius: String(radiusMeters),
    ggslimit: String(limit),
    ggsnamespace: '6',
    prop: 'coordinates|imageinfo',
    iiprop: 'url|extmetadata|mime',
    iiextmetadatafilter: 'Artist|LicenseShortName|ObjectName|Credit',
    iiurlwidth: String(COMMONS_THUMB_WIDTH),
    format: 'json',
    formatversion: '2',
    origin: '*'
  });
  return `${COMMONS_API_URL}?${params.toString()}`;
}

/**
 * Strips HTML tags + common entities from Commons metadata so values can
 * be rendered as plain text (never injected as HTML).
 * @param {unknown} value
 * @returns {string}
 */
export function stripHtml(value) {
  if (typeof value !== 'string') return '';
  // Single pass: decoding chained replacements would double-unescape
  // inputs like "&amp;#39;" (CodeQL js/double-escaping).
  const decoded = value
    .replace(/<[^>]*>/g, ' ')
    .replace(/&(nbsp|amp|lt|gt|quot|apos|#0*39|#x0*27|#\d+);/gi, (entity, name) => {
      const key = String(name).toLowerCase();
      if (key === 'nbsp') return ' ';
      if (key === 'amp') return '&';
      if (key === 'lt') return '<';
      if (key === 'gt') return '>';
      if (key === 'quot') return '"';
      if (key === 'apos') return "'";
      const parsed = key.startsWith('#x') ? Number.parseInt(key.slice(2), 16) : Number(key.slice(1));
      return Number.isFinite(parsed) && parsed > 0 && parsed < 0x110000
        ? String.fromCodePoint(parsed)
        : '';
    });
  return decoded.replace(/\s+/g, ' ').trim();
}

/**
 * Free-license allowlist: CC0/public domain/CC BY/CC BY-SA/GFDL, and
 * explicitly rejects NC/ND/non-free/fair-use strings.
 * @param {string} shortName
 * @returns {boolean}
 */
export function isFreeLicense(shortName) {
  if (typeof shortName !== 'string') return false;
  const normalized = shortName.trim().toLowerCase();
  if (!normalized) return false;
  if (/(^|[\s-])(nc|nd)([\s-]|$)|non-?commercial|no-?deriv|fair use|all rights reserved/.test(normalized)) {
    return false;
  }
  return /^(cc0|cc[ -]zero|public domain|pd\b|pd-|cc[ -]by([ -]sa)?\b|cc[ -]by([ -]sa)?[ -]?\d|gfdl\b)/.test(
    normalized
  );
}

/**
 * Reads one extmetadata value as plain text.
 * @param {Record<string, unknown>} metadata
 * @param {string} key
 * @returns {string}
 */
function metaValue(metadata, key) {
  const entry = metadata[key];
  if (!entry || typeof entry !== 'object') return '';
  const value = /** @type {{ value?: unknown }} */ (entry).value;
  return stripHtml(value);
}

/**
 * Parses a Commons geosearch response into filtered, attributed photo
 * records: actual photographs (jpeg/png/webp), free license only, inside
 * the radius, sorted nearest-first and capped per stop.
 *
 * @param {unknown} payload
 * @param {{ lat: number, lng: number, stopName?: string, radiusMeters?: number, maxPhotos?: number }} options
 * @returns {LocationPhoto[]}
 */
export function parseCommonsPhotos(payload, options) {
  const {
    lat,
    lng,
    stopName = '',
    radiusMeters = COMMONS_RADIUS_METERS,
    maxPhotos = COMMONS_PER_STOP_LIMIT
  } = options;
  if (!payload || typeof payload !== 'object') return [];
  const query = /** @type {{ query?: { pages?: unknown } }} */ (payload).query;
  const pages = query?.pages;
  const list = Array.isArray(pages)
    ? pages
    : pages && typeof pages === 'object'
      ? Object.values(/** @type {Record<string, unknown>} */ (pages))
      : [];
  /** @type {LocationPhoto[]} */
  const photos = [];
  for (const rawPage of list) {
    if (!rawPage || typeof rawPage !== 'object') continue;
    const page = /** @type {{ pageid?: unknown, title?: unknown, coordinates?: unknown, imageinfo?: unknown }} */ (rawPage);
    const imageinfoList = page.imageinfo;
    const imageinfo = Array.isArray(imageinfoList) && imageinfoList.length > 0 ? imageinfoList[0] : null;
    if (!imageinfo || typeof imageinfo !== 'object') continue;
    const info = /** @type {{ mime?: unknown, thumburl?: unknown, descriptionurl?: unknown, extmetadata?: unknown }} */ (
      imageinfo
    );
    if (typeof info.mime !== 'string' || !ALLOWED_MIME.test(info.mime)) continue;
    const metadata =
      info.extmetadata && typeof info.extmetadata === 'object'
        ? /** @type {Record<string, unknown>} */ (info.extmetadata)
        : {};
    const license = metaValue(metadata, 'LicenseShortName');
    if (!isFreeLicense(license)) continue;
    if (typeof info.thumburl !== 'string' || !/^https:\/\//.test(info.thumburl)) continue;
    if (typeof info.descriptionurl !== 'string' || !/^https:\/\//.test(info.descriptionurl)) continue;
    const coordsList = page.coordinates;
    const coordinate = Array.isArray(coordsList) && coordsList.length > 0 ? coordsList[0] : null;
    const coordObj =
      coordinate && typeof coordinate === 'object'
        ? /** @type {{ lat?: unknown, lon?: unknown, lng?: unknown }} */ (coordinate)
        : null;
    const photoLat = Number(coordObj?.lat);
    const photoLng = Number(coordObj?.lon ?? coordObj?.lng);
    if (!Number.isFinite(photoLat) || !Number.isFinite(photoLng)) continue;
    const distanceMeters = haversineMeters({ lat, lng }, { lat: photoLat, lng: photoLng });
    if (distanceMeters > radiusMeters) continue;

    const rawTitle = stripHtml(page.title) || 'Untitled photo';
    const title = rawTitle
      .replace(/^File:/i, '')
      .replace(/\.[a-z0-9]{2,5}$/i, '')
      .trim() || 'Untitled photo';
    const authorRaw = metaValue(metadata, 'Artist') || metaValue(metadata, 'Credit') || 'Unknown author';
    const author =
      authorRaw.length > MAX_AUTHOR_LENGTH
        ? `${authorRaw.slice(0, MAX_AUTHOR_LENGTH - 1).trimEnd()}…`
        : authorRaw;
    const pageId = page.pageid !== undefined && page.pageid !== null ? String(page.pageid) : `${rawTitle}:${photoLat}:${photoLng}`;
    const place = stopName || 'Route stop';
    photos.push({
      id: `commons-${pageId}`,
      title,
      thumbUrl: info.thumburl,
      descriptionUrl: info.descriptionurl,
      author,
      license,
      distanceMeters,
      lat: photoLat,
      lng: photoLng,
      placeName: place,
      alt: `Photo near ${place}: ${title}`
    });
  }
  photos.sort((a, b) => a.distanceMeters - b.distanceMeters || a.title.localeCompare(b.title));
  return photos.slice(0, Math.max(0, maxPhotos));
}

/**
 * Visible attribution string for one photo (author + license).
 * @param {{ author: string, license: string }} photo
 * @returns {string}
 */
export function formatPhotoAttribution(photo) {
  return `${photo.author} · ${photo.license}`;
}

/**
 * Picks the route's key stops for photos: start, destination, then
 * transfers, deduplicated and capped (max 4 stops = at most 4 API calls).
 * @param {Array<{ id: string, name: string, lat: number, lng: number, type?: string }>} routeNodes
 * @param {number} [maxStops]
 * @returns {PhotoStop[]}
 */
export function selectPhotoStops(routeNodes, maxStops = COMMONS_MAX_STOPS) {
  /** @type {PhotoStop[]} */
  const ordered = [];
  const seen = new Set();
  /** @param {{ id: string, name: string, lat: number, lng: number, type?: string } | undefined} node */
  const add = (node) => {
    if (!node || seen.has(node.id)) return;
    seen.add(node.id);
    ordered.push({ id: node.id, name: node.name, lat: node.lat, lng: node.lng, type: node.type });
  };
  add(routeNodes.find((node) => node.type === 'start'));
  add(routeNodes.find((node) => node.type === 'end'));
  for (const node of routeNodes) {
    if (node.type === 'transfer') add(node);
  }
  return ordered.slice(0, maxStops);
}

/** @type {Map<string, LocationPhoto[]>} */
const photoCache = new Map();

/** Clears the in-memory stop photo cache (tests / explicit reset). */
export function clearCommonsPhotoCache() {
  photoCache.clear();
}

/**
 * @param {number} lat
 * @param {number} lng
 * @returns {string}
 */
function cacheKeyFor(lat, lng) {
  return `${lat.toFixed(4)},${lng.toFixed(4)}`;
}

/**
 * @param {string} key
 * @param {LocationPhoto[]} photos
 */
function rememberPhotos(key, photos) {
  if (photoCache.size >= CACHE_MAX_ENTRIES) {
    const oldest = photoCache.keys().next().value;
    if (oldest !== undefined) photoCache.delete(oldest);
  }
  photoCache.set(key, photos);
}

/**
 * Fetches (or returns cached) nearby photos for one stop. Never rejects;
 * failures/aborts return [] so the strip hides gracefully.
 *
 * @param {PhotoStop} stop
 * @param {Object} [options]
 * @param {AbortSignal} [options.signal]
 * @param {typeof fetch} [options.fetchImpl]
 * @param {number} [options.radiusMeters]
 * @param {number} [options.maxPhotos]
 * @param {number} [options.timeoutMs]
 * @returns {Promise<LocationPhoto[]>}
 */
export async function fetchStopPhotos(stop, options = {}) {
  const {
    signal,
    fetchImpl = fetch,
    radiusMeters = COMMONS_RADIUS_METERS,
    maxPhotos = COMMONS_PER_STOP_LIMIT,
    timeoutMs = COMMONS_TIMEOUT_MS
  } = options;
  const key = cacheKeyFor(stop.lat, stop.lng);
  const cached = photoCache.get(key);
  if (cached) return cached;
  if (signal?.aborted) return [];
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const onCallerAbort = () => controller.abort();
  signal?.addEventListener('abort', onCallerAbort, { once: true });
  try {
    const response = await fetchImpl(
      buildCommonsPhotoUrl({ lat: stop.lat, lng: stop.lng, radiusMeters }),
      { signal: controller.signal }
    );
    if (!response.ok) return [];
    const data = await response.json();
    if (signal?.aborted) return [];
    const photos = parseCommonsPhotos(data, {
      lat: stop.lat,
      lng: stop.lng,
      stopName: stop.name,
      radiusMeters,
      maxPhotos
    });
    rememberPhotos(key, photos);
    return photos;
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onCallerAbort);
  }
}

/**
 * Fetches photos for a route's key stops in parallel, deduplicates by
 * Commons page id, and caps the total shown.
 *
 * @param {Array<{ id: string, name: string, lat: number, lng: number, type?: string }>} routeNodes
 * @param {Object} [options]
 * @param {AbortSignal} [options.signal]
 * @param {typeof fetch} [options.fetchImpl]
 * @param {number} [options.totalLimit]
 * @returns {Promise<LocationPhoto[]>}
 */
export async function fetchRoutePhotos(routeNodes, options = {}) {
  const { totalLimit = COMMONS_TOTAL_LIMIT } = options;
  const stops = selectPhotoStops(routeNodes);
  if (stops.length === 0) return [];
  const perStop = await Promise.all(stops.map((stop) => fetchStopPhotos(stop, options)));
  /** @type {LocationPhoto[]} */
  const merged = [];
  const seen = new Set();
  for (const photos of perStop) {
    for (const photo of photos) {
      const dedupeKey = `${photo.id}:${photo.lat}:${photo.lng}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      merged.push(photo);
      if (merged.length >= totalLimit) return merged;
    }
  }
  return merged;
}
