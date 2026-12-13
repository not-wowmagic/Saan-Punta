import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import { installNetworkLockdown } from './support/network.js';

// PR-11 slice 9: keyboard-only journey + focus-state evidence. Covers the
// modal lifecycle (Esc session-dismissal honesty, trap, focus return),
// combobox ARIA/keyboard, tab-order sanity, preference pills, radio-group
// route selection, map controls, share copy, reduced motion, and the
// 44px target probe at 390px. Screenshots land in test-results/.

/** @type {string[]} */
let attemptedExternal = [];

test.beforeEach(async ({ page }) => {
  attemptedExternal = await installNetworkLockdown(page);
});

test.afterEach(() => {
  expect(attemptedExternal).toEqual([]);
});

/**
 * @param {import('@playwright/test').Page} page
 * @param {string} name
 */
async function shot(page, name) {
  fs.mkdirSync('test-results', { recursive: true });
  // Let the 0.3s fade/slide entrance finish so the shot shows the
  // settled focus ring, not a mid-animation frame (probed: a shot taken
  // at animation start is near-invisible).
  await page.waitForTimeout(400);
  await page.screenshot({ path: `test-results/${name}` });
}

/**
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<{tag: string, id: string, cls: string, role: string, checked: string | null, pressed: string | null, label: string, text: string}>}
 */
async function focused(page) {
  return page.evaluate(() => {
    const a = /** @type {HTMLElement | null} */ (document.activeElement);
    return {
      tag: a?.tagName ?? '',
      id: a?.id ?? '',
      cls: typeof a?.className === 'string' ? a.className : '',
      role: a?.getAttribute('role') ?? '',
      checked: a?.getAttribute('aria-checked'),
      pressed: a?.getAttribute('aria-pressed'),
      label: a?.getAttribute('aria-label') ?? '',
      text: (a?.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 80)
    };
  });
}

/**
 * @param {import('@playwright/test').Page} page
 * @param {(d: Awaited<ReturnType<typeof focused>>) => boolean} match
 * @param {number} [max]
 */
async function tabUntil(page, match, max = 80) {
  /** @type {string[]} */
  const trail = [];
  for (let i = 0; i < max; i++) {
    const d = await focused(page);
    trail.push(d.id || d.label || d.text.slice(0, 24));
    if (trail.length > 6) {
      trail.shift();
    }
    if (match(d)) {
      return d;
    }
    await page.keyboard.press('Tab');
  }
  throw new Error(`tabUntil: no match in ${max} tabs; last focused stops: ${trail.join(' | ')}`);
}

/**
 * Computed outline of the currently focused element — the programmatic
 * counterpart of the focus-ring screenshots (review-wave fix: the
 * screenshots alone were never asserted).
 *
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<{width: string, style: string}>}
 */
async function focusedOutline(page) {
  return page.evaluate(() => {
    const a = document.activeElement;
    if (!a) return { width: '', style: '' };
    const cs = getComputedStyle(a);
    return { width: cs.outlineWidth, style: cs.outlineStyle };
  });
}

/**
 * Tab to a preference pill by its visible text and press Enter
 * (Standards review: helper for the four identical pill blocks).
 *
 * @param {import('@playwright/test').Page} page
 * @param {string} text
 */
async function pressPillByTab(page, text) {
  await tabUntil(page, (d) => d.text === text);
  await page.keyboard.press('Enter');
}

test('modal: initial focus, Esc is session-only, trap holds, focus returns, Accept persists', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');

  // Initial focus lands on the primary action inside the native dialog.
  await expect(page.locator('#btn-accept-disclaimer')).toBeVisible();
  await expect.poll(async () => (await focused(page)).id).toBe('btn-accept-disclaimer');
  await shot(page, 'keyboard-1440-modal.png');
  const acceptBox = await page.locator('#btn-accept-disclaimer').boundingBox();
  expect(acceptBox).not.toBeNull();
  expect(acceptBox.height).toBeGreaterThanOrEqual(44);

  // Esc closes for the session only: consent is NOT recorded.
  await page.keyboard.press('Escape');
  await expect(page.locator('#btn-accept-disclaimer')).toBeHidden();
  expect(await page.evaluate(() => localStorage.getItem('saan_punta_disclaimer_accepted'))).toBeNull();

  // Reopen from the banner by keyboard; focus goes back to Accept.
  await page.locator('#btn-reopen-disclaimer').focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#btn-accept-disclaimer')).toBeVisible();
  await expect.poll(async () => (await focused(page)).id).toBe('btn-accept-disclaimer');

  // Trap: Tab can never reach background controls. Chrome's modal
  // sequential focus includes the dialog element as a stop (reported
  // as BODY activeElement when it holds that stop), so one Tab may
  // land there, but the next Tab must cycle back to the button inside
  // the dialog (probed in this spec's development: button -> dialog
  // stop -> button, background never focused).
  await page.keyboard.press('Tab');
  const afterOneTab = await page.evaluate(() => {
    const d = document.querySelector('dialog.modal-overlay');
    const a = document.activeElement;
    return { tag: a?.tagName ?? '', inside: a === d || d?.contains(a) === true };
  });
  expect(afterOneTab.inside || afterOneTab.tag === 'BODY').toBe(true);
  await page.keyboard.press('Tab');
  await expect.poll(async () => (await focused(page)).id).toBe('btn-accept-disclaimer');

  // Scroll lock + modality: while the dialog is open the background is
  // inert, so a wheel over the backdrop cannot scroll the sidebar and a
  // programmatic focus on a background control cannot land (the modal
  // owns the active element). Probed at the sidebar's own coordinates
  // rather than the dialog edge (sol-loop R3 S5).
  const sidebarPoint = await page.evaluate(() => {
    const r = document.querySelector('.sidebar-panel')?.getBoundingClientRect();
    return r ? { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) } : null;
  });
  expect(sidebarPoint).not.toBeNull();
  const sidebarScrollBefore = await page.evaluate(
    () => document.querySelector('.sidebar-panel')?.scrollTop ?? -1
  );
  await page.mouse.move(sidebarPoint?.x ?? 0, sidebarPoint?.y ?? 0);
  await page.mouse.wheel(0, 600);
  await page.waitForTimeout(300);
  const sidebarScrollAfter = await page.evaluate(
    () => document.querySelector('.sidebar-panel')?.scrollTop ?? -1
  );
  expect(sidebarScrollAfter).toBe(sidebarScrollBefore);
  const backgroundFocusLanded = await page.evaluate(() => {
    /** @type {HTMLElement | null} */ (document.querySelector('#start-node-select'))?.focus();
    return document.activeElement?.id ?? '';
  });
  expect(backgroundFocusLanded).toBe('btn-accept-disclaimer');

  // Backdrop click dismisses like Esc (session-only, no consent
  // recorded) and focus returns to the opener (the banner button).
  await page.mouse.click(8, 8);
  await expect(page.locator('#btn-accept-disclaimer')).toBeHidden();
  expect(await page.evaluate(() => localStorage.getItem('saan_punta_disclaimer_accepted'))).toBeNull();
  await expect(page.locator('#btn-reopen-disclaimer')).toBeFocused();

  // Reopen and Accept by keyboard: consent persists across reload.
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await focused(page)).id).toBe('btn-accept-disclaimer');
  await page.keyboard.press('Enter');
  await expect(page.locator('#btn-accept-disclaimer')).toBeHidden();
  expect(await page.evaluate(() => localStorage.getItem('saan_punta_disclaimer_accepted'))).toBe('true');
  await page.reload();
  await expect(page.locator('#start-node-select')).toBeVisible();
  await expect(page.locator('#btn-accept-disclaimer')).toBeHidden();
});

test('keyboard journey: combobox, tab order, prefs, radios, map controls, share', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], {
    origin: new URL(page.url()).origin
  });

  // Accept the disclaimer by keyboard (initial focus is on Accept).
  await expect.poll(async () => (await focused(page)).id).toBe('btn-accept-disclaimer');
  await page.keyboard.press('Enter');
  await expect(page.locator('#btn-accept-disclaimer')).toBeHidden();
  await expect(page.locator('#start-node-select')).toBeVisible();

  // --- Combobox: focus opens, arrows/Home/End/Page keys drive the
  // active descendant, Esc closes, typing + Enter selects.
  const startHit = await tabUntil(page, (d) => d.id === 'start-node-select');
  expect(startHit.id).toBe('start-node-select');
  const startInput = page.locator('#start-node-select');
  await expect(startInput).toHaveAttribute('role', 'combobox');
  await expect(startInput).toHaveAttribute('aria-haspopup', 'listbox');
  await expect(startInput).toHaveAttribute('aria-autocomplete', 'list');
  await expect(startInput).toHaveAttribute('aria-expanded', 'true');
  await expect(startInput).toHaveAttribute('aria-controls', 'start-node-select-listbox');

  const optionIdAt = (/** @type {number} */ i) =>
    page.evaluate((idx) => document.querySelectorAll('.dropdown-option-item')[idx]?.id, i);
  const optionCount = await page.locator('.dropdown-option-item').count();
  expect(optionCount).toBeGreaterThan(10);

  await page.keyboard.press('ArrowDown');
  await expect(startInput).toHaveAttribute('aria-activedescendant', await optionIdAt(0));
  await page.keyboard.press('End');
  await expect(startInput).toHaveAttribute('aria-activedescendant', await optionIdAt(optionCount - 1));
  await page.keyboard.press('PageUp');
  await expect(startInput).toHaveAttribute('aria-activedescendant', await optionIdAt(optionCount - 11));
  await page.keyboard.press('PageDown');
  await expect(startInput).toHaveAttribute('aria-activedescendant', await optionIdAt(optionCount - 1));
  await page.keyboard.press('Home');
  await expect(startInput).toHaveAttribute('aria-activedescendant', await optionIdAt(0));
  await page.keyboard.press('ArrowUp');
  await expect(startInput).toHaveAttribute('aria-activedescendant', await optionIdAt(optionCount - 1));
  await page.keyboard.press('Home');
  await shot(page, 'keyboard-1440-combobox.png');

  // Empty state: the pre-mounted polite status announces no matches.
  await page.keyboard.type('zzzzqq');
  await expect(page.locator('.dropdown-option-item')).toHaveCount(0);
  await expect(page.locator('#combobox-container-start-node-select [role="status"]')).toHaveText(
    'No locations match your search'
  );

  await page.keyboard.press('Escape');
  await expect(startInput).toHaveAttribute('aria-expanded', 'false');

  await page.keyboard.type('Pamantasan');
  await expect(startInput).toHaveAttribute('aria-expanded', 'true');
  await page.keyboard.press('Enter');
  await expect(startInput).toHaveValue(/Pamantasan ng Lungsod ng Valenzuela/);
  await expect(startInput).toHaveAttribute('aria-expanded', 'false');

  // Destination by keyboard.
  await tabUntil(page, (d) => d.id === 'dest-node-select');
  await page.keyboard.type('SM North');
  await page.keyboard.press('Enter');
  await expect(page.locator('.route-card').first()).toBeVisible();
  await expect(page.locator('#routes-live')).toContainText(/route options available/);

  // --- Tab-order sanity pass: collect focus descriptors from the start
  // field to the footer button and assert the expected subsequence.
  await tabUntil(page, (d) => d.id === 'start-node-select');
  /** @type {Awaited<ReturnType<typeof focused>>[]} */
  const seen = [await focused(page)];
  for (let i = 0; i < 80; i++) {
    await page.keyboard.press('Tab');
    const d = await focused(page);
    seen.push(d);
    if (d.id === 'btn-reopen-disclaimer') {
      break;
    }
  }
  /**
   * @param {(d: Awaited<ReturnType<typeof focused>>) => boolean} m
   * @param {number} after
   */
  const nextAfter = (m, after) => seen.findIndex((d, i) => i > after && m(d));
  /** @type {Array<(d: Awaited<ReturnType<typeof focused>>) => boolean>} */
  const orderMatchers = [
    (d) => d.id === 'start-node-select',
    (d) => d.label === 'Clear selection',
    (d) => d.label.includes('Swap starting point'),
    (d) => d.id === 'dest-node-select',
    (d) => d.text.startsWith('Fares & Transport Preferences'),
    (d) => d.id === 'discount-toggle',
    (d) => d.text.startsWith('Copy share link'),
    (d) => d.role === 'radio' && d.checked === 'true',
    (d) => /Unlock Map|Lock Map/.test(d.text),
    (d) => d.cls.includes('leaflet-control-zoom-in'),
    (d) => d.cls.includes('leaflet-control-zoom-out'),
    (d) => d.tag === 'A' && d.text.includes('OpenStreetMap'),
    (d) => d.id === 'btn-reopen-disclaimer'
  ];
  let cursor = -1;
  for (const m of orderMatchers) {
    const found = nextAfter(m, cursor);
    expect(found, `tab order: matcher not found after index ${cursor}; seen=${JSON.stringify(seen.map((s) => s.id || s.label || s.text.slice(0, 30)))}`).toBeGreaterThan(cursor);
    cursor = found;
  }

  // --- Preferences by keyboard: toggle, profile pill, mode groups.
  await tabUntil(page, (d) => d.text.startsWith('Fares & Transport Preferences'));
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: /Fares & Transport Preferences/ })).toHaveAttribute('aria-expanded', 'true');

  await tabUntil(page, (d) => d.text === 'Pinakamadali');
  const pillOutline = await focusedOutline(page);
  expect(pillOutline.style).toBe('solid');
  expect(pillOutline.width).toBe('2px');
  await shot(page, 'keyboard-1440-pref-pill.png');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Pinakamadali', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('button', { name: 'Pinakamadali', exact: true })).toHaveClass(/active/);
  await expect(page.getByRole('button', { name: 'Recommended', exact: true })).toHaveAttribute('aria-pressed', 'false');

  await pressPillByTab(page, 'Special (Solo)');
  await expect(page.getByRole('button', { name: 'Special (Solo)' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('button', { name: 'Shared (Regular)' })).toHaveAttribute('aria-pressed', 'false');

  await pressPillByTab(page, 'Ordinary Bus');
  await expect(page.getByRole('button', { name: 'Ordinary Bus' })).toHaveAttribute('aria-pressed', 'true');

  await pressPillByTab(page, 'Single Ticket');
  await expect(page.getByRole('button', { name: 'Single Ticket' })).toHaveAttribute('aria-pressed', 'true');

  // --- Route radios by keyboard: arrows move selection + focus.
  await tabUntil(page, (d) => d.role === 'radio');
  const radioOutline = await focusedOutline(page);
  expect(radioOutline.style).toBe('solid');
  expect(radioOutline.width).toBe('2px');
  await shot(page, 'keyboard-1440-radio-focus.png');
  const cardCount = await page.locator('.route-card').count();
  expect(cardCount).toBeGreaterThanOrEqual(2);
  await expect(page.locator('.route-card').first()).toHaveAttribute('tabindex', '0');
  await expect(page.locator('.route-card').nth(1)).toHaveAttribute('tabindex', '-1');
  await expect(page.locator('.route-card').nth(1)).toHaveAttribute('aria-posinset', '2');
  await expect(page.locator('.route-card').nth(1)).toHaveAttribute('aria-setsize', String(cardCount));

  await page.keyboard.press('ArrowRight');
  await expect(page.locator('.route-card').nth(1)).toHaveAttribute('aria-checked', 'true');
  await page.keyboard.press('ArrowUp');
  await expect(page.locator('.route-card').first()).toHaveAttribute('aria-checked', 'true');

  await page.keyboard.press('ArrowDown');
  await expect(page.locator('.route-card').nth(1)).toHaveAttribute('aria-checked', 'true');
  await expect(page.locator('.route-card').nth(1)).toBeFocused();
  await expect(page.locator('.route-card').nth(1)).toContainText('Step-by-step Commute Guide');
  await expect(page.locator('#routes-live')).toContainText('Route 2 selected');

  await page.keyboard.press('End');
  await expect(page.locator('.route-card').nth(cardCount - 1)).toHaveAttribute('aria-checked', 'true');
  await expect(page.locator('.route-card').nth(cardCount - 1)).toBeFocused();

  await page.keyboard.press('ArrowDown');
  await expect(page.locator('.route-card').first()).toHaveAttribute('aria-checked', 'true');
  await expect(page.locator('.route-card').first()).toBeFocused();

  await page.keyboard.press('ArrowUp');
  await expect(page.locator('.route-card').nth(cardCount - 1)).toHaveAttribute('aria-checked', 'true');

  await page.keyboard.press('Home');
  await expect(page.locator('.route-card').first()).toHaveAttribute('aria-checked', 'true');
  await expect(page.locator('.route-card').first()).toBeFocused();

  // Space on the focused radio keeps the selection (no scroll jump).
  await page.keyboard.press(' ');
  await expect(page.locator('.route-card').first()).toHaveAttribute('aria-checked', 'true');

  // Map reflects the keyboard selection (markers for the active route).
  await expect
    .poll(() => page.locator('.leaflet-container .leaflet-marker-icon').count(), { timeout: 15000 })
    .toBeGreaterThanOrEqual(2);

  // --- Map lock by keyboard: aria-pressed mirrors the locked state.
  const lockHit = await tabUntil(page, (d) => /^(Lock|Unlock) Map$/.test(d.text));
  expect(lockHit.pressed).toBe('false');
  await page.keyboard.press('Enter');
  await expect(page.locator('.map-lock-btn')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.map-lock-btn')).toContainText('Unlock Map');
  await page.keyboard.press('Enter');
  await expect(page.locator('.map-lock-btn')).toHaveAttribute('aria-pressed', 'false');

  // --- Share copy by keyboard.
  await tabUntil(page, (d) => d.text.startsWith('Copy share link'));
  await shot(page, 'keyboard-1440-share-focus.png');
  await page.keyboard.press('Enter');
  await expect(page.locator('.share-link-btn')).toContainText('Link copied!');
  await expect(page.locator('.share-link-btn + span[role="status"]')).toHaveText('Link copied to clipboard');

  // --- Mobile-width focus evidence (390px): combobox + radio ring, no
  // horizontal overflow.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator('#start-node-select').focus();
  await shot(page, 'keyboard-390-combobox.png');
  await page.keyboard.press('Escape');
  await page.locator('.route-card').first().focus();
  await shot(page, 'keyboard-390-radio.png');
  const overflow = await page.evaluate(() => {
    const card = document.querySelector('.route-card')?.getBoundingClientRect();
    return { scrollW: document.documentElement.scrollWidth, cardRight: card?.right ?? 0 };
  });
  expect(overflow.cardRight).toBeLessThanOrEqual(391);
  expect(overflow.scrollW).toBeLessThanOrEqual(390);
});

/**
 * Number of recorded fitBounds calls (spy installed by the fit tests).
 * @param {import('@playwright/test').Page} page
 */
function fitCallCount(page) {
  return page.evaluate(() => {
    const w = /** @type {{__fitCalls?: Array<{animate?: boolean, duration?: number}>}} */ (
      /** @type {unknown} */ (window)
    );
    return w.__fitCalls?.length ?? 0;
  });
}

/**
 * Last recorded fitBounds options.
 * @param {import('@playwright/test').Page} page
 */
function lastFitCall(page) {
  return page.evaluate(() => {
    const w = /** @type {{__fitCalls?: Array<{animate?: boolean, duration?: number}>}} */ (
      /** @type {unknown} */ (window)
    );
    const calls = w.__fitCalls ?? [];
    return calls[calls.length - 1];
  });
}

test('reduced motion: CSS motion collapses and the JS preference is seen', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  // Spy on Leaflet's fitBounds options (sol-loop R2 nit: a marker
  // transform is a weak proxy because a bounds change can move it
  // little or not at all). The wrapper records the options each fit
  // receives; under reduced motion animate must be false.
  await page.addInitScript(() => {
    (/** @type {any} */ (window)).__fitCalls = [];
    const patch = () => {
      const leaflet = (/** @type {any} */ (window)).L;
      const proto = leaflet?.Map?.prototype;
      if (!proto || proto.__fitPatched) return;
      const original = proto.fitBounds;
      proto.fitBounds = function patchedFitBounds(/** @type {any} */ bounds, /** @type {any} */ options) {
        (/** @type {any} */ (window)).__fitCalls.push({ animate: options?.animate, duration: options?.duration });
        return original.call(this, bounds, options);
      };
      proto.__fitPatched = true;
    };
    // L is attached lazily inside the RouteMap chunk, not at document
    // start: poll briefly until the module provides it.
    const timer = setInterval(() => {
      if ((/** @type {any} */ (window)).L) { patch(); clearInterval(timer); }
    }, 10);
  });
  await page.goto('/?from=plv&to=monumento');
  await page.getByRole('button', { name: /I Understand/ }).click();
  await expect(page.locator('.route-card').first()).toBeVisible();

  const probe = await page.evaluate(() => {
    const swap = document.querySelector('.swap-btn');
    const card = document.querySelector('.route-card');
    return {
      media: window.matchMedia('(prefers-reduced-motion: reduce)').matches,
      swapTransition: swap ? parseFloat(getComputedStyle(swap).transitionDuration) : -1,
      cardAnimation: card ? parseFloat(getComputedStyle(card).animationDuration) : -1
    };
  });
  expect(probe.media).toBe(true);
  expect(probe.swapTransition).toBeLessThanOrEqual(0.001);
  expect(probe.cardAnimation).toBeLessThanOrEqual(0.001);

  // JS side (sol-loop R1 S3 + R2 nit + test review): a bounds-changing
  // interaction must call fitBounds with animate:false and duration 0,
  // and the view must be settled right after (no 1.2s flight). A
  // regression to animate:true fails on the recorded options.
  await expect
    .poll(() => page.locator('.leaflet-container .leaflet-marker-icon').count(), { timeout: 15000 })
    .toBeGreaterThanOrEqual(2);
  await expect.poll(() => fitCallCount(page), { timeout: 15000 }).toBeGreaterThan(0);
  const fitsBefore = await fitCallCount(page);
  await page.locator('#dest-node-select').click();
  await page.locator('#dest-node-select').fill('SM North');
  await page.keyboard.press('Enter');
  await expect(page.locator('.route-card').first()).toBeVisible({ timeout: 10000 });
  await expect.poll(() => fitCallCount(page), { timeout: 10000 }).toBeGreaterThan(fitsBefore);
  const lastFit = await lastFitCall(page);
  expect(lastFit.animate).toBe(false);
  expect(lastFit.duration).toBe(0);
});

test('motion control: without the preference the same fit animates (spy positive control)', async ({ page }) => {
  // Control for the spy above: same instrumentation, no reduced-motion
  // emulation. Proves the recorded options actually distinguish the two
  // branches, so the reduced-motion assertion is not vacuous.
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.addInitScript(() => {
    (/** @type {any} */ (window)).__fitCalls = [];
    const timer = setInterval(() => {
      const leaflet = (/** @type {any} */ (window)).L;
      const proto = leaflet?.Map?.prototype;
      if (!proto) return;
      clearInterval(timer);
      if (proto.__fitPatched) return;
      const original = proto.fitBounds;
      proto.fitBounds = function patchedFitBounds(/** @type {any} */ bounds, /** @type {any} */ options) {
        (/** @type {any} */ (window)).__fitCalls.push({ animate: options?.animate, duration: options?.duration });
        return original.call(this, bounds, options);
      };
      proto.__fitPatched = true;
    }, 10);
  });
  await page.goto('/?from=plv&to=monumento');
  await page.getByRole('button', { name: /I Understand/ }).click();
  await expect
    .poll(() => page.locator('.leaflet-container .leaflet-marker-icon').count(), { timeout: 15000 })
    .toBeGreaterThanOrEqual(2);
  await page.locator('#dest-node-select').click();
  await page.locator('#dest-node-select').fill('SM North');
  await page.keyboard.press('Enter');
  await expect(page.locator('.route-card').first()).toBeVisible({ timeout: 10000 });
  await expect.poll(() => fitCallCount(page), { timeout: 15000 }).toBeGreaterThan(0);
  const lastFit = await lastFitCall(page);
  expect(lastFit.animate).toBe(true);
  // Tunable on purpose: the shipped flight is 1.2s, but retuning it is
  // not a regression; the test only needs it to be animated at all.
  expect(lastFit.duration).toBeGreaterThan(0);
});

test('target sizes at 390px: every control is at least 44px effective', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => {
    localStorage.setItem(
      'saan_punta_recent_searches',
      JSON.stringify([{ from: 'plv', to: 'monumento' }])
    );
  });
  await page.goto('/?from=plv&to=monumento&profile=pinakamadali&discount=1');
  await page.getByRole('button', { name: /I Understand/ }).click();
  await expect(page.locator('.route-card').first()).toBeVisible({ timeout: 10000 });
  await page.getByRole('button', { name: /Fares & Transport Preferences/ }).click();
  await page.locator('#start-node-select').click();
  await expect(page.locator('.dropdown-option-item').first()).toBeVisible();

  // Subpixel layout reports 43.999996 for a 44px box; round to 2 dp so the
  // assertion measures the CSS size, not floating-point rendering noise.
  const round2 = (/** @type {number} */ n) => Math.round(n * 100) / 100;
  const rects = await page.evaluate(() => {
    /**
     * @param {string} sel
     */
    const rect = (sel) => {
      const el = document.querySelector(sel);
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { width: r.width, height: r.height };
    };
    return {
      swap: rect('.swap-btn'),
      clear: rect('.clear-dropdown-btn'),
      prefsToggle: rect('.preferences-toggle-btn'),
      prefPill: rect('.pref-btn'),
      discountLabel: rect('.discount-toggle-label'),
      toggleVisual: rect('.toggle-switch'),
      share: rect('.share-link-btn'),
      viewDetails: rect('#btn-reopen-disclaimer'),
      lock: rect('.map-lock-btn'),
      zoomIn: rect('.leaflet-control-zoom-in'),
      zoomOut: rect('.leaflet-control-zoom-out'),
      option: rect('.dropdown-option-item'),
      recentChip: rect('.search-chip-main'),
      recentChipRemove: rect('.chip-remove-btn'),
      searchControl: rect('.searchable-dropdown-control')
    };
  });

  for (const [name, r] of Object.entries(rects)) {
    expect(r, `${name} rect missing`).not.toBeNull();
  }
  // Height for wide controls; both dimensions for icon-only controls.
  expect(round2(rects.prefsToggle.height)).toBeGreaterThanOrEqual(44);
  expect(round2(rects.prefPill.height)).toBeGreaterThanOrEqual(44);
  expect(round2(rects.discountLabel.height)).toBeGreaterThanOrEqual(44);
  expect(round2(rects.share.height)).toBeGreaterThanOrEqual(44);
  expect(round2(rects.viewDetails.height)).toBeGreaterThanOrEqual(44);
  expect(round2(rects.viewDetails.width)).toBeGreaterThanOrEqual(44);
  expect(round2(rects.lock.height)).toBeGreaterThanOrEqual(44);
  expect(round2(rects.lock.width)).toBeGreaterThanOrEqual(44);
  expect(round2(rects.option.height)).toBeGreaterThanOrEqual(44);
  expect(round2(rects.recentChip.height)).toBeGreaterThanOrEqual(44);
  expect(round2(rects.recentChipRemove.height)).toBeGreaterThanOrEqual(44);
  expect(round2(rects.recentChipRemove.width)).toBeGreaterThanOrEqual(44);
  expect(round2(rects.searchControl.height)).toBeGreaterThanOrEqual(44);
  for (const icon of [rects.swap, rects.clear, rects.zoomIn, rects.zoomOut]) {
    expect(round2(icon.width)).toBeGreaterThanOrEqual(44);
    expect(round2(icon.height)).toBeGreaterThanOrEqual(44);
  }
  // The switch visual (44x24) sits inside the 44px-tall wrapping label,
  // which is the effective target; the visual itself clears the 24px
  // WCAG 2.5.8 minimum.
  expect(round2(rects.toggleVisual.height)).toBeGreaterThanOrEqual(24);
  expect(round2(rects.toggleVisual.width)).toBeGreaterThanOrEqual(44);

  // Popup close is a 44px target once a popup is open.
  await page.keyboard.press('Escape');
  await page.locator('.leaflet-marker-icon').first().click();
  await expect(page.locator('.leaflet-popup-close-button')).toBeVisible();
  const closeBox = await page.locator('.leaflet-popup-close-button').boundingBox();
  expect(closeBox).not.toBeNull();
  expect(round2(closeBox?.width ?? 0)).toBeGreaterThanOrEqual(44);
  expect(round2(closeBox?.height ?? 0)).toBeGreaterThanOrEqual(44);
  await expect(page.locator('.leaflet-popup-close-button')).toHaveAttribute('aria-label', 'Close popup');
  await expect(page.locator('.leaflet-control-zoom-in')).toHaveAttribute('aria-label', 'Zoom in');
  await expect(page.locator('.leaflet-control-zoom-out')).toHaveAttribute('aria-label', 'Zoom out');
});
