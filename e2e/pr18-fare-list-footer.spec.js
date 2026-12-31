import { test, expect } from '@playwright/test';
import { installNetworkLockdown } from './support/network.js';

// PR-18: fare list single scroll region + compact dismissible disclaimer footer.

/** @type {string[]} */
let attemptedExternal = [];

test.beforeEach(async ({ page }) => {
  attemptedExternal = await installNetworkLockdown(page);
});

test.afterEach(() => {
  expect(attemptedExternal).toEqual([]);
});

const SEARCH = '/?from=plv&to=monumento&profile=pinakamadali';
const DISMISSED_KEY = 'saan_punta_disclaimer_footer_dismissed';

/**
 * @param {import('@playwright/test').Page} page
 */
async function acceptDisclaimer(page) {
  await page.getByRole('button', { name: /I Understand/ }).click();
}

/**
 * Waits for CSS enter animations (card stagger + expand) to settle so
 * geometry assertions measure final positions, not mid-transform frames.
 * @param {import('@playwright/test').Page} page
 */
async function waitForAnimations(page) {
  await page.evaluate(() =>
    Promise.all(
      document.getAnimations().map((animation) => animation.finished.catch(() => undefined))
    )
  );
}

/**
 * @param {import('@playwright/test').Page} page
 */
async function assertSingleFareListScroller(page) {
  const result = await page.evaluate(() => {
    /** @type {HTMLElement | null} */
    const card = document.querySelector('.route-card');
    /** @type {string[]} */
    const scrollables = [];
    let el = card?.parentElement ?? null;
    while (el) {
      const cs = getComputedStyle(el);
      const scrollableY =
        (cs.overflowY === 'auto' || cs.overflowY === 'scroll') &&
        el.scrollHeight > el.clientHeight + 1;
      if (scrollableY) {
        scrollables.push(el.className || el.tagName);
      }
      el = el.parentElement;
    }
    /** @type {HTMLElement | null} */
    const stack = document.querySelector('.routes-cards-stack');
    /** @type {HTMLElement | null} */
    const list = document.querySelector('.routes-list-container');
    /** @type {HTMLElement | null} */
    const sidebar = document.querySelector('.sidebar-panel');
    return {
      scrollables,
      stackOverflowY: stack ? getComputedStyle(stack).overflowY : null,
      stackScrollTop: stack?.scrollTop ?? -1,
      listOverflowY: list ? getComputedStyle(list).overflowY : null,
      listMinHeight: list ? getComputedStyle(list).minHeight : null,
      sidebarScrolls: sidebar ? sidebar.scrollHeight > sidebar.clientHeight + 1 : false
    };
  });
  expect(result.stackOverflowY).not.toBe('auto');
  expect(result.stackOverflowY).not.toBe('scroll');
  expect(result.listOverflowY).not.toBe('auto');
  expect(result.listOverflowY).not.toBe('scroll');
  expect(result.listMinHeight).toBe('240px');
  expect(result.scrollables).toHaveLength(1);
  expect(result.scrollables[0]).toContain('sidebar-panel');
  expect(result.sidebarScrolls).toBe(true);
}

/**
 * @param {import('@playwright/test').Page} page
 */
async function assertLastCardFullyVisible(page) {
  const m = await page.evaluate(() => {
    const cards = [...document.querySelectorAll('.route-card')];
    const card = /** @type {HTMLElement} */ (cards[cards.length - 1]);
    const cr = card.getBoundingClientRect();
    /** @type {HTMLElement} */
    const sidebar = /** @type {HTMLElement} */ (document.querySelector('.sidebar-panel'));
    const sr = sidebar.getBoundingClientRect();
    const footer = /** @type {HTMLElement} */ (document.querySelector('.disclaimer-footer')).getBoundingClientRect();
    const hit = document.elementFromPoint(cr.left + cr.width / 2, cr.top + cr.height / 2);
    return {
      top: cr.top,
      bottom: cr.bottom,
      sidebarTop: sr.top,
      sidebarBottom: sr.bottom,
      footerTop: footer.top,
      viewportH: window.innerHeight,
      hitInsideCard: hit ? card.contains(hit) : false,
      fullyInSidebar: cr.top >= sr.top - 1 && cr.bottom <= sr.bottom + 1,
      fullyInViewport: cr.top >= -1 && cr.bottom <= window.innerHeight + 1,
      aboveFooter: cr.bottom <= footer.top + 1,
      sidebarAtBottom:
        Math.abs(sidebar.scrollHeight - sidebar.clientHeight - sidebar.scrollTop) <= 2
    };
  });
  expect(m.fullyInSidebar, JSON.stringify(m)).toBe(true);
  expect(m.fullyInViewport).toBe(true);
  expect(m.aboveFooter).toBe(true);
  expect(m.hitInsideCard).toBe(true);
  return m;
}

for (const [name, viewport] of /** @type {const} */ ([
  ['1440x900', { width: 1440, height: 900 }],
  ['390x844', { width: 390, height: 844 }]
])) {
  test(`fare list: one scroll region; wheel and keyboard reach the last card (${name})`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.goto(SEARCH);
    await acceptDisclaimer(page);
    const cards = page.locator('.route-card-radio');
    await expect(cards.first()).toBeVisible();
    expect(await cards.count()).toBeGreaterThan(5);
    await waitForAnimations(page);

    await assertSingleFareListScroller(page);

    // Keyboard: native PageDown on the focused first card scrolls the ONE
    // scroll region (the sidebar) to the bottom; no inner stack scroller.
    const firstCard = cards.first();
    await firstCard.focus();
    await page.keyboard.press('Home');
    for (let i = 0; i < 30; i++) {
      await page.keyboard.press('PageDown');
      const atBottom = await page.evaluate(() => {
        const s = document.querySelector('.sidebar-panel');
        return s ? s.scrollHeight - s.clientHeight - s.scrollTop <= 2 : false;
      });
      if (atBottom) {
        break;
      }
    }
    await page.waitForTimeout(150);
    await waitForAnimations(page);
    const keyboardMetrics = await assertLastCardFullyVisible(page);
    expect(keyboardMetrics.sidebarAtBottom).toBe(true);
    expect(await page.locator('.routes-cards-stack').evaluate((el) => el.scrollTop)).toBe(0);

    // Reset to the top, then wheel: the sidebar (the one scroll region) must
    // scroll to its end with the last card fully visible and clickable.
    await page.locator('.sidebar-panel').evaluate((el) => {
      el.scrollTop = 0;
    });
    const sidebar = /** @type {import('@playwright/test').Locator} */ (page.locator('.sidebar-panel'));
    const box = await sidebar.boundingBox();
    expect(box).not.toBeNull();
    if (box) {
      await page.mouse.move(box.x + box.width / 2, box.y + 60);
      for (let i = 0; i < 40; i++) {
        await page.mouse.wheel(0, 600);
      }
      await page.waitForTimeout(250);
    }
    const wheelMetrics = await assertLastCardFullyVisible(page);
    expect(wheelMetrics.sidebarAtBottom).toBe(true);
    expect(await page.locator('.routes-cards-stack').evaluate((el) => el.scrollTop)).toBe(0);

    // Last card is genuinely clickable (real hit target, no dispatchEvent).
    await cards.last().click();
    await expect(page.locator('.route-card').last()).toHaveClass(/active-route-card/);
    await expect(cards.last()).toHaveAttribute('aria-checked', 'true');

    // Keyboard selection (Home/End) works on the expanded card with the
    // single scroll region still the only vertical scroller.
    await page.keyboard.press('Home');
    await expect(cards.first()).toBeFocused();
    await page.keyboard.press('End');
    await expect(cards.last()).toBeFocused();
    await expect(cards.last()).toHaveAttribute('aria-checked', 'true');
    await assertSingleFareListScroller(page);
  });

  test(`disclaimer footer: compact, dismissible X, persists reload, View Details stays (${name})`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.goto('/');
    await acceptDisclaimer(page);

    const footer = page.locator('.disclaimer-footer');
    const dismiss = page.locator('#btn-dismiss-disclaimer');
    const reopen = page.locator('#btn-reopen-disclaimer');
    await expect(footer).toBeVisible();
    await expect(page.locator('.disclaimer-text')).toBeVisible();
    await expect(dismiss).toBeVisible();
    await expect(dismiss).toHaveAttribute('aria-label', 'Dismiss fare disclaimer');
    await expect(reopen).toHaveText('View Details');
    // PR-20 2.5.3: the name must contain the visible "View Details".
    await expect(reopen).toHaveAttribute('aria-label', 'View Details about fares and disclaimer');
    const dismissBox = await dismiss.boundingBox();
    expect(dismissBox).not.toBeNull();
    expect(dismissBox?.width ?? 0).toBeGreaterThanOrEqual(44);
    expect(dismissBox?.height ?? 0).toBeGreaterThanOrEqual(44);
    const footerBefore = await footer.boundingBox();
    expect(footerBefore?.height ?? 999).toBeLessThanOrEqual(72);

    // Focus-visible ring on X (keyboard modality).
    await page.keyboard.press('Tab');
    await dismiss.focus();
    const ring = await dismiss.evaluate((el) => {
      const cs = getComputedStyle(el);
      return { style: cs.outlineStyle, width: cs.outlineWidth, matches: el.matches(':focus-visible') };
    });
    expect(ring.matches).toBe(true);
    expect(ring.style).toBe('solid');
    expect(ring.width).toBe('2px');

    await dismiss.click();
    await expect(page.locator('.disclaimer-text')).toHaveCount(0);
    await expect(dismiss).toHaveCount(0);
    await expect(reopen).toBeVisible();
    await expect(reopen).toBeFocused();
    await expect(reopen).toHaveText('Fare info');
    await expect(reopen).toHaveAttribute('aria-label', 'Fare info and disclaimer details');
    const reopenBox = await reopen.boundingBox();
    expect(reopenBox?.width ?? 0).toBeGreaterThanOrEqual(44);
    expect(reopenBox?.height ?? 0).toBeGreaterThanOrEqual(44);
    const footerDismissed = await footer.boundingBox();
    expect(footerDismissed?.height ?? 999).toBeLessThanOrEqual(72);
    expect(await page.evaluate((key) => localStorage.getItem(key), DISMISSED_KEY)).toBe('true');

    // Persists across reload; modal stays closed (accepted earlier).
    await page.reload();
    await expect(page.locator('#start-node-select')).toBeVisible();
    await expect(page.locator('#btn-accept-disclaimer')).toBeHidden();
    await expect(page.locator('.disclaimer-text')).toHaveCount(0);
    await expect(page.locator('#btn-dismiss-disclaimer')).toHaveCount(0);
    await expect(reopen).toBeVisible();
    await expect(reopen).toHaveText('Fare info');
    await expect(reopen).toHaveAttribute('aria-label', 'Fare info and disclaimer details');

    // Disclaimer is not orphaned: View Details still opens the full modal.
    await reopen.click();
    await expect(page.locator('#btn-accept-disclaimer')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('#btn-accept-disclaimer')).toBeHidden();
  });
}

test('disclaimer footer: storage refusal hides in session, no crash, returns on reload', async ({ page }) => {
  await page.addInitScript((key) => {
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = function (k, v) {
      if (k === key) {
        throw new DOMException('QuotaExceededError', 'QuotaExceededError');
      }
      return original.call(this, k, v);
    };
  }, DISMISSED_KEY);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await acceptDisclaimer(page);
  await expect(page.locator('.disclaimer-text')).toBeVisible();
  await page.locator('#btn-dismiss-disclaimer').click();
  await expect(page.locator('.disclaimer-text')).toHaveCount(0);
  await expect(page.locator('#btn-reopen-disclaimer')).toBeVisible();

  await page.reload();
  await expect(page.locator('#start-node-select')).toBeVisible();
  await expect(page.locator('.disclaimer-text')).toBeVisible();
  await expect(page.locator('#btn-dismiss-disclaimer')).toBeVisible();
});
