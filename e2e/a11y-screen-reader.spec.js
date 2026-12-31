import { test, expect } from '@playwright/test';
import { installNetworkLockdown } from './support/network.js';

// PR-20: real accessibility pass over the WCAG items PR-21 left undetermined.
// Evidence is machine-side (Chromium accessibility tree, live-region mutation
// observation, keyboard focus geometry, zoom/reflow geometry, and computed
// contrast math). No human screen-reader pass is claimed here; see
// DECISIONS.md PR-20 for the human/AT checklist that remains.

const SEARCH = '/?from=plv&to=sm_north&profile=pinakamadali';

/**
 * @param {import('@playwright/test').Page} page
 */
async function dismissDisclaimer(page) {
  await page
    .getByRole('button', { name: /I Understand/ })
    .click({ timeout: 3000 })
    .catch(() => {});
}

/**
 * @param {import('@playwright/test').Page} page
 */
async function searchResultsReady(page) {
  await expect(page.locator('.route-card-radio').first()).toBeVisible();
  await expect(page.locator('#routes-live')).toContainText(/route options available/);
}

// ---- WCAG relative luminance / contrast helpers (sRGB) ---------------------
/** @param {string} css */
function parseCssColor(css) {
  const m = css.match(/rgba?\(([^)]+)\)/i);
  if (m) {
    const [r, g, b, a = '1'] = m[1].split(/[,\s/]+/).filter(Boolean);
    return { r: Number(r), g: Number(g), b: Number(b), a: Number(a) };
  }
  const hex = css.trim().replace('#', '');
  const full = hex.length === 3 ? hex.split('').map((c) => c + c).join('') : hex;
  return {
    r: parseInt(full.slice(0, 2), 16),
    g: parseInt(full.slice(2, 4), 16),
    b: parseInt(full.slice(4, 6), 16),
    a: 1
  };
}
/** @param {{r:number,g:number,b:number}} rgb */
function luminance({ r, g, b }) {
  const lin = (/** @type {number} */ c) => {
    const s = c / 255;
    return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}
/** @param {{r:number,g:number,b:number}} a @param {{r:number,g:number,b:number}} b */
function contrast(a, b) {
  const hi = Math.max(luminance(a), luminance(b));
  const lo = Math.min(luminance(a), luminance(b));
  return (hi + 0.05) / (lo + 0.05);
}
/** @param {{r:number,g:number,b:number}} fg @param {number} a @param {{r:number,g:number,b:number}} bg */
function composite(fg, a, bg) {
  return {
    r: fg.r * a + bg.r * (1 - a),
    g: fg.g * a + bg.g * (1 - a),
    b: fg.b * a + bg.b * (1 - a)
  };
}
/** @param {string} cssBg @param {{r:number,g:number,b:number}} fallback */
function effectiveBg(cssBg, fallback) {
  const bg = parseCssColor(cssBg);
  return bg.a < 1 ? composite(bg, bg.a, fallback) : bg;
}

test('screen-reader tree: concise radio names, no interactive radio children, labelled controls and status regions', async ({
  page
}) => {
  const attemptedExternal = await installNetworkLockdown(page);
  await page.goto(SEARCH);
  await dismissDisclaimer(page);
  await searchResultsReady(page);

  const cardCount = await page.locator('.route-card-radio').count();
  expect(cardCount).toBeGreaterThan(5);

  // Whole-page accessibility snapshot: every route radio is named from the
  // collapsed summary + mode strip only (concise and stable across selection).
  const snapshot = await page.locator('body').ariaSnapshot();
  expect(snapshot).toMatch(/radiogroup "Route options"/);
  const radioLines = snapshot.split('\n').filter((line) => /^\s*- radio /.test(line));
  expect(radioLines).toHaveLength(cardCount);
  for (const line of radioLines) {
    expect(line).toMatch(/radio "Estimated Fare /);
    expect(line).not.toContain('Step-by-step');
    expect(line).not.toContain('Copy itinerary');
    expect(line.length).toBeLessThan(140);
  }
  expect(radioLines.filter((line) => line.includes('[checked]'))).toHaveLength(1);

  // No focusable control is nested inside a role=radio (aria children are
  // presentational); the guide + copy button are siblings.
  await expect(
    page.locator('[role="radio"] button, [role="radio"] a[href], [role="radio"] input, [role="radio"] [tabindex]')
  ).toHaveCount(0);
  const guideOutsideRadio = await page
    .locator('.route-card')
    .first()
    .locator('.route-expanded-details')
    .evaluate((el) => el.closest('[role="radio"]') === null);
  expect(guideOutsideRadio).toBe(true);
  const copyOutsideRadio = await page
    .locator('.itinerary-copy-btn')
    .evaluate((el) => el.closest('[role="radio"]') === null);
  expect(copyOutsideRadio).toBe(true);
  // The copy action is still a real keyboard target right after the radio.
  await page.locator('.route-card-radio').first().focus();
  await page.keyboard.press('Tab');
  await expect(page.locator('.itinerary-copy-btn')).toBeFocused();

  // The expanded guide is normal readable content (heading level 4), not
  // swallowed into the radio name.
  await expect(page.getByRole('heading', { name: 'Step-by-step Commute Guide:', level: 4 })).toBeVisible();

  // Figure name comes from the sr-only caption once; the caption itself is
  // hidden from the tree so it is not read twice.
  expect((snapshot.match(/Route map from/g) ?? []).length).toBe(1);
  await expect(page.locator('figure.map-figure')).toHaveAttribute('aria-labelledby', 'map-caption');
  await expect(page.locator('#map-caption')).toHaveAttribute('aria-hidden', 'true');
  expect(snapshot).toMatch(/figure "Route map from .*A marks the start, B the destination, T each transfer stop\."/);
  await expect(page.locator('.map-attribution a')).toHaveAccessibleName(/OpenStreetMap contributors/);

  // Photo strip: named complementary landmark, links named from real alt +
  // visible attribution text.
  const strip = page.locator('.map-photos');
  await expect(strip).toBeVisible({ timeout: 15000 });
  expect(await strip.ariaSnapshot()).toMatch(/complementary "Nearby photos Wikimedia Commons"/);
  const firstCard = page.locator('.map-photo-card').first();
  expect(await firstCard.getAttribute('aria-label')).toBeNull();
  const cardSnapshot = await firstCard.ariaSnapshot();
  expect(cardSnapshot).toMatch(/link "Photo near /);
  expect(cardSnapshot).toContain('Second Photographer');

  // Combobox + listbox names come from the visible field labels.
  const start = page.getByRole('combobox', { name: /Starting Point/i });
  await expect(start).toHaveValue(/Pamantasan ng Lungsod ng Valenzuela/);
  await start.click();
  await expect(page.getByRole('listbox', { name: /Starting Point/i })).toBeVisible();
  await expect(page.getByRole('option').first()).toBeVisible();
  await page.keyboard.press('Escape');

  // Icon-only field clears are distinct and contextual (were both "Clear selection").
  await expect(page.getByRole('button', { name: 'Clear starting point' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Clear destination' })).toBeVisible();

  // Label-in-name (2.5.3): footer + recent/favorite chips contain their
  // visible text in the accessible name.
  const reopen = page.locator('#btn-reopen-disclaimer');
  expect(await reopen.textContent()).toContain('View Details');
  expect(await reopen.getAttribute('aria-label')).toContain('View Details');

  const chip = page.locator('#recent-searches .search-chip-main').first();
  const chipText = (await chip.innerText()).replace(/\s+/g, ' ').trim();
  expect(chipText).toContain('\u2192');
  expect(await chip.getAttribute('aria-label')).toContain(chipText);

  // Preference groups + pressed state are exposed as labelled groups.
  await page.getByRole('button', { name: /Fares & Transport Preferences/ }).click();
  await expect(page.getByRole('group', { name: /Routing Profile:/i }).getByRole('button', { name: 'Pinakamadali', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true'
  );
  await expect(page.getByRole('button', { name: /Fares & Transport Preferences/ })).toHaveAttribute('aria-expanded', 'true');
  await page.getByRole('button', { name: /Fares & Transport Preferences/ }).click();

  // Save action: visible hint is hidden from AT so the live region is the
  // single announcement.
  const save = page.getByRole('button', { name: 'Save this trip' });
  await save.click();
  await expect(save).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#search-actions-status')).toHaveText('Saved this trip.');
  await expect(page.locator('#search-actions-status')).toHaveAttribute('role', 'status');
  await expect(page.locator('#search-actions-status')).toHaveAttribute('aria-live', 'polite');
  const hint = page.locator('.search-hint');
  await expect(hint).toHaveText('Saved this trip.');
  await expect(hint).toHaveAttribute('aria-hidden', 'true');

  // Native modal dialog is named and described.
  await page.getByRole('button', { name: /View Details/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Disclaimer & Commuter Notice' });
  await expect(dialog).toBeVisible();
  await expect(page.locator('#disclaimer-modal-body')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();

  // Status regions are mounted and polite (never toasts that vanish before AT
  // can finish reading, except the intentional transient copy status).
  await expect(page.locator('#routes-live')).toHaveAttribute('role', 'status');
  await expect(page.locator('#routes-live')).toHaveAttribute('aria-live', 'polite');
  await expect(page.locator('#routes-results-list [role="status"]')).toHaveCount(1);
  await expect(page.locator('.map-viewport [role="status"]')).toHaveCount(1);
  await expect(page.locator('.map-viewport [role="status"]')).toHaveAttribute('aria-live', 'polite');
  await expect(page.locator('#combobox-container-start-node-select [role="status"]')).toHaveCount(1);

  // Decorative SVGs (all icons, the route overlay) stay out of the tree.
  const exposedSvgs = await page.evaluate(
    () => document.querySelectorAll('svg:not([aria-hidden="true"])').length
  );
  expect(exposedSvgs).toBe(0);

  expect(attemptedExternal).toEqual([]);
});

test('live regions: results announce once, selection announces only itself, unrelated renders stay quiet', async ({
  page
}) => {
  const attemptedExternal = await installNetworkLockdown(page);
  await page.goto(SEARCH);
  await dismissDisclaimer(page);
  await searchResultsReady(page);

  const count = await page.locator('.route-card-radio').count();
  const topFare = (await page.locator('.route-card .fare-value').first().textContent())?.trim();
  const initial = await page.locator('#routes-live').textContent();
  expect(initial).toBe(
    `${count} route options available from Pamantasan ng Lungsod ng Valenzuela (PLV) to SM North EDSA / Trinoma. Top option ${topFare}.`
  );

  await page.evaluate(() => {
    const live = /** @type {HTMLElement} */ (document.getElementById('routes-live'));
    /** @type {string[]} */
    const log = [];
    /** @type {any} */ (window).__pr20LiveLog = log;
    const observer = new MutationObserver(() => {
      const text = live.textContent ?? '';
      if (text !== '' && log[log.length - 1] !== text) {
        log.push(text);
      }
    });
    observer.observe(live, { childList: true, characterData: true, subtree: true });
  });
  const readLog = () =>
    page.evaluate(() => /** @type {string[]} */ (/** @type {any} */ (window).__pr20LiveLog));
  const clearLog = () =>
    page.evaluate(() => {
      /** @type {any} */ (window).__pr20LiveLog.length = 0;
    });

  // Unrelated interactions: open/close preferences, focus the combobox + Esc,
  // hover the route list, scroll the sidebar. None changes a result or selection.
  await page.getByRole('button', { name: /Fares & Transport Preferences/ }).click();
  await page.waitForTimeout(120);
  await page.getByRole('button', { name: /Fares & Transport Preferences/ }).click();
  await page.locator('#start-node-select').focus();
  await page.keyboard.press('Escape');
  await page.locator('.route-card-header').first().hover();
  await page.locator('.sidebar-panel').evaluate((el) => {
    el.scrollTop = 200;
  });
  await page.waitForTimeout(500);
  expect(await readLog()).toEqual([]);
  expect(await page.locator('#routes-live').textContent()).toBe(initial);

  // Route selection via radio arrows: only the selection is announced.
  const radios = page.locator('.route-card-radio');
  await radios.first().focus();
  await page.keyboard.press('ArrowDown');
  await expect(page.locator('#routes-live')).toHaveText('Route 2 selected.');
  const selectionLog = await readLog();
  expect(selectionLog).toEqual(['Route 2 selected.']);
  await expect(radios.nth(1)).toHaveAttribute('aria-checked', 'true');

  // Rapid arrow presses coalesce: no intermediate "Route 3 selected" leaks.
  await clearLog();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await expect(page.locator('#routes-live')).toHaveText('Route 4 selected.');
  await page.waitForTimeout(450);
  const rapidLog = await readLog();
  expect(rapidLog).toEqual(['Route 4 selected.']);
  expect(rapidLog.join(' ')).not.toContain('Route 3 selected');

  // Copy outcome uses the RouteList status region, not #routes-live.
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await clearLog();
  const copyButton = page.getByRole('button', { name: 'Copy itinerary' });
  await copyButton.scrollIntoViewIfNeeded();
  await copyButton.click();
  await expect(page.locator('#routes-results-list [role="status"]')).toHaveText(
    'Itinerary copied to clipboard'
  );
  await expect(page.locator('#routes-live')).toHaveText('Route 4 selected.');
  expect(await readLog()).toEqual([]);
  await expect(page.getByRole('button', { name: 'Itinerary copied!' })).toBeVisible();

  // Result-set change (profile) re-announces the results, not a selection.
  await clearLog();
  await page.getByRole('button', { name: /Fares & Transport Preferences/ }).click();
  await page.getByRole('button', { name: 'Pinakamura', exact: true }).click();
  await expect.poll(async () => (await page.locator('#routes-live').textContent()) ?? '').not.toBe(
    'Route 4 selected.'
  );
  const nextCount = await page.locator('.route-card-radio').count();
  const nextTop = (await page.locator('.route-card .fare-value').first().textContent())?.trim();
  await expect(page.locator('#routes-live')).toHaveText(
    `${nextCount} route options available from Pamantasan ng Lungsod ng Valenzuela (PLV) to SM North EDSA / Trinoma. Top option ${nextTop}.`
  );
  expect((await readLog()).join(' ')).not.toContain('selected.');

  // Regression: a preference recompute that leaves the summary sentence
  // identical (same count + top fare) resets the selection to route 1; the
  // stale "Route 2 selected." must be replaced by the results sentence.
  await page.keyboard.press('Escape');
  await radios.nth(0).focus();
  await page.keyboard.press('ArrowDown');
  await expect(page.locator('#routes-live')).toHaveText('Route 2 selected.');
  const summaryBefore = await page.evaluate(() => {
    const countNow = document.querySelectorAll('.route-card-radio').length;
    const fare = document.querySelector('.route-card .fare-value')?.textContent?.trim();
    return `${countNow} route options available from Pamantasan ng Lungsod ng Valenzuela (PLV) to SM North EDSA / Trinoma. Top option ${fare}.`;
  });
  await page.getByRole('button', { name: 'Special (Solo)', exact: true }).click();
  const summaryAfter = await page.evaluate(() => {
    const countNow = document.querySelectorAll('.route-card-radio').length;
    const fare = document.querySelector('.route-card .fare-value')?.textContent?.trim();
    return `${countNow} route options available from Pamantasan ng Lungsod ng Valenzuela (PLV) to SM North EDSA / Trinoma. Top option ${fare}.`;
  });
  expect(summaryAfter).toBe(summaryBefore);
  await expect(page.locator('#routes-live')).toHaveText(summaryAfter);
  await expect(page.locator('.route-card-radio').first()).toHaveAttribute('aria-checked', 'true');

  expect(attemptedExternal).toEqual([]);
});

test('live regions: same-location, zero-result and map-failure states announce honestly', async ({ page }) => {
  const flags = { tileFail: false };
  const attemptedExternal = await installNetworkLockdown(page, flags);

  // Same location.
  await page.goto('/?from=plv&to=plv');
  await dismissDisclaimer(page);
  await expect(page.getByRole('heading', { name: 'Same Location' })).toBeVisible();
  await expect(page.locator('#routes-live')).toHaveText(
    'Starting point and destination are the same location.'
  );
  await expect(page.locator('.route-card')).toHaveCount(0);

  // Zero results from a fare cap names the exact limit; clearing restores.
  await page.goto('/?from=plv&to=monumento&profile=pinakamadali&budget=1');
  await dismissDisclaimer(page);
  await expect(page.getByRole('heading', { name: 'No Routes Within Limits' })).toBeVisible();
  await expect(page.locator('#routes-live')).toContainText('No routes within');
  await page.getByRole('button', { name: 'Clear limits' }).click();
  await searchResultsReady(page);
  expect(await page.locator('#routes-live').textContent()).toMatch(/^\d+ route options available/);

  // All modes excluded.
  await page.goto(
    '/?from=plv&to=monumento&profile=pinakamadali&exclude=jeepney,bus,train,taxi,moto_taxi,tricycle,walk'
  );
  await dismissDisclaimer(page);
  await expect(page.getByRole('heading', { name: 'All Modes Excluded' })).toBeVisible();
  await expect(page.locator('#routes-live')).toContainText('Every transport mode is excluded');

  // Map failure: the always-mounted polite notice names what failed.
  flags.tileFail = true;
  await page.goto(SEARCH);
  await dismissDisclaimer(page);
  await expect(page.locator('.route-card-radio').first()).toBeVisible();
  const notice = page.locator('.map-viewport [role="status"]');
  await expect(notice).toHaveAttribute('role', 'status');
  await expect(notice).toHaveAttribute('aria-live', 'polite');
  await expect(notice).toContainText('Map tiles unavailable', { timeout: 15000 });
  await expect(notice).toContainText('schematic');
  await expect(page.locator('.map-viewport')).toHaveAttribute('data-map-mode', 'schematic');
  await expect(page.locator('.map-route-line').first()).toBeVisible();
  // The notice region stays in the DOM after recovery (re-announcement works).
  flags.tileFail = false;
  await page.locator('.route-card-radio').nth(1).click();
  await expect.poll(() => page.locator('img.map-tile').count(), { timeout: 15000 }).toBeGreaterThan(0);
  await expect(page.locator('.map-viewport [role="status"]')).toHaveCount(1);
  await expect(page.locator('.map-viewport [role="status"]')).toHaveText('');

  // Photo strip is supplementary content, not a status message: no live
  // region announces it.
  await expect(page.locator('.map-photos')).toBeVisible({ timeout: 15000 });
  const statusTexts = await page
    .locator('[role="status"], [role="alert"]')
    .evaluateAll((els) => els.map((el) => el.textContent ?? ''));
  expect(statusTexts.join(' ')).not.toMatch(/photo/i);

  expect(attemptedExternal).toEqual([]);
});

test('2.4.11 focus not obscured: every Tab stop stays visible and hit-testable at 1440x900 and 390x844', async ({
  page
}) => {
  const attemptedExternal = await installNetworkLockdown(page);

  for (const [name, viewport] of /** @type {const} */ ([
    ['1440x900', { width: 1440, height: 900 }],
    ['390x844', { width: 390, height: 844 }]
  ])) {
    await page.setViewportSize(viewport);
    await page.goto(SEARCH);
    await dismissDisclaimer(page);
    await searchResultsReady(page);
    // Preferences lengthen the sidebar so scrolled-into-view focus is
    // exercised too.
    await page.getByRole('button', { name: /Fares & Transport Preferences/ }).click();
    await page.waitForTimeout(300);
    await page.evaluate(() => {
      /** @type {HTMLElement | null} */ (document.activeElement)?.blur();
    });

    /** @type {Array<Record<string, unknown>>} */
    const problems = [];
    let visitedRadio = false;
    let reachedFooter = false;

    for (let i = 0; i < 70; i++) {
      await page.keyboard.press('Tab');
      const info = await page.evaluate(() => {
        const a = /** @type {HTMLElement | null} */ (document.activeElement);
        if (!a || a === document.body) {
          return { tag: 'BODY' };
        }
        // The visually hidden discount checkbox shows its ring on the slider.
        const target = a.id === 'discount-toggle' ? (/** @type {HTMLElement} */ (a.nextElementSibling) ?? a) : a;
        const rect = target.getBoundingClientRect();
        const vis = {
          l: Math.max(0, rect.left),
          t: Math.max(0, rect.top),
          r: Math.min(window.innerWidth, rect.right),
          b: Math.min(window.innerHeight, rect.bottom)
        };
        let p = target.parentElement;
        while (p && p !== document.documentElement) {
          const cs = getComputedStyle(p);
          const pr = p.getBoundingClientRect();
          if (cs.overflowX !== 'visible') {
            vis.l = Math.max(vis.l, pr.left);
            vis.r = Math.min(vis.r, pr.right);
          }
          if (cs.overflowY !== 'visible') {
            vis.t = Math.max(vis.t, pr.top);
            vis.b = Math.min(vis.b, pr.bottom);
          }
          p = p.parentElement;
        }
        const vw = Math.max(0, vis.r - vis.l);
        const vh = Math.max(0, vis.b - vis.t);
        const points = [
          [vis.l + vw / 2, vis.t + vh / 2],
          [vis.l + 2, vis.t + 2],
          [vis.r - 2, vis.b - 2]
        ];
        const hit =
          vw > 0 &&
          vh > 0 &&
          points.some(([x, y]) => {
            const el = document.elementFromPoint(x, y);
            return el !== null && (el === target || target.contains(el) || el.contains(target));
          });
        const header = document.querySelector('.app-header')?.getBoundingClientRect();
        const footer = document.querySelector('.disclaimer-footer')?.getBoundingClientRect();
        const insideHeader = document.querySelector('.app-header')?.contains(a) === true;
        const insideFooter = document.querySelector('.disclaimer-footer')?.contains(a) === true;
        const underHeader =
          !insideHeader &&
          header !== undefined &&
          rect.top < header.bottom &&
          rect.bottom > header.top &&
          rect.left < header.right &&
          rect.right > header.left;
        const underFooter =
          !insideFooter &&
          footer !== undefined &&
          rect.top < footer.bottom &&
          rect.bottom > footer.top &&
          rect.left < footer.right &&
          rect.right > footer.left;
        return {
          tag: a.tagName,
          id: a.id,
          role: a.getAttribute('role'),
          label: a.getAttribute('aria-label') ?? '',
          vw,
          vh,
          hit,
          underHeader,
          underFooter
        };
      });
      if (info.tag === 'BODY') {
        continue;
      }
      if (info.role === 'radio') {
        visitedRadio = true;
      }
      if (info.vw <= 0 || info.vh <= 0 || !info.hit || info.underHeader || info.underFooter) {
        problems.push({ i, viewport: name, ...info });
      }
      if (info.id === 'btn-reopen-disclaimer') {
        reachedFooter = true;
        break;
      }
    }

    expect(reachedFooter, `${name}: Tab journey reached the footer`).toBe(true);
    expect(visitedRadio, `${name}: Tab journey visited a route radio`).toBe(true);
    expect(problems, `${name}: focused elements hidden/obscured`).toEqual([]);
  }

  expect(attemptedExternal).toEqual([]);
});

test('reflow: 320px, 400% zoom and 200% text have no horizontal scroll and keep map + photo strip reachable', async ({
  browser
}) => {
  /** @type {string[][]} */
  const externalSets = [];

  /**
   * @param {{width:number,height:number}} viewport
   * @param {number} [fontPx]
   */
  async function openCase(viewport, fontPx) {
    const context = await browser.newContext({ viewport });
    const page = await context.newPage();
    externalSets.push(await installNetworkLockdown(page));
    await page.goto(SEARCH);
    await dismissDisclaimer(page);
    if (fontPx) {
      const client = await context.newCDPSession(page);
      await client.send('Page.setFontSizes', { fontSizes: { standard: fontPx, fixed: Math.round(fontPx * 0.8) } });
    }
    await searchResultsReady(page);
    await expect(page.locator('.map-photo-card').first()).toBeVisible({ timeout: 15000 });
    return { context, page };
  }

  const geometry = (/** @type {import('@playwright/test').Page} */ page) =>
    page.evaluate(() => {
      /** @param {string} sel */
      const rect = (sel) => {
        const el = document.querySelector(sel);
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return { l: r.left, t: r.top, r: r.right, b: r.bottom, w: r.width, h: r.height };
      };
      const overlap = (
        /** @type {{l:number,t:number,r:number,b:number}|null} */ a,
        /** @type {{l:number,t:number,r:number,b:number}|null} */ b
      ) => a !== null && b !== null && a.l < b.r && a.r > b.l && a.t < b.b && a.b > b.t;
      const mapPanelEl = /** @type {HTMLElement} */ (document.querySelector('.map-panel'));
      const mapPanel = rect('.map-panel');
      const photos = rect('.map-photos');
      const sidebar = rect('.sidebar-panel');
      // Clip the photo strip to the map panel before comparing with sidebar:
      // overflow:auto clips children visually even though their rect extends.
      const clippedPhotos =
        mapPanel !== null && photos !== null
          ? {
              l: Math.max(photos.l, mapPanel.l),
              t: Math.max(photos.t, mapPanel.t),
              r: Math.min(photos.r, mapPanel.r),
              b: Math.min(photos.b, mapPanel.b)
            }
          : null;
      const clippedPhotosBox =
        clippedPhotos !== null
          ? { ...clippedPhotos, w: clippedPhotos.r - clippedPhotos.l, h: clippedPhotos.b - clippedPhotos.t }
          : null;
      return {
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
        scrollHeight: document.documentElement.scrollHeight,
        innerHeight: window.innerHeight,
        header: rect('.app-header'),
        mapPanel,
        viewport: rect('.map-viewport'),
        photos,
        clippedPhotos: clippedPhotosBox,
        sidebar,
        footer: rect('.disclaimer-footer'),
        mapOverlapSidebar: overlap(mapPanel, sidebar),
        photosClipOverlapSidebar: overlap(clippedPhotosBox, sidebar),
        mapOverlapHeader: overlap(mapPanel, rect('.app-header')),
        mapOverlapFooter: overlap(mapPanel, rect('.disclaimer-footer')),
        sidebarOverlapFooter: overlap(sidebar, rect('.disclaimer-footer')),
        mapOverflowY: getComputedStyle(mapPanelEl).overflowY,
        mapScroll: [mapPanelEl.scrollHeight, mapPanelEl.clientHeight],
        sidebarScroll: [
          /** @type {HTMLElement} */ (document.querySelector('.sidebar-panel')).scrollHeight,
          /** @type {HTMLElement} */ (document.querySelector('.sidebar-panel')).clientHeight
        ]
      };
    });

  // 320 CSS px wide (reflow baseline): single column, no horizontal scroll.
  {
    const { context, page } = await openCase({ width: 320, height: 640 });
    const g = await geometry(page);
    expect(g.scrollWidth).toBeLessThanOrEqual(320);
    expect(g.viewport?.h ?? 0).toBeGreaterThanOrEqual(44);
    expect(g.mapOverlapSidebar).toBe(false);
    expect(g.mapOverlapHeader).toBe(false);
    expect(g.mapOverlapFooter).toBe(false);
    expect(g.sidebarOverlapFooter).toBe(false);
    expect(g.photos?.b ?? 9999).toBeLessThanOrEqual(g.mapPanel?.b ?? 0);
    await context.close();
  }

  // 390x844 at 200% text: map and sidebar stay separate scroll panels; the
  // map viewport keeps a readable floor (was collapsing to ~2px) and the
  // photo strip is reachable inside the map panel, never over the sidebar.
  {
    const { context, page } = await openCase({ width: 390, height: 844 }, 32);
    const g = await geometry(page);
    expect(g.scrollWidth).toBeLessThanOrEqual(390);
    expect(g.viewport?.h ?? 0).toBeGreaterThanOrEqual(44);
    expect(g.mapOverlapSidebar).toBe(false);
    expect(g.photosClipOverlapSidebar).toBe(false);
    expect(g.mapOverlapHeader).toBe(false);
    expect(g.mapOverlapFooter).toBe(false);
    expect(g.sidebarOverlapFooter).toBe(false);
    expect(g.footer?.b ?? 9999).toBeLessThanOrEqual(845);
    expect(g.mapOverflowY).toBe('auto');
    expect(g.mapScroll[0]).toBeGreaterThan(g.mapScroll[1]);
    expect(g.sidebarScroll[0]).toBeGreaterThan(g.sidebarScroll[1]);

    // Scroll the map panel to its end -> the photo strip is inside its clip.
    await page.locator('.map-panel').evaluate((el) => {
      el.scrollTop = el.scrollHeight;
    });
    await page.waitForTimeout(200);
    const photoVisibleInPanel = await page.evaluate(() => {
      const panel = /** @type {HTMLElement} */ (document.querySelector('.map-panel')).getBoundingClientRect();
      const photos = /** @type {HTMLElement} */ (document.querySelector('.map-photos')).getBoundingClientRect();
      const inter = Math.min(panel.bottom, photos.bottom) - Math.max(panel.top, photos.top);
      return inter > 0;
    });
    expect(photoVisibleInPanel).toBe(true);

    // Sidebar scrolls to the last route card and it is hit-testable.
    const lastCard = page.locator('.route-card').last();
    await lastCard.scrollIntoViewIfNeeded();
    await expect(lastCard).toBeVisible();
    await context.close();
  }

  // 360x225 = 1440x900 at 400% zoom, and 320x256 = 1280x1024 at 400% zoom:
  // short viewports switch to a single document scroll, panels keep natural
  // height, map + photo strip stay spacious, no horizontal scroll.
  for (const viewport of [
    { width: 360, height: 225 },
    { width: 320, height: 256 }
  ]) {
    const { context, page } = await openCase(viewport);
    const g = await geometry(page);
    expect(g.scrollWidth).toBeLessThanOrEqual(viewport.width);
    expect(g.viewport?.h ?? 0).toBeGreaterThanOrEqual(80);
    expect(g.mapOverlapSidebar).toBe(false);
    expect(g.photosClipOverlapSidebar).toBe(false);
    expect(g.mapOverlapHeader).toBe(false);
    expect(g.mapOverlapFooter).toBe(false);
    expect(g.sidebarOverlapFooter).toBe(false);
    expect(g.photos?.b ?? 9999).toBeLessThanOrEqual(g.mapPanel?.b ?? 0);
    // The document itself scrolls (no fixed-height shell / inner slivers).
    expect(g.scrollHeight).toBeGreaterThan(g.innerHeight);
    const scrolled = await page.evaluate(() => {
      window.scrollTo(0, document.documentElement.scrollHeight);
      return window.scrollY;
    });
    expect(scrolled).toBeGreaterThan(0);
    await expect(page.locator('.route-card').last()).toBeVisible();
    await context.close();
  }

  for (const external of externalSets) {
    expect(external).toEqual([]);
  }
});

test('1.4.11 non-text contrast: scrollbar thumb and map overlay graphics pass over the worst-case tile', async ({
  page
}) => {
  const attemptedExternal = await installNetworkLockdown(page);

  // Worst output of the tile filter chain
  // invert(1) hue-rotate(180deg) brightness(0.85) contrast(1.05) saturate(0.75)
  // over the full sRGB cube is rgb(221,221,221) (pure black input).
  const WORST_TILE = { r: 221, g: 221, b: 221 };

  await page.goto(SEARCH);
  await dismissDisclaimer(page);
  await searchResultsReady(page);
  await expect(page.locator('.map-scrim')).toBeVisible();

  // ---- Scrollbar thumb vs track (1.4.11) ----
  const scroll = await page.evaluate(() => {
    const cs = getComputedStyle(document.documentElement);
    const sidebar = getComputedStyle(/** @type {Element} */ (document.querySelector('.sidebar-panel')));
    return {
      thumb: cs.getPropertyValue('--scrollbar-thumb').trim(),
      hover: cs.getPropertyValue('--scrollbar-thumb-hover').trim(),
      track: cs.getPropertyValue('--scrollbar-track').trim(),
      applied: sidebar.scrollbarColor
    };
  });
  expect(scroll.thumb).toBe('#64748b');
  expect(scroll.track).toBe('#020617');
  expect(scroll.hover).toBe('#94a3b8');
  expect(scroll.applied).toBe('rgb(100, 116, 139) rgb(2, 6, 23)');
  const track = parseCssColor(scroll.track);
  expect(contrast(parseCssColor(scroll.thumb), track)).toBeGreaterThanOrEqual(3);
  expect(contrast(parseCssColor(scroll.hover), track)).toBeGreaterThanOrEqual(3);

  // ---- Map overlay over map tiles ----
  const map = await page.evaluate(() => {
    /** @param {string} sel */
    const style = (sel) => {
      const el = document.querySelector(sel);
      if (!el) return null;
      const cs = getComputedStyle(el);
      return {
        bg: cs.backgroundColor,
        color: cs.color,
        stroke: cs.stroke,
        strokeOpacity: cs.strokeOpacity,
        fill: cs.fill
      };
    };
    return {
      scrim: style('.map-scrim'),
      casing: style('.map-route-casing'),
      lines: Array.from(document.querySelectorAll('.map-route-line')).map((el) => ({
        mode: el.getAttribute('data-mode'),
        stroke: getComputedStyle(el).stroke
      })),
      markers: Array.from(document.querySelectorAll('.map-marker')).map((el) => {
        const path = el.querySelector('path');
        const circle = el.querySelector('circle');
        const text = el.querySelector('text');
        return {
          type: el.getAttribute('data-marker-type'),
          fill: path ? getComputedStyle(path).fill : null,
          stroke: path ? getComputedStyle(path).stroke : null,
          circleFill: circle ? getComputedStyle(circle).fill : null,
          textFill: text ? getComputedStyle(text).fill : null
        };
      }),
      attribution: {
        box: style('.map-attribution'),
        link: style('.map-attribution a')
      }
    };
  });
  // Read attribution chip background directly (style() maps only the
  // properties listed above).
  const attributionBgCss = await page
    .locator('.map-attribution')
    .evaluate((el) => getComputedStyle(el).backgroundColor);

  const scrimColor = parseCssColor(map.scrim.bg);
  expect(map.scrim.bg).toContain('rgba(2, 6, 23, 0.45)');
  const scrimmed = composite(scrimColor, scrimColor.a, WORST_TILE);
  const WHITE = { r: 255, g: 255, b: 255 };

  // Casing vs scrimmed worst tile; each route line vs its opaque casing.
  const casing = parseCssColor(map.casing.stroke);
  expect(map.casing.strokeOpacity).toBe('1');
  expect(contrast(casing, scrimmed)).toBeGreaterThanOrEqual(3);
  const MODE_LINE_COLORS = [
    '#3b82f6', // jeepney
    '#db2777', // bus
    '#8b5cf6', // train
    '#dc2626', // taxi
    '#06b6d4', // moto_taxi
    '#9ca3af', // walk
    '#f97316' // tricycle
  ];
  for (const hex of MODE_LINE_COLORS) {
    expect(contrast(parseCssColor(hex), casing)).toBeGreaterThanOrEqual(3);
  }
  expect(map.lines.length).toBeGreaterThan(0);
  for (const line of map.lines) {
    expect(contrast(parseCssColor(line.stroke), casing)).toBeGreaterThanOrEqual(3);
  }

  // Pins: white outline vs scrimmed tile; label fill vs white circle (small
  // text needs 4.5:1, stronger than the 3:1 graphic minimum).
  const byType = new Map(map.markers.map((m) => [m.type, m]));
  expect(byType.has('start')).toBe(true);
  expect(byType.has('end')).toBe(true);
  expect(byType.has('transfer')).toBe(true);
  for (const marker of map.markers) {
    expect(marker.stroke).toBe('rgb(255, 255, 255)');
    expect(contrast(parseCssColor(marker.stroke), scrimmed)).toBeGreaterThanOrEqual(3);
    if (marker.fill && marker.fill !== 'none') {
      expect(contrast(parseCssColor(marker.fill), WHITE)).toBeGreaterThanOrEqual(4.5);
    }
    if (marker.circleFill) {
      expect(marker.circleFill).toBe('rgb(255, 255, 255)');
    }
    if (marker.textFill) {
      expect(contrast(parseCssColor(marker.textFill), WHITE)).toBeGreaterThanOrEqual(4.5);
    }
  }
  // Transfer pin moved off #3b82f6 (3.68:1 on white) to #2563eb (5.17:1).
  const transfer = byType.get('transfer');
  expect(transfer.fill).toBe('rgb(37, 99, 235)');
  expect(contrast(parseCssColor(transfer.fill), WHITE)).toBeGreaterThanOrEqual(4.5);

  // Attribution chip text + focus ring on the chip (offset 0 keeps the ring
  // off the imagery). Composite translucent chip over the scrimmed tile.
  const chipBg = effectiveBg(attributionBgCss, scrimmed);
  const attrib = map.attribution;
  expect(attrib.box).not.toBeNull();
  expect(contrast(parseCssColor(attrib.link.color), chipBg)).toBeGreaterThanOrEqual(4.5);
  expect(contrast(parseCssColor(attrib.box.color), chipBg)).toBeGreaterThanOrEqual(4.5);
  let reachedAttribution = false;
  for (let i = 0; i < 80; i++) {
    await page.keyboard.press('Tab');
    const onLink = await page.evaluate(
      () => document.activeElement?.matches('.map-attribution a') === true
    );
    if (onLink) {
      reachedAttribution = true;
      break;
    }
  }
  expect(reachedAttribution).toBe(true);
  const attribLink = page.locator('.map-attribution a');
  const ring = await attribLink.evaluate((el) => {
    const cs = getComputedStyle(el);
    return {
      matches: el.matches(':focus-visible'),
      outlineColor: cs.outlineColor,
      outlineOffset: cs.outlineOffset,
      outlineWidth: cs.outlineWidth,
      outlineStyle: cs.outlineStyle
    };
  });
  expect(ring.matches).toBe(true);
  expect(ring.outlineStyle).toBe('solid');
  expect(ring.outlineWidth).toBe('2px');
  expect(ring.outlineOffset).toBe('0px');
  expect(contrast(parseCssColor(ring.outlineColor), chipBg)).toBeGreaterThanOrEqual(3);
  expect(attributionBgCss).toMatch(/^rgba\(2, 6, 23, 0\.82\)$|^rgb\(15, 23, 42\)$/);

  // Generic overview markers (no active route): fill vs stroke and vs the
  // scrimmed worst tile.
  await page.goto('/');
  await dismissDisclaimer(page);
  await expect(page.locator('.map-marker[data-marker-type="generic"]').first()).toBeVisible({ timeout: 15000 });
  const generic = await page.locator('.map-marker[data-marker-type="generic"]').first().evaluate((el) => {
    const cs = getComputedStyle(el);
    return { fill: cs.fill, stroke: cs.stroke };
  });
  expect(contrast(parseCssColor(generic.fill), parseCssColor(generic.stroke))).toBeGreaterThanOrEqual(3);
  expect(contrast(parseCssColor(generic.fill), scrimmed)).toBeGreaterThanOrEqual(3);
  expect(contrast(parseCssColor(generic.stroke), scrimmed)).toBeGreaterThanOrEqual(3);

  // Notice chip over the schematic fallback: primary text vs chip over the
  // worst schematic background (base #090d16 + 0.16 blue wash).
  await page.route('**/*', async (route) => {
    const u = new URL(route.request().url());
    if (u.hostname === 'tile.openstreetmap.org' || u.hostname.endsWith('.tile.openstreetmap.org')) {
      return route.abort();
    }
    if (['127.0.0.1', 'localhost'].includes(u.hostname)) {
      return route.continue();
    }
    return route.fallback();
  });
  await page.goto(SEARCH);
  await dismissDisclaimer(page);
  const notice = page.locator('.map-notice');
  await expect(notice).toBeVisible({ timeout: 15000 });
  const noticeColors = await notice.evaluate((el) => {
    const cs = getComputedStyle(el);
    return { bg: cs.backgroundColor, color: cs.color };
  });
  const schematicWorst = { r: 17.0, g: 31.7, b: 57.8 };
  const noticeBg = effectiveBg(noticeColors.bg, schematicWorst);
  expect(contrast(parseCssColor(noticeColors.color), noticeBg)).toBeGreaterThanOrEqual(4.5);

  expect(attemptedExternal).toEqual([]);
});
