import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  GEO_TIMEOUT_MS,
  GeolocationError,
  geolocationErrorMessage,
  getCurrentPosition
} from '../geolocation';

/** Minimal browser-geolocation mock: records the call, then answers. */
function fakeGeolocation(answer) {
  const calls = [];
  return {
    calls,
    getCurrentPosition(success, error, options) {
      calls.push(options);
      answer(success, error);
    }
  };
}

const POSITION = {
  coords: { latitude: 14.6993, longitude: 120.9754, accuracy: 18 },
  timestamp: 1
};

afterEach(() => {
  vi.useRealTimers();
});

describe('getCurrentPosition (injectable geolocation wrapper)', () => {
  it('resolves the provider fix unchanged (lat/lng/accuracy)', async () => {
    const geo = fakeGeolocation((success) => success(POSITION));
    await expect(getCurrentPosition({ geolocation: geo })).resolves.toEqual({
      lat: 14.6993,
      lng: 120.9754,
      accuracy: 18
    });
  });

  it('forwards a bounded timeout and asks for a fresh, low-power fix', async () => {
    const geo = fakeGeolocation((success) => success(POSITION));
    await getCurrentPosition({ geolocation: geo, timeoutMs: 4000 });
    expect(geo.calls[0]).toMatchObject({
      timeout: 4000,
      maximumAge: 30000,
      enableHighAccuracy: false
    });
  });

  it('maps permission denial (code 1) to denied', async () => {
    const geo = fakeGeolocation((_success, error) => error({ code: 1, message: 'User denied' }));
    const failure = await getCurrentPosition({ geolocation: geo }).catch((error) => error);
    expect(failure).toBeInstanceOf(GeolocationError);
    expect(failure.code).toBe('denied');
    expect(failure.message).toBe(geolocationErrorMessage('denied'));
  });

  it('maps position unavailable (code 2) and timeout (code 3) distinctly', async () => {
    const unavailable = fakeGeolocation((_success, error) => error({ code: 2 }));
    const timeout = fakeGeolocation((_success, error) => error({ code: 3 }));
    await expect(getCurrentPosition({ geolocation: unavailable })).rejects.toMatchObject({
      code: 'unavailable'
    });
    await expect(getCurrentPosition({ geolocation: timeout })).rejects.toMatchObject({
      code: 'timeout'
    });
  });

  it('rejects with unsupported when the platform has no geolocation', async () => {
    await expect(getCurrentPosition({ geolocation: null })).rejects.toMatchObject({
      code: 'unsupported'
    });
    await expect(getCurrentPosition({ geolocation: {} })).rejects.toMatchObject({
      code: 'unsupported'
    });
  });

  it('never invents a fix: non-numeric or out-of-range coordinates are unavailable', async () => {
    const nan = fakeGeolocation((success) =>
      success({ coords: { latitude: Number.NaN, longitude: 120.9, accuracy: 5 } })
    );
    await expect(getCurrentPosition({ geolocation: nan })).rejects.toMatchObject({
      code: 'unavailable'
    });
    const outOfRange = fakeGeolocation((success) =>
      success({ coords: { latitude: 91, longitude: 120.9, accuracy: 5 } })
    );
    await expect(getCurrentPosition({ geolocation: outOfRange })).rejects.toMatchObject({
      code: 'unavailable'
    });
  });

  it('survives a provider that throws synchronously', async () => {
    const throwing = {
      getCurrentPosition() {
        throw new Error('boom');
      }
    };
    await expect(getCurrentPosition({ geolocation: throwing })).rejects.toMatchObject({
      code: 'unavailable'
    });
  });

  it('times out on its own when the provider never answers', async () => {
    vi.useFakeTimers();
    const hanging = fakeGeolocation(() => {});
    const pending = getCurrentPosition({ geolocation: hanging, timeoutMs: 2000 }).catch((error) => error);
    await vi.advanceTimersByTimeAsync(2000 + 500);
    const failure = await pending;
    expect(failure.code).toBe('timeout');
  });

  it('uses the platform timeout as the default', () => {
    expect(GEO_TIMEOUT_MS).toBe(10000);
  });

  it('keeps distinct honest copy per failure code', () => {
    expect(geolocationErrorMessage('denied')).toBe(
      'Location permission denied. Choose a stop manually.'
    );
    expect(geolocationErrorMessage('unavailable')).toBe(
      'Location is unavailable right now. Choose a stop manually.'
    );
    expect(geolocationErrorMessage('timeout')).toBe(
      'Location request timed out. Choose a stop manually.'
    );
    expect(geolocationErrorMessage('unsupported')).toBe(
      "This browser can't share your location. Choose a stop manually."
    );
    expect(geolocationErrorMessage('unknown')).toBe(
      "We couldn't get your location. Choose a stop manually."
    );
  });
});
