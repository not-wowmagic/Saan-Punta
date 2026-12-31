import { describe, it, expect } from 'vitest';
import {
  DATASET_LOADING_COPY,
  DATASET_GAVE_UP_COPY,
  datasetRetryingCopy,
  datasetLoadAnnouncement
} from '../dataset-status';

// The honesty rule for the new load states: distinct copy for "still trying"
// and "gave up", no invented progress, and one live-region line per
// transition. These are strings, so they are pinned here rather than in e2e.

describe('datasetRetryingCopy', () => {
  it('says it is retrying without claiming a count', () => {
    const copy = datasetRetryingCopy({ offline: false });
    expect(copy.heading).toBe('Connection trouble - retrying...');
    expect(copy.heading).not.toMatch(/\d+\s*(of|\/)\s*\d+/);
    expect(copy.detail).toContain('Trying again automatically');
  });

  it('waits honestly when the browser reports offline instead of claiming a retry', () => {
    const copy = datasetRetryingCopy({ offline: true });
    expect(copy.heading).toBe('Offline - waiting to reconnect');
    expect(copy.detail).toContain('on its own');
    // A retrying claim would be a lie: no request is being made.
    expect(copy.heading.toLowerCase()).not.toContain('retrying');
  });

  it('is visibly different copy from the terminal state (no lying about progress)', () => {
    const retrying = datasetRetryingCopy({ offline: false });
    expect(retrying.heading).not.toBe(DATASET_GAVE_UP_COPY.heading);
    expect(retrying.detail).not.toBe(DATASET_GAVE_UP_COPY.detail);
  });
});

describe('gave-up copy', () => {
  it('keeps the existing alert wording and offers both recoveries', () => {
    expect(DATASET_GAVE_UP_COPY.heading).toBe("Couldn't load route data");
    expect(DATASET_GAVE_UP_COPY.detail).toContain('search is unavailable');
    expect(DATASET_GAVE_UP_COPY.retryLabel).toBe('Try again');
    // The reload the app already offered is not removed by adding retry.
    expect(DATASET_GAVE_UP_COPY.reloadLabel).toBe('Reload page');
  });

  it('still names the loading state the app has always shown', () => {
    expect(DATASET_LOADING_COPY.heading).toBe('Loading route data...');
  });
});

describe('datasetLoadAnnouncement', () => {
  it('announces nothing for loading or gave-up (the alert announces itself)', () => {
    expect(datasetLoadAnnouncement({ phase: 'loading' })).toBe('');
    expect(datasetLoadAnnouncement({ phase: 'gave-up' })).toBe('');
  });

  it('announces the retry as automatic, online and offline', () => {
    expect(datasetLoadAnnouncement({ phase: 'retrying' })).toContain('Retrying automatically');
    expect(datasetLoadAnnouncement({ phase: 'retrying', offline: true })).toContain(
      'when the connection returns'
    );
  });

  it('never claims a retry count in any state', () => {
    const phases = /** @type {const} */ (['loading', 'retrying', 'gave-up']);
    for (const phase of phases) {
      for (const offline of [false, true]) {
        expect(datasetLoadAnnouncement({ phase, offline })).not.toMatch(/\d+\s*(of|\/)\s*\d+/);
      }
    }
  });
});
