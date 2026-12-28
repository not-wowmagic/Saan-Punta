/**
 * Service-worker registration policy (PR-14 slice 6), split out of main.jsx
 * so both branches are unit-testable without a browser.
 *
 * Production registers the built worker once the page has loaded; dev never
 * registers and defensively unregisters anything already on the origin, so a
 * worker that was once served there (a preview started on the dev port) can
 * never mask an edit with a cached shell. Failures are swallowed with empty
 * catches: offline support is optional, the app is not, and neither path
 * should log.
 *
 * @param {Object} options
 * @param {boolean} options.isProd
 * @param {string} options.baseUrl Vite `BASE_URL`.
 * @param {ServiceWorkerContainer} options.container
 * @param {Window} options.windowImpl
 */
export function registerServiceWorker({ isProd, baseUrl, container, windowImpl }) {
  if (isProd) {
    windowImpl.addEventListener('load', () => {
      container.register(`${baseUrl}sw.js`, { scope: baseUrl }).catch(() => {});
    });
    return;
  }
  container
    .getRegistrations()
    .then((registrations) => Promise.all(registrations.map((registration) => registration.unregister())))
    .catch(() => {});
}
