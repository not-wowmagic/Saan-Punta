import { describe, it, expect } from 'vitest';
import { buildServiceWorker } from '../../../scripts/sw-build.mjs';

// PR-14 slice 2/5: the emitted worker must precache the real build list and
// carry a version that changes whenever what ships changes (otherwise a
// deploy would silently reuse the previous cache).
const SOURCE = [
  "const VERSION = '__SW_VERSION__';",
  "const BASE = '__SW_BASE__';",
  'const PRECACHE = __SW_PRECACHE__;'
].join('\n');

const PRECACHE = ['/index.html', '/assets/index-abc.js'];

describe('buildServiceWorker', () => {
  it('fills every token from the build inputs', () => {
    const { version, source } = buildServiceWorker({
      source: SOURCE,
      base: '/',
      precache: PRECACHE,
      versionSeed: 'bundle-1'
    });

    expect(version).toMatch(/^[0-9a-f]{12}$/);
    expect(source).toContain(`const VERSION = ${JSON.stringify(version)};`);
    expect(source).toContain('const BASE = "/";');
    expect(source).toContain(`const PRECACHE = ${JSON.stringify(PRECACHE)};`);
    expect(source).not.toContain('__SW_');
  });

  it('is deterministic for the same build', () => {
    const once = buildServiceWorker({ source: SOURCE, base: '/', precache: PRECACHE, versionSeed: 'bundle-1' });
    const twice = buildServiceWorker({ source: SOURCE, base: '/', precache: PRECACHE, versionSeed: 'bundle-1' });
    expect(once.version).toBe(twice.version);
    expect(once.source).toBe(twice.source);
  });

  it('changes the version when shipped bytes change', () => {
    const before = buildServiceWorker({ source: SOURCE, base: '/', precache: PRECACHE, versionSeed: 'bundle-1' });
    const datasetChanged = buildServiceWorker({ source: SOURCE, base: '/', precache: PRECACHE, versionSeed: 'bundle-1-dataset' });
    const assetsChanged = buildServiceWorker({
      source: SOURCE,
      base: '/',
      precache: ['/index.html', '/assets/index-def.js'],
      versionSeed: 'bundle-1'
    });

    expect(datasetChanged.version).not.toBe(before.version);
    expect(assetsChanged.version).not.toBe(before.version);
  });
});
