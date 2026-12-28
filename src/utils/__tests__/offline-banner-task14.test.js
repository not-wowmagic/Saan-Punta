import { describe, it, expect } from 'vitest';
import { offlineBannerMessage } from '../offline-banner.js';

// PR-14 slice 4: the strip's copy contract. In particular the search clause
// is only claimed once the dataset is in memory (App passes
// `dataset !== null`), so the strip can never promise search directly above
// the app's own "route data failed to load" alert.
describe('offlineBannerMessage', () => {
  it('names what still works and what needs a connection', () => {
    const message = offlineBannerMessage({ isOffline: true, restored: false, searchAvailable: true });
    expect(message).toBe(
      'Search, fares and saved trips still work. Road routing and map tiles need a connection.'
    );
  });

  it('drops the search clause when search is not available', () => {
    const message = offlineBannerMessage({ isOffline: true, restored: false, searchAvailable: false });
    expect(message).toBe('Road routing and map tiles need a connection.');
    expect(message).not.toContain('Search');
  });

  it('confirms the reconnect after the visible strip is gone', () => {
    expect(offlineBannerMessage({ isOffline: false, restored: true, searchAvailable: true })).toBe(
      'Back online. Road routing and map tiles are available again.'
    );
  });

  it('is empty while online and past the announcement window', () => {
    expect(offlineBannerMessage({ isOffline: false, restored: false, searchAvailable: true })).toBe('');
  });
});
