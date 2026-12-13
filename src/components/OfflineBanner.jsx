import React, { useEffect, useState } from 'react';

/**
 * Offline status strip (PR-14 slice 4).
 *
 * `navigator.onLine` (plus the online/offline events) is what the browser
 * actually reports: no network interface, not "the server answered slow".
 * The copy stays inside that limit and names what still works instead of
 * asking the reader to guess; the map's own failure notice covers the
 * degraded geometry once it happens.
 *
 * @returns {import('react').JSX.Element}
 */
export default function OfflineBanner() {
  const [isOffline, setIsOffline] = useState(() => !navigator.onLine);

  useEffect(() => {
    const goOnline = () => setIsOffline(false);
    const goOffline = () => setIsOffline(true);
    window.addEventListener('online', goOnline);
    window.addEventListener('offline', goOffline);
    return () => {
      window.removeEventListener('online', goOnline);
      window.removeEventListener('offline', goOffline);
    };
  }, []);

  // The live region stays mounted so a change of its text is announced;
  // the visible strip and its content exist only while offline.
  return (
    <div className={isOffline ? 'offline-banner' : 'sr-only'} role="status" aria-live="polite">
      {isOffline && (
        <>
          <span className="offline-banner-chip">Offline</span>
          <span>
            Search, fares and saved trips still work. Map tiles and road-following route lines need a
            connection.
          </span>
        </>
      )}
    </div>
  );
}
