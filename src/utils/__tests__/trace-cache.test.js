import { describe, it, expect, vi, afterEach } from 'vitest';
import { createTraceCache, MAX_TRACE_ENTRIES } from '../trace-cache.js';

/** @returns {{storage: import('../trace-cache.js').TraceCacheStorage, data: Map<string,string>, writes: string[]}} */
function fakeStorage(initial = undefined) {
  const data = new Map(initial ? [['saan_punta_road_coords_cache', initial]] : []);
  /** @type {string[]} */
  const writes = [];
  const storage = {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      writes.push(value);
      data.set(key, value);
    },
    removeItem: (key) => {
      data.delete(key);
    }
  };
  return { storage, data, writes };
}

const COORDS = /** @type {[number, number][]} */ (
  [
    [14.6, 121.0],
    [14.7, 121.1]
  ]
);

afterEach(() => {
  vi.useRealTimers();
});

describe('createTraceCache persistence', () => {
  it('round-trips entries through flush and reload', () => {
    const { storage } = fakeStorage();
    const cache = createTraceCache(storage, 300);
    cache.set('leg-1', COORDS);
    cache.flush();
    const reloaded = createTraceCache(storage, 300);
    expect(reloaded.get('leg-1')).toEqual(COORDS);
    expect(reloaded.size()).toBe(1);
  });

  it('loads a legacy bare-array payload', () => {
    const legacy = JSON.stringify([['leg-old', COORDS]]);
    const { storage } = fakeStorage(legacy);
    const cache = createTraceCache(storage, 300);
    expect(cache.get('leg-old')).toEqual(COORDS);
  });

  it('drops malformed entries on load instead of crashing', () => {
    const bad = JSON.stringify([
      ['good', COORDS],
      ['bad-coords', [['x', 1]]],
      [42, COORDS],
      'junk'
    ]);
    const { storage } = fakeStorage(bad);
    const cache = createTraceCache(storage, 300);
    expect(cache.get('good')).toEqual(COORDS);
    expect(cache.size()).toBe(1);
  });

  it('starts empty on corrupt JSON', () => {
    const { storage } = fakeStorage('{not json');
    const cache = createTraceCache(storage, 300);
    expect(cache.size()).toBe(0);
  });
});

describe('createTraceCache writes', () => {
  it('debounces: many sets become one write after the delay', () => {
    vi.useFakeTimers();
    const { storage, writes } = fakeStorage();
    const cache = createTraceCache(storage, 300);
    cache.set('a', COORDS);
    cache.set('b', COORDS);
    cache.set('c', COORDS);
    expect(writes).toHaveLength(0);
    vi.advanceTimersByTime(300);
    expect(writes).toHaveLength(1);
    const payload = JSON.parse(writes[0]);
    expect(payload).toHaveLength(3);
  });

  it('flush writes immediately and cancels the pending debounce', () => {
    vi.useFakeTimers();
    const { storage, writes } = fakeStorage();
    const cache = createTraceCache(storage, 300);
    cache.set('a', COORDS);
    cache.flush();
    expect(writes).toHaveLength(1);
    vi.advanceTimersByTime(1000);
    expect(writes).toHaveLength(1);
  });
});

describe('createTraceCache caps', () => {
  it('evicts oldest entries beyond 200', () => {
    const { storage } = fakeStorage();
    const cache = createTraceCache(storage, 300);
    for (let i = 0; i < MAX_TRACE_ENTRIES + 5; i++) {
      cache.set(`leg-${i}`, COORDS);
    }
    expect(cache.size()).toBe(MAX_TRACE_ENTRIES);
    expect(cache.get('leg-0')).toBeUndefined();
    expect(cache.get(`leg-${MAX_TRACE_ENTRIES + 4}`)).toEqual(COORDS);
    cache.flush();
  });
});
