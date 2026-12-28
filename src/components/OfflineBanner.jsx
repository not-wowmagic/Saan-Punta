import React, { useEffect, useRef, useState } from 'react';
import { offlineBannerMessage } from '../utils/offline-banner';

// How long the reconnect announcement stays in the (visually hidden) live
// region. The visible strip is gone by then; this only gives assistive tech
// the "back online" confirmation the disappearing strip cannot.
const RESTORED_NOTICE_MS = 6000;

/**
 * Offline status strip (PR-14 slice 4).
 *
 * `navigator.onLine` (plus the online/offline events) is what the browser
 * actually reports: no network interface, not "the server answered slow".
 * The copy stays inside that limit and names what still works instead of
 * asking the reader to guess.
 *
 * The search capability clause is only rendered once the dataset is in
 * memory (App passes `searchAvailable`), so the strip never promises search
 * directly above the app's own "route data failed to load" alert. That also
 * turns the offline reload into a genuine region update: the strip mounts
 * while the cached dataset is still loading and completes when it arrives.
 *
 * @param {{searchAvailable?: boolean}} [props]
 * @returns {import('react').JSX.Element}
 */
export default function OfflineBanner(props = {}) {
  const { searchAvailable = true } = props;
  const [isOffline, setIsOffline] = useState(() => !navigator.onLine);
  const [restored, setRestored] = useState(false);
  // Content inserted together with a live region is not reliably announced.
  // A cold offline load mounts the region with the message already known, so
  // the first commit renders it empty and this latch fills it one commit
  // later - an insertion followed by a mutation, which is announced.
  const [announce, setAnnounce] = useState(false);
  const restoreTimer = useRef(0);

  useEffect(() => {
    // A timer, not requestAnimationFrame: rAF does not run in a hidden tab,
    // so an offline load in a background tab would show a visible strip with
    // no text and announce nothing until the tab was focused. A timeout
    // fires either way and still lands after the region is in the document.
    const latch = window.setTimeout(() => setAnnounce(true), 0);
    const goOnline = () => {
      setIsOffline(false);
      setRestored(true);
      // Restart the window on every reconnect: a flapping connection must
      // not have the first timer cut the latest announcement short.
      window.clearTimeout(restoreTimer.current);
      restoreTimer.current = window.setTimeout(() => setRestored(false), RESTORED_NOTICE_MS);
    };
    const goOffline = () => {
      setIsOffline(true);
      setRestored(false);
      window.clearTimeout(restoreTimer.current);
    };
    window.addEventListener('online', goOnline);
    window.addEventListener('offline', goOffline);
    return () => {
      window.clearTimeout(latch);
      window.removeEventListener('online', goOnline);
      window.removeEventListener('offline', goOffline);
      window.clearTimeout(restoreTimer.current);
    };
  }, []);

  const message = announce ? offlineBannerMessage({ isOffline, restored, searchAvailable }) : '';

  // The live region stays mounted (empty online) so text changes are
  // announced; the visible strip only exists while offline.
  return (
    <div
      id="offline-status"
      className={isOffline ? 'offline-banner' : 'sr-only'}
      role="status"
      aria-live="polite"
    >
      {message === '' ? null : (
        <p className="offline-banner-text">
          {isOffline && (
            <>
              <span className="offline-banner-chip">Offline</span>{' '}
            </>
          )}
          {message}
        </p>
      )}
    </div>
  );
}
