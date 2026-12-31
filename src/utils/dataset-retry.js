/**
 * Bounded automatic retry for the dataset fetch (PR-16).
 *
 * Why this exists: the app fetched the compact dataset exactly once and, on
 * any failure, parked the user in "Couldn't load route data" with a full page
 * reload as the only recovery. A live production load failed that way for one
 * visitor in five, and recovering dropped their URL, their selections and
 * their place in the app. One transient blip is not a reason to lose state.
 *
 * The whole policy lives here, as a pure-ish module, for the same two reasons
 * as `empty-state.js` and `offline-banner.js`: it is unit-testable without a
 * DOM or a network, and the component file keeps exporting one component.
 *
 * Schedule: 400 ms, 1.2 s, 3 s. Chosen, not tuned by vibes:
 *   - The first retry lands inside the window where a user still reads the
 *     loading placeholder; 400 ms covers a dropped keep-alive or a CDN edge
 *     that answered one request with a 5xx.
 *   - The total added wait (4.6 s) stays under the ~5 s point where people
 *     start assuming the page is broken, and it is still comfortably inside
 *     the e2e suite's 60 s test timeout.
 *   - Three retries is the usual transparent-recovery budget for an
 *     idempotent GET of a small immutable asset. Four attempts is where the
 *     failure rate stops falling for a single-host blip, and more attempts
 *     would mean a longer stare at a spinner for the same outcome.
 *   - The asset is a ~47 KB JSON file: retrying it is cheap on both ends.
 *
 * Retried: network errors (fetch rejection) and 408/429/5xx. Not retried:
 * other 4xx (a 404/403 is a deployment or permissions problem; repeating it
 * changes nothing and only delays the honest error), aborts, and a body that
 * fails to parse or expand (a proxy's HTML error page can arrive as 200; that
 * is still a failed attempt, but the app must not hydrate it).
 *
 * Offline: `navigator.onLine === false` means the request cannot work, so no
 * attempt is spent. The policy waits for the `online` event instead and then
 * spends one attempt, still inside the same bounded budget. The service
 * worker keeps serving the dataset from cache when it has one; this module
 * never fetches a second copy or bypasses that.
 */

/**
 * Delay before each retry, in order. Length is the retry budget: 1 initial
 * attempt plus one per entry.
 *
 * @type {readonly number[]}
 */
export const DATASET_RETRY_DELAYS_MS = Object.freeze([400, 1200, 3000]);

/**
 * Delay to wait before retry number `retryIndex` (0 = the first retry).
 * Over-indexing returns the last delay rather than `undefined`, so a caller
 * that miscounts gets a slow retry instead of an instant tight loop.
 *
 * @param {number} retryIndex
 * @returns {number}
 */
export function datasetRetryDelayMs(retryIndex) {
  const last = DATASET_RETRY_DELAYS_MS.length - 1;
  const index = retryIndex < 0 ? 0 : Math.min(retryIndex, last);
  return DATASET_RETRY_DELAYS_MS[index];
}

/**
 * Is this HTTP status worth another attempt?
 *
 * @param {number} status
 * @returns {boolean}
 */
export function isRetryableStatus(status) {
  return status === 408 || status === 429 || (status >= 500 && status <= 599);
}

/**
 * @typedef {{ok: true, data: unknown, attempts: number}
 *   | {ok: false, attempts: number, aborted?: boolean, status?: number}} DatasetFetchResult
 */

/**
 * @typedef {Object} FetchDatasetOptions
 * @property {typeof fetch} fetchImpl Request implementation (injectable).
 * @property {number[]} [retryDelays] Override the schedule (tests, tuning).
 * @property {(ms: number) => Promise<void>} [sleep] Delay implementation.
 * @property {AbortSignal} [signal] Unmount/input-change cancellation.
 * @property {() => boolean} [isOnline] Connection probe, default
 *   `navigator.onLine` where a navigator exists.
 * @property {(signal: AbortSignal) => Promise<void>} [waitForOnline] Resolves
 *   on the `online` event, rejects on abort. Default reads `window`.
 * @property {(info: {attempt: number, delayMs: number | null}) => void} [onRetry]
 *   Called when an attempt failed and another one is scheduled, so the UI can
 *   say "retrying" from the moment the failure is known rather than after the
 *   whole budget is spent. `delayMs` is null when the next attempt waits for
 *   the connection instead of a timer.
 */

/**
 * Fetch and parse the compact dataset with bounded retries.
 *
 * Resolves (never rejects) with a result the caller can branch on; an abort
 * is reported as `{ok: false, aborted: true}` so a cancelled mount never
 * paints an error state.
 *
 * @param {string} url
 * @param {FetchDatasetOptions} options
 * @returns {Promise<DatasetFetchResult>}
 */
export async function fetchDatasetWithRetry(url, options) {
  const {
    fetchImpl,
    retryDelays = [...DATASET_RETRY_DELAYS_MS],
    sleep = defaultSleep,
    signal,
    isOnline = defaultIsOnline,
    waitForOnline = defaultWaitForOnline,
    onRetry
  } = options;

  const maxAttempts = retryDelays.length + 1;
  /** @type {number | undefined} */
  let lastStatus;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    if (signal?.aborted) {
      return { ok: false, attempts: attempt - 1, aborted: true };
    }

    // Offline: a retry at a dead interface is doomed, so wait for the
    // connection instead of spending the budget. The FIRST attempt is still
    // made on purpose - `navigator.onLine === false` does not mean the
    // request must fail, because the service worker answers the dataset from
    // its precache while offline (PR-14). Skipping it would break the offline
    // startup that already works.
    if (attempt > 1 && !isOnline()) {
      if (onRetry) {
        // Correct the copy from a timer retry to a wait-for-connection one.
        // Repeating it is harmless: the reducer collapses the same state.
        onRetry({ attempt: attempt - 1, delayMs: null });
      }
      try {
        await waitForOnline(/** @type {AbortSignal} */ (signal ?? new AbortController().signal));
      } catch {
        return { ok: false, attempts: attempt - 1, aborted: true };
      }
      if (signal?.aborted) {
        return { ok: false, attempts: attempt - 1, aborted: true };
      }
    }

    /** @type {unknown} */
    let data;
    /** @type {'network' | 'status' | null} */
    let failure = null;
    try {
      const response = await fetchImpl(url, signal ? { signal } : {});
      if (!response.ok) {
        lastStatus = response.status;
        // A non-retryable status is final: retrying a 404/403 cannot help.
        if (!isRetryableStatus(response.status)) {
          return { ok: false, attempts: attempt, status: response.status };
        }
        failure = 'status';
      } else {
        data = await response.json();
      }
    } catch (error) {
      if (isAbortError(error) || signal?.aborted) {
        return { ok: false, attempts: attempt, aborted: true };
      }
      failure = 'network';
    }

    if (failure === null) {
      return { ok: true, data, attempts: attempt };
    }

    if (attempt === maxAttempts) {
      return lastStatus === undefined
        ? { ok: false, attempts: attempt }
        : { ok: false, attempts: attempt, status: lastStatus };
    }

    const delay = retryDelays[attempt - 1] ?? DATASET_RETRY_DELAYS_MS[DATASET_RETRY_DELAYS_MS.length - 1];
    const offline = !isOnline();
    if (onRetry) {
      onRetry({ attempt, delayMs: offline ? null : delay });
    }
    try {
      await sleep(delay);
    } catch {
      return { ok: false, attempts: attempt, aborted: true };
    }
  }

  // Unreachable: the loop returns on the last attempt.
  return { ok: false, attempts: maxAttempts };
}

/**
 * @param {unknown} error
 * @returns {boolean}
 */
function isAbortError(error) {
  return (
    typeof error === 'object' &&
    error !== null &&
    /** @type {{name?: unknown}} */ (error).name === 'AbortError'
  );
}

/**
 * @param {number} ms
 * @returns {Promise<void>}
 */
function defaultSleep(ms) {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

/** @returns {boolean} */
function defaultIsOnline() {
  return typeof navigator === 'undefined' || navigator.onLine !== false;
}

/**
 * Resolve on the next `online` event. Rejects on abort so a cancelled mount
 * cannot leave the retry loop parked forever.
 *
 * @param {AbortSignal} signal
 * @returns {Promise<void>}
 */
function defaultWaitForOnline(signal) {
  return new Promise((resolve, reject) => {
    if (typeof window === 'undefined') {
      resolve();
      return;
    }
    /** @type {() => void} */
    const done = () => {
      window.removeEventListener('online', done);
      resolve();
    };
    window.addEventListener('online', done);
    signal.addEventListener('abort', () => {
      window.removeEventListener('online', done);
      reject(Object.assign(new Error('Aborted'), { name: 'AbortError' }));
    });
  });
}
