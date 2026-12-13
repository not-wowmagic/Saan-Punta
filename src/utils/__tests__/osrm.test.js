import { describe, it, expect, vi } from 'vitest';
import { buildOsrmUrl, fetchOsrmCoords, OSRM_TIMEOUT_MS } from '../osrm.js';

const FROM = { lat: 14.6993, lng: 120.9754 };
const TO = { lat: 14.6567, lng: 121.0315 };
const OK_PAYLOAD = {
  code: 'Ok',
  routes: [
    {
      geometry: {
        type: 'LineString',
        coordinates: [
          [120.9754, 14.6993],
          [121.0, 14.68],
          [121.0315, 14.6567]
        ]
      }
    }
  ]
};

/**
 * @param {unknown} body
 * @param {boolean} [ok]
 */
function stubFetch(body, ok = true) {
  return vi.fn(async () => ({ ok, json: async () => body }));
}

/** Fetch stub that never settles until its signal aborts (timeout/abort tests). */
function pendingUntilAbort() {
  return vi.fn(
    (_url, init) =>
      new Promise((_resolve, reject) => {
        init.signal.addEventListener('abort', () => {
          const error = new Error('aborted');
          error.name = 'AbortError';
          reject(error);
        }, { once: true });
      })
  );
}

describe('constants', () => {
  it('pins the default OSRM timeout at 5000ms', () => {
    expect(OSRM_TIMEOUT_MS).toBe(5000);
  });
});

describe('buildOsrmUrl', () => {
  it('builds the driving route URL in lng,lat order', () => {
    expect(buildOsrmUrl(FROM, TO)).toBe(
      'https://router.project-osrm.org/route/v1/driving/120.9754,14.6993;121.0315,14.6567?overview=full&geometries=geojson'
    );
  });
});

describe('fetchOsrmCoords', () => {
  it('maps a valid Ok geometry from [lng,lat] to [lat,lng]', async () => {
    const result = await fetchOsrmCoords(FROM, TO, { fetchImpl: stubFetch(OK_PAYLOAD) });
    expect(result).toEqual({
      status: 'ok',
      coords: [
        [14.6993, 120.9754],
        [14.68, 121.0],
        [14.6567, 121.0315]
      ]
    });
  });

  it('fails invalid when code is not Ok', async () => {
    const result = await fetchOsrmCoords(FROM, TO, {
      fetchImpl: stubFetch({ code: 'NoRoute', routes: [] })
    });
    expect(result).toEqual({ status: 'failed', reason: 'invalid' });
  });

  it('fails invalid when geometry is missing', async () => {
    const result = await fetchOsrmCoords(FROM, TO, {
      fetchImpl: stubFetch({ code: 'Ok', routes: [{ geometry: {} }] })
    });
    expect(result).toEqual({ status: 'failed', reason: 'invalid' });
  });

  it('fails invalid for a single-point geometry', async () => {
    const payload = { code: 'Ok', routes: [{ geometry: { coordinates: [[121, 14.6]] } }] };
    const result = await fetchOsrmCoords(FROM, TO, { fetchImpl: stubFetch(payload) });
    expect(result).toEqual({ status: 'failed', reason: 'invalid' });
  });

  it('fails invalid for non-finite or out-of-range coordinates', async () => {
    for (const coordinates of [
      [[121, Number.NaN], [121.1, 14.6]],
      [[181, 14.6], [121.1, 14.6]],
      [[121, 91], [121.1, 14.6]],
      [['121', 14.6], [121.1, 14.6]]
    ]) {
      const payload = { code: 'Ok', routes: [{ geometry: { coordinates } }] };
      const result = await fetchOsrmCoords(FROM, TO, { fetchImpl: stubFetch(payload) });
      expect(result).toEqual({ status: 'failed', reason: 'invalid' });
    }
  });

  it('fails http when the response is not ok', async () => {
    const result = await fetchOsrmCoords(FROM, TO, { fetchImpl: stubFetch(OK_PAYLOAD, false) });
    expect(result).toEqual({ status: 'failed', reason: 'http' });
  });

  it('fails network when fetch rejects', async () => {
    const fetchImpl = vi.fn(async () => {
      throw new TypeError('Failed to fetch');
    });
    const result = await fetchOsrmCoords(FROM, TO, { fetchImpl });
    expect(result).toEqual({ status: 'failed', reason: 'network' });
  });

  it('returns aborted without fetching when the caller signal is already aborted', async () => {
    const controller = new AbortController();
    controller.abort();
    const fetchImpl = stubFetch(OK_PAYLOAD);
    const result = await fetchOsrmCoords(FROM, TO, { signal: controller.signal, fetchImpl });
    expect(result).toEqual({ status: 'aborted' });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('returns aborted when the caller aborts mid-flight', async () => {
    const controller = new AbortController();
    const pending = fetchOsrmCoords(FROM, TO, {
      signal: controller.signal,
      timeoutMs: 10000,
      fetchImpl: pendingUntilAbort()
    });
    controller.abort();
    await expect(pending).resolves.toEqual({ status: 'aborted' });
  });

  it('fails invalid when the body is not JSON', async () => {
    const fetchImpl = vi.fn(async () => ({
      ok: true,
      json: async () => {
        throw new SyntaxError('Unexpected token');
      }
    }));
    const result = await fetchOsrmCoords(FROM, TO, { fetchImpl });
    expect(result).toEqual({ status: 'failed', reason: 'invalid' });
  });

  it('returns aborted when the caller aborts while the body streams', async () => {
    const controller = new AbortController();
    const fetchImpl = vi.fn(async (_url, init) => ({
      ok: true,
      json: () =>
        new Promise((_resolve, reject) => {
          if (init.signal.aborted) {
            reject(new Error('aborted'));
            return;
          }
          init.signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
        })
    }));
    const pending = fetchOsrmCoords(FROM, TO, {
      signal: controller.signal,
      timeoutMs: 10000,
      fetchImpl
    });
    controller.abort();
    await expect(pending).resolves.toEqual({ status: 'aborted' });
  });

  it('fails timeout when the cap fires while the body streams', async () => {
    const fetchImpl = vi.fn(async (_url, init) => ({
      ok: true,
      json: () =>
        new Promise((_resolve, reject) => {
          if (init.signal.aborted) {
            reject(new Error('aborted'));
            return;
          }
          init.signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
        })
    }));
    const result = await fetchOsrmCoords(FROM, TO, { timeoutMs: 20, fetchImpl });
    expect(result).toEqual({ status: 'failed', reason: 'timeout' });
  });

  it('fails timeout when the injected cap fires', async () => {
    const result = await fetchOsrmCoords(FROM, TO, {
      timeoutMs: 20,
      fetchImpl: pendingUntilAbort()
    });
    expect(result).toEqual({ status: 'failed', reason: 'timeout' });
  });
});
