/**
 * Injectable wrapper around the browser Geolocation API (PR-13 slice 6).
 *
 * The app never invents coordinates: this module only reports the fix the
 * platform hands back, or an honest typed failure. Tests pass a fake
 * geolocation-like object; the default resolves to `navigator.geolocation`
 * at call time. Failure codes are distinct so the UI can say something
 * true for each one (denied vs unavailable vs timeout vs unsupported).
 */

/** Default platform timeout, matching a patient but bounded first fix. */
export const GEO_TIMEOUT_MS = 10000;
/** A cached fix older than this is not good enough for a "near me" snap. */
const MAX_FIX_AGE_MS = 30000;
/** Own watchdog: a provider that never calls back must still settle. */
const WATCHDOG_GRACE_MS = 500;

/**
 * @typedef {'unsupported'|'denied'|'unavailable'|'timeout'|'unknown'} GeolocationFailureCode
 * @typedef {{lat: number, lng: number, accuracy: number}} GeolocationFix
 */

/** @type {Record<GeolocationFailureCode, string>} */
const MESSAGES = {
  unsupported: "This browser can't share your location. Choose a stop manually.",
  denied: 'Location permission denied. Choose a stop manually.',
  unavailable: 'Location is unavailable right now. Choose a stop manually.',
  timeout: 'Location request timed out. Choose a stop manually.',
  unknown: "We couldn't get your location. Choose a stop manually."
};

/**
 * @param {GeolocationFailureCode} code
 * @returns {string} User-facing copy for that failure.
 */
export function geolocationErrorMessage(code) {
  return MESSAGES[code] ?? MESSAGES.unknown;
}

export class GeolocationError extends Error {
  /**
   * @param {GeolocationFailureCode} code
   */
  constructor(code) {
    super(geolocationErrorMessage(code));
    this.name = 'GeolocationError';
    /** @type {GeolocationFailureCode} */
    this.code = code;
  }
}

/** @type {GeolocationFailureCode[]} */
const KNOWN_CODES = ['denied', 'unavailable', 'timeout'];

/**
 * @typedef {Object} GetCurrentPositionOptions
 * @property {Geolocation|{getCurrentPosition?: Function}|null} [geolocation] Provider; defaults to navigator.geolocation.
 * @property {number} [timeoutMs] Platform timeout; the watchdog allows a small grace on top.
 */

/**
 * Resolves one platform fix as `{lat, lng, accuracy}`, or rejects with a
 * `GeolocationError` carrying a distinct code. Never resolves a made-up
 * position: malformed provider answers are reported as unavailable.
 *
 * @param {GetCurrentPositionOptions} [options]
 * @returns {Promise<GeolocationFix>}
 */
export function getCurrentPosition(options = {}) {
  const { geolocation = undefined, timeoutMs = GEO_TIMEOUT_MS } = options;
  const provider =
    geolocation !== undefined
      ? geolocation
      : typeof navigator !== 'undefined'
        ? navigator.geolocation
        : null;

  if (!provider || typeof /** @type {{getCurrentPosition?: unknown}} */ (provider).getCurrentPosition !== 'function') {
    return Promise.reject(new GeolocationError('unsupported'));
  }

  return new Promise((resolve, reject) => {
    /** @type {ReturnType<typeof setTimeout> | undefined} */
    let watchdog;
    let settled = false;

    /** @param {GeolocationFailureCode} code */
    const fail = (code) => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(watchdog);
      reject(new GeolocationError(code));
    };

    watchdog = setTimeout(() => fail('timeout'), timeoutMs + WATCHDOG_GRACE_MS);

    try {
      /** @type {{getCurrentPosition: Function}} */ (provider).getCurrentPosition(
        (/** @type {GeolocationPosition} */ position) => {
          if (settled) {
            return;
          }
          const coords = position?.coords;
          const lat = coords?.latitude;
          const lng = coords?.longitude;
          const accuracy = coords?.accuracy;
          if (
            typeof lat !== 'number' ||
            typeof lng !== 'number' ||
            !Number.isFinite(lat) ||
            !Number.isFinite(lng) ||
            Math.abs(lat) > 90 ||
            Math.abs(lng) > 180
          ) {
            fail('unavailable');
            return;
          }
          settled = true;
          clearTimeout(watchdog);
          resolve({
            lat,
            lng,
            accuracy: typeof accuracy === 'number' && Number.isFinite(accuracy) ? accuracy : 0
          });
        },
        (/** @type {GeolocationPositionError} */ error) => {
          const numeric = /** @type {{code?: unknown}} */ (error)?.code;
          const code =
            typeof numeric === 'number' && KNOWN_CODES[numeric - 1] ? KNOWN_CODES[numeric - 1] : 'unknown';
          fail(code);
        },
        { enableHighAccuracy: false, timeout: timeoutMs, maximumAge: MAX_FIX_AGE_MS }
      );
    } catch {
      fail('unavailable');
    }
  });
}
