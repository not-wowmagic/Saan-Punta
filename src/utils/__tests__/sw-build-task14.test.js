import { afterEach, describe, it, expect } from 'vitest';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  buildServiceWorker,
  readServiceWorkerInputs
} from '../../../scripts/sw-build.mjs';

// PR-14 slices 2+5: what ships must be what gets cached, and the cache
// version must change whenever anything shipped changes (otherwise a deploy
// silently reuses the previous cache). Uses a real dist layout, and the real
// src/sw.js, so the token contract with the shipped worker is covered too.
const ROOT = process.cwd();
const WORKER_SOURCE = readFileSync(join(ROOT, 'src', 'sw.js'), 'utf8');
const DATASET_ASSET = 'assets/dataset.json';

/** @type {string[]} */
const tempDirs = [];

/**
 * @param {{indexHtml?: string, extraAsset?: string}} [options]
 * @returns {string} dist dir
 */
function makeDist(options = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'saan-punta-sw-'));
  tempDirs.push(dir);
  mkdirSync(join(dir, 'assets'));
  mkdirSync(join(dir, 'assets', 'icons'));
  // Vite copies a public/ subdirectory to the dist root, not under assets/.
  mkdirSync(join(dir, 'images'));
  writeFileSync(join(dir, 'index.html'), options.indexHtml ?? '<title>Saan Punta</title>');
  writeFileSync(join(dir, 'manifest.webmanifest'), '{"name":"Saan Punta"}');
  writeFileSync(join(dir, 'favicon.svg'), '<svg/>');
  writeFileSync(join(dir, 'robots.txt'), 'User-agent: *');
  writeFileSync(join(dir, 'sitemap.xml'), '<urlset/>');
  writeFileSync(join(dir, 'assets', 'dataset.json'), '{"v":1,"nodes":[],"legs":[]}');
  writeFileSync(join(dir, 'assets', 'index-abc.js'), 'console.log(1)');
  writeFileSync(join(dir, 'assets', 'index-abc.css'), 'body{}');
  writeFileSync(join(dir, 'assets', 'icons', 'pin.svg'), '<svg id="pin"/>');
  writeFileSync(join(dir, 'images', 'hero.png'), 'png-ish');
  if (options.extraAsset) {
    writeFileSync(join(dir, 'assets', options.extraAsset), 'binary-ish');
  }
  return dir;
}

/**
 * Builds the worker from a dist dir with the real source, the way the Vite
 * plugin does, so version assertions exercise the shipped contract.
 *
 * @param {string} dir @param {string} [base]
 * @returns {{version: string, source: string, precache: string[], datasetUrl: string}}
 */
function buildFor(dir, base = '/') {
  const { precache, versionSeed, datasetUrl } = readServiceWorkerInputs(dir, base, DATASET_ASSET);
  return {
    ...buildServiceWorker({ source: WORKER_SOURCE, base, precache, versionSeed, datasetUrl }),
    precache,
    datasetUrl
  };
}

/** @param {string} dir @param {string} [base] @returns {string} */
function versionFor(dir, base = '/') {
  return buildFor(dir, base).version;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe('service worker build inputs', () => {
  it('precaches every emitted file at any depth', () => {
    const dir = makeDist();
    expect(readServiceWorkerInputs(dir, '/', DATASET_ASSET).precache).toEqual([
      '/assets/dataset.json',
      '/assets/icons/pin.svg',
      '/assets/index-abc.css',
      '/assets/index-abc.js',
      '/favicon.svg',
      '/images/hero.png',
      '/index.html',
      '/manifest.webmanifest',
      '/robots.txt',
      '/sitemap.xml'
    ]);
  });

  it('leaves the worker itself out of its own precache', () => {
    const dir = makeDist();
    writeFileSync(join(dir, 'sw.js'), '// emitted worker');
    expect(readServiceWorkerInputs(dir, '/', DATASET_ASSET).precache).not.toContain('/sw.js');
  });

  it('precaches a public/ subdirectory copied to the dist root', () => {
    const dir = makeDist();
    expect(readServiceWorkerInputs(dir, '/', DATASET_ASSET).precache).toContain('/images/hero.png');
  });

  it('prefixes every path with a non-root base', () => {
    const dir = makeDist();
    const { precache, datasetUrl } = readServiceWorkerInputs(dir, '/app/', DATASET_ASSET);
    expect(precache[0]).toBe('/app/assets/dataset.json');
    expect(precache).toContain('/app/index.html');
    expect(datasetUrl).toBe('/app/assets/dataset.json');
  });

  it('fills every token in the shipped worker source', () => {
    const { version, source, precache, datasetUrl } = buildFor(makeDist(), '/app/');

    expect(version).toMatch(/^[0-9a-f]{12}$/);
    expect(source).toContain(`const VERSION = ${JSON.stringify(version)};`);
    expect(source).toContain('const BASE = "/app/";');
    expect(source).toContain(`const DATASET_URL = ${JSON.stringify(datasetUrl)};`);
    expect(source).toContain(`const PRECACHE = ${JSON.stringify(precache)};`);
    expect(source).not.toContain('__SW_');
  });

  it('keeps the version stable for identical build output', () => {
    const dir = makeDist();
    expect(versionFor(dir)).toBe(versionFor(dir));
  });

  it('changes the version when any shipped file changes bytes or a new asset appears', () => {
    const dir = makeDist();
    const before = versionFor(dir);

    // Unhashed files keep their names when their content changes.
    writeFileSync(join(dir, DATASET_ASSET), '{"v":1,"nodes":[],"legs":[]} ');
    const datasetChanged = versionFor(dir);
    expect(datasetChanged).not.toBe(before);

    writeFileSync(join(dir, 'assets', 'icons', 'pin.svg'), '<svg id="pin" />');
    const nestedChanged = versionFor(dir);
    expect(nestedChanged).not.toBe(datasetChanged);

    writeFileSync(join(dir, 'images', 'hero.png'), 'different png-ish');
    expect(versionFor(dir)).not.toBe(nestedChanged);

    writeFileSync(join(dir, 'assets', 'pin-abc.png'), 'new asset');
    expect(versionFor(dir)).not.toBe(nestedChanged);
  });

  it('changes the version when bytes move across a file boundary', () => {
    const dir = makeDist();
    const before = versionFor(dir);

    // Same total bytes, different split: without per-file framing these hash
    // identically and a real content change would keep the previous cache.
    writeFileSync(join(dir, 'robots.txt'), 'abc');
    writeFileSync(join(dir, 'sitemap.xml'), 'def');
    const split = versionFor(dir);
    expect(split).not.toBe(before);
    writeFileSync(join(dir, 'robots.txt'), 'abcdef');
    writeFileSync(join(dir, 'sitemap.xml'), '');
    expect(versionFor(dir)).not.toBe(split);
  });

  it('changes the version when a file is renamed with identical bytes', () => {
    const dir = makeDist();
    const before = versionFor(dir);
    writeFileSync(join(dir, 'assets', 'renamed-abc.js'), 'console.log(1)');
    rmSync(join(dir, 'assets', 'index-abc.js'));
    expect(versionFor(dir)).not.toBe(before);
  });

  it('changes the version when the worker source changes with identical output', () => {
    const dir = makeDist();
    const { precache, versionSeed, datasetUrl } = readServiceWorkerInputs(dir, '/', DATASET_ASSET);
    const once = buildServiceWorker({
      source: WORKER_SOURCE,
      base: '/',
      precache,
      versionSeed,
      datasetUrl
    });
    const twice = buildServiceWorker({
      source: `${WORKER_SOURCE}\n// tweak`,
      base: '/',
      precache,
      versionSeed,
      datasetUrl
    });
    expect(twice.version).not.toBe(once.version);
  });

  it('sorts paths by codepoint, not by host locale', () => {
    const dir = makeDist();
    const { precache } = readServiceWorkerInputs(dir, '/', DATASET_ASSET);
    expect(precache).toEqual([...precache].sort());
  });

  it('changes the version when only the base or dataset URL changes', () => {
    const dir = makeDist();
    const { precache, versionSeed, datasetUrl } = readServiceWorkerInputs(dir, '/', DATASET_ASSET);
    const build = (base, url) =>
      buildServiceWorker({ source: WORKER_SOURCE, base, precache, versionSeed, datasetUrl: url })
        .version;

    expect(build('/app/', datasetUrl)).not.toBe(build('/', datasetUrl));
    expect(build('/', '/other/dataset.json')).not.toBe(build('/', datasetUrl));
  });

  it('emits a precache containing a dollar sign verbatim', () => {
    // String.replace interprets $& and friends in a replacement string; a
    // path containing $ must survive into the emitted worker unchanged.
    const dir = makeDist();
    writeFileSync(join(dir, 'assets', 'price$&deals.js'), 'console.log(1)');
    const { source, precache } = buildFor(dir);
    expect(precache).toContain('/assets/price$&deals.js');
    expect(source).toContain(JSON.stringify(precache));
    expect(source).not.toContain('__SW_PRECACHE__');
  });
});
