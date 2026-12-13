import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  createTraceCache,
  legCacheKey,
  MAX_TRACE_ENTRIES,
  MAX_TRACE_BYTES
} from '../trace-cache.js';

/** @returns {{storage: import('../persistence.js').StorageLike, data: Map<string,string>, writes: string[]}} */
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

describe('cache constants', () => {
  it('pins the shipped caps (200 entries, 256 KiB)', () => {
    expect(MAX_TRACE_ENTRIES).toBe(200);
    expect(MAX_TRACE_BYTES).toBe(262144);
  });
});

describe('legCacheKey', () => {
  const leg = { id: 'leg-9', from: 'node-a', to: 'node-b' };

  it('is stable for the same step and marks forward traversal', () => {
    const step = { leg, fromNode: 'node-a', toNode: 'node-b' };
    expect(legCacheKey(step)).toBe('leg-9|fwd|node-a|node-b');
    expect(legCacheKey(step)).toBe(legCacheKey({ ...step }));
  });

  it('keys reverse traversal distinctly from forward', () => {
    const fwd = legCacheKey({ leg, fromNode: 'node-a', toNode: 'node-b' });
    const rev = legCacheKey({ leg, fromNode: 'node-b', toNode: 'node-a' });
    expect(rev).toBe('leg-9|rev|node-b|node-a');
    expect(rev).not.toBe(fwd);
  });
});

describe('createTraceCache persistence', () => {
  it('round-trips entries through flush and reload', () => {
    const { storage } = fakeStorage();
    const cache = createTraceCache({ storage });
    cache.set('leg-1', COORDS);
    cache.flush();
    const reloaded = createTraceCache({ storage });
    expect(reloaded.get('leg-1')).toEqual(COORDS);
    expect(reloaded.size()).toBe(1);
  });

  it('invalidates a legacy bare-array payload cleanly (schema bump)', () => {
    const legacy = JSON.stringify([['leg-old', COORDS]]);
    const { storage } = fakeStorage(legacy);
    const cache = createTraceCache({ storage });
    expect(cache.size()).toBe(0);
  });

  it('writes the versioned v2 envelope', () => {
    const { storage, writes } = fakeStorage();
    const cache = createTraceCache({ storage });
    cache.set('leg-1', COORDS);
    cache.flush();
    const payload = JSON.parse(writes[0]);
    expect(payload.version).toBe(2);
    expect(payload.entries).toEqual([['leg-1', COORDS]]);
  });

  it('drops malformed entries on load instead of crashing', () => {
    const bad = JSON.stringify({
      version: 2,
      entries: [
        ['good', COORDS],
        ['bad-coords', [['x', 1]]],
        [42, COORDS],
        'junk'
      ]
    });
    const { storage } = fakeStorage(bad);
    const cache = createTraceCache({ storage });
    expect(cache.get('good')).toEqual(COORDS);
    expect(cache.size()).toBe(1);
  });

  it('starts empty on corrupt JSON', () => {
    const { storage } = fakeStorage('{not json');
    const cache = createTraceCache({ storage });
    expect(cache.size()).toBe(0);
  });
});

describe('createTraceCache writes', () => {
  it('debounces: many sets become one write after the delay', () => {
    vi.useFakeTimers();
    const { storage, writes } = fakeStorage();
    const cache = createTraceCache({ storage });
    cache.set('a', COORDS);
    cache.set('b', COORDS);
    cache.set('c', COORDS);
    expect(writes).toHaveLength(0);
    vi.advanceTimersByTime(300);
    expect(writes).toHaveLength(1);
    const payload = JSON.parse(writes[0]);
    expect(payload.entries).toHaveLength(3);
  });

  it('debounce is trailing-edge: a later set pushes the write out', () => {
    vi.useFakeTimers();
    const { storage, writes } = fakeStorage();
    const cache = createTraceCache({ storage });
    cache.set('a', COORDS);
    vi.advanceTimersByTime(200);
    cache.set('b', COORDS);
    vi.advanceTimersByTime(200);
    expect(writes).toHaveLength(0);
    vi.advanceTimersByTime(100);
    expect(writes).toHaveLength(1);
  });

  it('flush with nothing pending writes nothing (teardown-safe)', () => {
    vi.useFakeTimers();
    const { storage, writes } = fakeStorage();
    const cache = createTraceCache({ storage });
    cache.flush();
    expect(writes).toHaveLength(0);
    cache.set('a', COORDS);
    cache.flush();
    cache.flush();
    expect(writes).toHaveLength(1);
  });

  it('flush writes immediately and cancels the pending debounce', () => {
    vi.useFakeTimers();
    const { storage, writes } = fakeStorage();
    const cache = createTraceCache({ storage });
    cache.set('a', COORDS);
    cache.flush();
    expect(writes).toHaveLength(1);
    vi.advanceTimersByTime(1000);
    expect(writes).toHaveLength(1);
  });
});

describe('createTraceCache LRU + byte cap', () => {
  it('get touches: a read entry survives eviction over an unread older one', () => {
    const { storage } = fakeStorage();
    const cache = createTraceCache({ storage, maxEntries: 3, maxBytes: 1_000_000 });
    cache.set('a', COORDS);
    cache.set('b', COORDS);
    cache.set('c', COORDS);
    expect(cache.get('a')).toEqual(COORDS); // touch a -> MRU order b, c, a
    cache.set('d', COORDS); // evicts b (LRU), not a
    expect(cache.get('b')).toBeUndefined();
    expect(cache.get('a')).toEqual(COORDS);
    expect(cache.get('c')).toEqual(COORDS);
    cache.flush();
  });

  it('set on an existing key refreshes its recency', () => {
    const { storage } = fakeStorage();
    const cache = createTraceCache({ storage, maxEntries: 3, maxBytes: 1_000_000 });
    cache.set('a', COORDS);
    cache.set('b', COORDS);
    cache.set('c', COORDS);
    cache.set('a', COORDS); // refresh a
    cache.set('d', COORDS);
    expect(cache.get('b')).toBeUndefined();
    expect(cache.get('a')).toEqual(COORDS);
    cache.flush();
  });

  it('evicts oldest entries when the serialized byte cap is exceeded', () => {
    const { storage } = fakeStorage();
    // Each COORDS entry serializes to ~40 bytes; cap fits roughly two.
    const entryBytes = JSON.stringify(['k1', COORDS]).length;
    const cache = createTraceCache({ storage, maxEntries: 200, maxBytes: entryBytes * 2 + 4 });
    cache.set('k1', COORDS);
    cache.set('k2', COORDS);
    cache.set('k3', COORDS);
    expect(cache.size()).toBe(2);
    expect(cache.get('k1')).toBeUndefined();
    cache.flush();
  });

  it('never retains a single entry larger than the byte cap, without evicting others', () => {
    const { storage } = fakeStorage();
    const cache = createTraceCache({ storage, maxEntries: 200, maxBytes: 64 });
    cache.set('small', COORDS);
    const huge = Array.from({ length: 50 }, (_, i) => /** @type {[number, number]} */ ([14 + i * 0.001, 121]));
    cache.set('huge', huge);
    expect(cache.get('huge')).toBeUndefined();
    expect(cache.get('small')).toEqual(COORDS);
    cache.flush();
  });
});

describe('createTraceCache load sanitization', () => {
  it('drops out-of-range and single-point geometry on load', () => {
    const payload = JSON.stringify({
      version: 2,
      entries: [
        ['good', COORDS],
        ['bad-lat', [[91, 121], [14.7, 121.1]]],
        ['single', [[14.6, 121]]]
      ]
    });
    const { storage } = fakeStorage(payload);
    const cache = createTraceCache({ storage });
    expect(cache.size()).toBe(1);
    expect(cache.get('good')).toEqual(COORDS);
  });

  it('enforces caps on load, keeping the newest entries', () => {
    const entries = Array.from({ length: 5 }, (_, i) => [`leg-${i}`, COORDS]);
    const payload = JSON.stringify({ version: 2, entries });
    const { storage } = fakeStorage(payload);
    const cache = createTraceCache({ storage, maxEntries: 3, maxBytes: 1_000_000 });
    expect(cache.size()).toBe(3);
    expect(cache.get('leg-0')).toBeUndefined();
    expect(cache.get('leg-4')).toEqual(COORDS);
    cache.flush();
  });
});

describe('createTraceCache caps', () => {
  it('evicts oldest entries beyond 200', () => {
    const { storage } = fakeStorage();
    const cache = createTraceCache({ storage });
    for (let i = 0; i < MAX_TRACE_ENTRIES + 5; i++) {
      cache.set(`leg-${i}`, COORDS);
    }
    expect(cache.size()).toBe(MAX_TRACE_ENTRIES);
    expect(cache.get('leg-0')).toBeUndefined();
    expect(cache.get(`leg-${MAX_TRACE_ENTRIES + 4}`)).toEqual(COORDS);
    cache.flush();
  });
});
