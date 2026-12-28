import { describe, it, expect } from 'vitest';
import { registerServiceWorker } from '../service-worker.js';

// PR-14 slice 6: prod registers after load, dev never registers and removes
// whatever is on the origin. Both branches are pure policy here, so the
// wiring in main.jsx (which supplies the real isProd flag) is a one-line
// call, and a rejected register/unregister never escapes.
function fakeContainer(registrationCount = 0) {
  /** @type {{register: Array<{url: string, options: unknown}>, unregistered: number}} */
  const calls = { register: [], unregistered: 0 };
  return {
    calls,
    register: (url, options) => {
      calls.register.push({ url, options });
      return Promise.resolve({});
    },
    getRegistrations: () =>
      Promise.resolve(
        Array.from({ length: registrationCount }, () => ({
          unregister: () => {
            calls.unregistered += 1;
            return Promise.resolve(true);
          }
        }))
      )
  };
}

function fakeWindow(readyState = 'loading') {
  /** @type {Map<string, () => void>} */
  const listeners = new Map();
  return {
    listeners,
    document: { readyState },
    addEventListener: (type, handler) => listeners.set(type, handler),
    fire: (type) => listeners.get(type)?.()
  };
}

describe('registerServiceWorker', () => {
  it('returns without throwing when the origin has no service worker API', () => {
    // Plain http and some webviews: absent container, not a rejected promise.
    expect(() =>
      registerServiceWorker({ isProd: true, baseUrl: '/', container: undefined, windowImpl: fakeWindow() })
    ).not.toThrow();
    expect(() =>
      registerServiceWorker({ isProd: false, baseUrl: '/', container: undefined, windowImpl: fakeWindow() })
    ).not.toThrow();
  });

  it('registers immediately when the document already finished loading', () => {
    // A late entry point has no load event left to wait for; waiting for one
    // would mean offline support silently never existed.
    const container = fakeContainer();
    const windowImpl = fakeWindow('complete');
    registerServiceWorker({ isProd: true, baseUrl: '/app/', container, windowImpl });

    expect(container.calls.register).toEqual([{ url: '/app/sw.js', options: { scope: '/app/' } }]);
    expect(windowImpl.listeners.has('load')).toBe(false);
  });

  it('production registers the built worker on load, at the base scope', () => {
    const container = fakeContainer();
    const windowImpl = fakeWindow();
    registerServiceWorker({ isProd: true, baseUrl: '/', container, windowImpl });

    expect(container.calls.register).toEqual([]);
    expect(windowImpl.listeners.has('load')).toBe(true);

    windowImpl.fire('load');
    expect(container.calls.register).toEqual([{ url: '/sw.js', options: { scope: '/' } }]);
  });

  it('dev never registers and unregisters every registration on the origin', async () => {
    const container = fakeContainer(2);
    const windowImpl = fakeWindow();
    registerServiceWorker({ isProd: false, baseUrl: '/', container, windowImpl });
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(container.calls.register).toEqual([]);
    expect(windowImpl.listeners.has('load')).toBe(false);
    expect(container.calls.unregistered).toBe(2);
  });

  it('swallows a rejected registration instead of surfacing it', async () => {
    const container = fakeContainer();
    container.register = () => Promise.reject(new Error('blocked by policy'));
    const windowImpl = fakeWindow();
    registerServiceWorker({ isProd: true, baseUrl: '/', container, windowImpl });

    windowImpl.fire('load');
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(container.calls.register).toEqual([]);
  });

  it('swallows a rejected registration listing in dev', async () => {
    const container = fakeContainer();
    container.getRegistrations = () => Promise.reject(new Error('store unavailable'));
    registerServiceWorker({ isProd: false, baseUrl: '/', container, windowImpl: fakeWindow() });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(container.calls.register).toEqual([]);
  });
});
