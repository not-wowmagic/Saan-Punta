/**
 * Service-worker registration policy (PR-14 slice 6), split out of main.jsx
 * so both branches are unit-testable without a browser.
 *
 * Production registers the built worker once the page has loaded; dev never
 * registers and defensively unregisters anything already on the origin, so a
 * worker that was once served there (a preview started on the dev port) can
 * never mask an edit with a cached shell. Every failure is swallowed: offline
 * support is optional, the app is not, and neither path should log.
 *
 * @param {Object} options
 * @param {boolean} options.isProd
 * @param {string} options.baseUrl Vite `BASE_URL`.
 * @param {ServiceWorkerContainer | undefined} options.container
 *   `navigator.serviceWorker`, which is absent on plain http and in some
 *   webviews. Callers may probe for it; this module does not assume it.
 * @param {Window} options.windowImpl
 */
export function registerServiceWorker({ isProd, baseUrl, container, windowImpl }) {
  // Absent on insecure origins: return rather than throw, so the caller's
  // "a worker that fails to register costs offline support, not the app"
  // contract holds even there.
  if (!container) {
    return;
  }
  if (isProd) {
    const register = () =>
      container.register(`${baseUrl}sw.js`, { scope: baseUrl }).catch(() => {});
    // A module evaluated after the document already finished has no load
    // event left to wait for; registering now keeps offline support alive
    // for late entry points instead of silently never registering.
    if (windowImpl.document?.readyState === 'complete') {
      register();
      return;
    }
    windowImpl.addEventListener('load', register);
    return;
  }
  container
    .getRegistrations()
    .then((registrations) => Promise.all(registrations.map((registration) => registration.unregister())))
    .catch(() => {});
}
