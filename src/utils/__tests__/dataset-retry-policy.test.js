import { describe, it, expect, vi } from 'vitest';
import {
  DATASET_RETRY_DELAYS_MS,
  datasetRetryDelayMs,
  isRetryableStatus,
  fetchDatasetWithRetry
} from '../dataset-retry';

// The bug this pins: the dataset fetch had exactly one attempt. A transient
// network blip on a cold load left the app in the "Couldn't load route data"
// state with a full page reload as the only way out. The policy below is the
// contract the app's mount effect relies on.

describe('retry schedule', () => {
  it('is a small fixed schedule the user can wait out', () => {
    expect(DATASET_RETRY_DELAYS_MS).toEqual([400, 1200, 3000]);
  });

  it('maps attempt 0 to the first delay and holds the last delay after that', () => {
    expect(datasetRetryDelayMs(0)).toBe(DATASET_RETRY_DELAYS_MS[0]);
    expect(datasetRetryDelayMs(1)).toBe(DATASET_RETRY_DELAYS_MS[1]);
    expect(datasetRetryDelayMs(2)).toBe(DATASET_RETRY_DELAYS_MS[2]);
    // Defensive: no NaN/undefined delay for a caller that over-indexes.
    expect(datasetRetryDelayMs(99)).toBe(DATASET_RETRY_DELAYS_MS[DATASET_RETRY_DELAYS_MS.length - 1]);
  });

  it('is strictly increasing (exponential-ish backoff, not a fixed poll)', () => {
    for (let i = 1; i < DATASET_RETRY_DELAYS_MS.length; i += 1) {
      expect(DATASET_RETRY_DELAYS_MS[i]).toBeGreaterThan(DATASET_RETRY_DELAYS_MS[i - 1]);
    }
  });

  it('classifies statuses: 5xx and 408/429 retry, other 4xx do not', () => {
    expect(isRetryableStatus(500)).toBe(true);
    expect(isRetryableStatus(503)).toBe(true);
    expect(isRetryableStatus(408)).toBe(true);
    expect(isRetryableStatus(429)).toBe(true);
    expect(isRetryableStatus(404)).toBe(false);
    expect(isRetryableStatus(403)).toBe(false);
    expect(isRetryableStatus(200)).toBe(false);
  });
});

/**
 * A fetch stub that answers from a script, one entry per call.
 * `{status}` completes; `{error}` rejects like a network failure.
 *
 * @param {Array<{status?: number, error?: Error, body?: unknown}>} script
 */
function scriptedFetch(script) {
  const calls = [];
  const impl = vi.fn(async (url, init) => {
    calls.push({ url, init, signal: init?.signal });
    const step = script[Math.min(calls.length - 1, script.length - 1)];
    if (step.error) {
      throw step.error;
    }
    const status = step.status ?? 200;
    return {
      ok: status >= 200 && status < 300,
      status,
      json: async () => step.body ?? { v: 1, nodes: [], legs: [] }
    };
  });
  return { impl, calls };
}

/** Every delay the policy actually waited, in order. */
function sleepRecorder() {
  /** @type {number[]} */
  const slept = [];
  return {
    slept,
    sleep: async (/** @type {number} */ ms) => {
      slept.push(ms);
    }
  };
}

describe('fetchDatasetWithRetry', () => {
  it('returns the parsed body on the first success without waiting', async () => {
    const body = { v: 1, nodes: [['a', 'A', 1, 2]], legs: [] };
    const { impl, calls } = scriptedFetch([{ status: 200, body }]);
    const { slept, sleep } = sleepRecorder();

    const result = await fetchDatasetWithRetry('/assets/dataset.json', {
      fetchImpl: impl,
      sleep
    });

    expect(result).toEqual({ ok: true, data: body, attempts: 1 });
    expect(calls).toHaveLength(1);
    expect(slept).toEqual([]);
  });

  it('retries a network error, then succeeds, reporting the attempts used', async () => {
    const body = { v: 1, nodes: [], legs: [['l', 'a', 'b']] };
    const { impl, calls } = scriptedFetch([
      { error: new TypeError('Failed to fetch') },
      { status: 200, body }
    ]);
    const { slept, sleep } = sleepRecorder();

    const result = await fetchDatasetWithRetry('/assets/dataset.json', {
      fetchImpl: impl,
      sleep
    });

    expect(result).toEqual({ ok: true, data: body, attempts: 2 });
    expect(calls).toHaveLength(2);
    expect(slept).toEqual([400]);
  });

  it('retries a retryable status (503) and succeeds on the next attempt', async () => {
    const body = { v: 1, nodes: [], legs: [] };
    const { impl, calls } = scriptedFetch([{ status: 503 }, { status: 200, body }]);
    const { slept, sleep } = sleepRecorder();

    const result = await fetchDatasetWithRetry('/assets/dataset.json', {
      fetchImpl: impl,
      sleep
    });

    expect(result.ok).toBe(true);
    expect(result.attempts).toBe(2);
    expect(calls).toHaveLength(2);
    expect(slept).toEqual([400]);
  });

  it('walks the whole schedule then gives up, without a phantom extra attempt', async () => {
    const { impl, calls } = scriptedFetch([{ status: 503 }]);
    const { slept, sleep } = sleepRecorder();

    const result = await fetchDatasetWithRetry('/assets/dataset.json', {
      fetchImpl: impl,
      sleep
    });

    // 1 initial attempt + one per delay, carrying the last status so the
    // caller can tell "server said 503" from "network died".
    expect(result).toEqual({
      ok: false,
      attempts: DATASET_RETRY_DELAYS_MS.length + 1,
      status: 503
    });
    expect(calls).toHaveLength(DATASET_RETRY_DELAYS_MS.length + 1);
    expect(slept).toEqual([...DATASET_RETRY_DELAYS_MS]);
  });

  it('does not retry a non-retryable status (404): that is not a blip', async () => {
    const { impl, calls } = scriptedFetch([{ status: 404 }]);
    const { slept, sleep } = sleepRecorder();

    const result = await fetchDatasetWithRetry('/assets/dataset.json', {
      fetchImpl: impl,
      sleep
    });

    expect(result).toEqual({ ok: false, attempts: 1, status: 404 });
    expect(calls).toHaveLength(1);
    expect(slept).toEqual([]);
  });

  it('reports the status of the last failed attempt after giving up', async () => {
    const { impl } = scriptedFetch([{ status: 500 }, { status: 502 }, { status: 503 }, { status: 504 }]);
    const { sleep } = sleepRecorder();

    const result = await fetchDatasetWithRetry('/assets/dataset.json', {
      fetchImpl: impl,
      sleep
    });

    expect(result).toEqual({ ok: false, attempts: 4, status: 504 });
  });

  it('never retries after an abort and never trips the abort into a retry', async () => {
    const controller = new AbortController();
    const abortError = Object.assign(new Error('Aborted'), { name: 'AbortError' });
    const { impl, calls } = scriptedFetch([{ error: abortError }]);
    const { slept, sleep } = sleepRecorder();

    const result = await fetchDatasetWithRetry('/assets/dataset.json', {
      fetchImpl: impl,
      sleep,
      signal: controller.signal
    });

    expect(result).toEqual({ ok: false, attempts: 1, aborted: true });
    expect(calls).toHaveLength(1);
    expect(slept).toEqual([]);
  });

  it('stops when the signal aborts while a retry is being awaited', async () => {
    const controller = new AbortController();
    const { impl, calls } = scriptedFetch([{ error: new TypeError('Failed to fetch') }]);

    const result = await fetchDatasetWithRetry('/assets/dataset.json', {
      fetchImpl: impl,
      signal: controller.signal,
      sleep: async () => {
        controller.abort();
      }
    });

    expect(result).toEqual({ ok: false, attempts: 1, aborted: true });
    expect(calls).toHaveLength(1);
  });

  it('spends the first attempt offline, because the service worker can answer it from cache', async () => {
    // navigator.onLine === false does not mean the request must fail: the
    // precached dataset is served by the worker (PR-14). Skipping the first
    // attempt would break offline startup, so it is still made.
    const body = { v: 1, nodes: [], legs: [] };
    const { impl, calls } = scriptedFetch([{ status: 200, body }]);
    const { slept, sleep } = sleepRecorder();
    /** @type {string[]} */
    const waits = [];

    const result = await fetchDatasetWithRetry('/assets/dataset.json', {
      fetchImpl: impl,
      sleep,
      isOnline: () => false,
      waitForOnline: async () => {
        waits.push('waited');
      }
    });

    expect(result).toEqual({ ok: true, data: body, attempts: 1 });
    expect(calls).toHaveLength(1);
    // No wait, no backoff: the cached answer arrived immediately.
    expect(waits).toEqual([]);
    expect(slept).toEqual([]);
  });

  it('skips a retry at a dead interface and resumes it on "online"', async () => {
    const body = { v: 1, nodes: [], legs: [] };
    const { impl, calls } = scriptedFetch([{ error: new TypeError('Failed to fetch') }, { status: 200, body }]);
    /** @type {number[]} */
    const slept = [];
    /** @type {() => void} */
    let fireOnline = () => {};
    let online = true;

    const resultPromise = fetchDatasetWithRetry('/assets/dataset.json', {
      fetchImpl: impl,
      sleep: async (ms) => {
        slept.push(ms);
        // The connection dies during the first backoff.
        online = false;
      },
      isOnline: () => online,
      waitForOnline: (/** @type {AbortSignal} */ signal) =>
        new Promise((resolve, reject) => {
          fireOnline = () => resolve(undefined);
          signal.addEventListener('abort', () =>
            reject(Object.assign(new Error('Aborted'), { name: 'AbortError' }))
          );
        })
    });

    // Let the first attempt fail and reach the offline wait.
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(calls).toHaveLength(1);
    expect(slept).toEqual([400]);

    online = true;
    fireOnline();

    const result = await resultPromise;
    expect(result).toEqual({ ok: true, data: body, attempts: 2 });
    expect(calls).toHaveLength(2);
    // The offline wait replaced the second timer delay entirely.
    expect(slept).toEqual([400]);
  });

  it('waits for "online" between failed attempts instead of burning the budget offline', async () => {
    const body = { v: 1, nodes: [], legs: [] };
    const { impl, calls } = scriptedFetch([{ error: new TypeError('Failed to fetch') }, { status: 200, body }]);
    /** @type {Array<() => void>} */
    const onlineResolvers = [];
    let online = true;

    /** @type {Array<{slept: number[]}>} */
    const sleeps = [];
    const pending = fetchDatasetWithRetry('/assets/dataset.json', {
      fetchImpl: impl,
      // The backoff delay is where the connection drops: flip the probe to
      // offline inside it, so the next attempt has to wait for "online".
      sleep: async (ms) => {
        sleeps.push({ slept: [ms] });
        online = false;
      },
      isOnline: () => online,
      waitForOnline: (signal) =>
        new Promise((resolve, reject) => {
          onlineResolvers.push(() => resolve(undefined));
          signal.addEventListener('abort', () =>
            reject(Object.assign(new Error('Aborted'), { name: 'AbortError' }))
          );
        })
    });

    // Let the first attempt fail and reach the retry wait.
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(calls).toHaveLength(1);
    expect(onlineResolvers).toHaveLength(1);

    online = true;
    const resolveOnline = onlineResolvers.shift();
    if (resolveOnline) {
      resolveOnline();
    }

    const result = await pending;
    expect(result.ok).toBe(true);
    expect(calls).toHaveLength(2);
    // The backoff was paid once; the offline wait replaced the second delay.
    expect(sleeps).toHaveLength(1);
  });

  it('rejects a non-JSON body as a failed attempt instead of hydrating garbage', async () => {
    const calls = [];
    const impl = vi.fn(async (url, init) => {
      calls.push({ url, init });
      // A proxy's HTML error page: 200, not ok:false, but not the dataset.
      return { ok: true, status: 200, json: async () => { throw new SyntaxError('Unexpected token <'); } };
    });
    const { sleep } = sleepRecorder();

    const result = await fetchDatasetWithRetry('/assets/dataset.json', {
      fetchImpl: impl,
      sleep
    });

    expect(result.ok).toBe(false);
    expect(calls).toHaveLength(DATASET_RETRY_DELAYS_MS.length + 1);
  });

  it('passes the caller signal to every request so unmount cancels in flight', async () => {
    const controller = new AbortController();
    const { impl, calls } = scriptedFetch([
      { error: new TypeError('Failed to fetch') },
      { status: 200, body: { v: 1, nodes: [], legs: [] } }
    ]);

    await fetchDatasetWithRetry('/assets/dataset.json', {
      fetchImpl: impl,
      sleep: async () => {},
      signal: controller.signal
    });

    expect(calls).toHaveLength(2);
    for (const call of calls) {
      expect(call.signal).toBe(controller.signal);
    }
  });

  it('notifies the caller of each scheduled retry, with the delay it will wait', async () => {
    const { impl } = scriptedFetch([{ status: 503 }]);
    const { slept, sleep } = sleepRecorder();
    /** @type {Array<{attempt: number, delayMs: number | null}>} */
    const retries = [];

    const result = await fetchDatasetWithRetry('/assets/dataset.json', {
      fetchImpl: impl,
      sleep,
      onRetry: (info) => retries.push({ attempt: info.attempt, delayMs: info.delayMs })
    });

    // One notification per scheduled retry, fired before the wait, so the UI
    // can say "retrying" while the failure is still the latest news.
    expect(retries).toEqual([
      { attempt: 1, delayMs: 400 },
      { attempt: 2, delayMs: 1200 },
      { attempt: 3, delayMs: 3000 }
    ]);
    expect(slept).toEqual([400, 1200, 3000]);
    expect(result.ok).toBe(false);
  });

  it('reports a null delay when the connection is already gone at failure time', async () => {
    /** @type {Array<number | null>} */
    const delays = [];
    let online = true;
    let call = 0;
    const impl = vi.fn(async () => {
      call += 1;
      if (call === 1) {
        // The network drops as the request fails: the next attempt will wait
        // for "online" rather than a timer, and the UI must say so.
        online = false;
        throw new TypeError('Failed to fetch');
      }
      return { ok: true, status: 200, json: async () => ({ v: 1, nodes: [], legs: [] }) };
    });

    const result = await fetchDatasetWithRetry('/assets/dataset.json', {
      fetchImpl: impl,
      sleep: async () => {},
      isOnline: () => online,
      waitForOnline: async () => {
        online = true;
      },
      onRetry: (info) => delays.push(info.delayMs)
    });

    // Every notification is the offline one: the failure happened with the
    // interface down, and the arrival correction repeats the same state (the
    // reducer collapses it). What matters is that no timer delay is claimed.
    expect(delays.length).toBeGreaterThanOrEqual(1);
    expect(delays.every((delay) => delay === null)).toBe(true);
    expect(result.ok).toBe(true);
    expect(call).toBe(2);
  });

  it('re-notifies as offline when the connection drops during the backoff', async () => {
    // The realistic shape: a failed attempt schedules a timer retry (so the
    // card says "retrying"), then the connection dies inside that wait. The
    // policy must correct the copy instead of leaving a timer claim on screen.
    const { impl } = scriptedFetch([
      { status: 503 },
      { error: new TypeError('Failed to fetch') },
      { status: 200, body: { v: 1, nodes: [], legs: [] } }
    ]);
    /** @type {Array<number | null>} */
    const delays = [];
    let online = true;
    let sleeps = 0;

    const result = await fetchDatasetWithRetry('/assets/dataset.json', {
      fetchImpl: impl,
      sleep: async () => {
        sleeps += 1;
        // After the first backoff, the network is gone.
        if (sleeps === 1) {
          online = false;
        }
      },
      isOnline: () => online,
      waitForOnline: async () => {
        online = true;
      },
      onRetry: (info) => delays.push(info.delayMs)
    });

    // The sequence is honest at every step: 400 (timer) from the first
    // failure; null when the connection was already gone at the second
    // failure (and again, once, when the attempt found itself offline); then
    // 1200 after reconnecting, where a timer retry is the truth again.
    expect(delays).toEqual([400, null, 1200]);
    expect(sleeps).toBe(2);
    expect(result.ok).toBe(true);
  });
});
