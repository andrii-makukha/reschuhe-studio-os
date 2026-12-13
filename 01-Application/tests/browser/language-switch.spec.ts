import { expect, test, type Page } from '@playwright/test';
import { german as de } from '../../src/localization/dictionaries/german';
import { russian as ru } from '../../src/localization/dictionaries/russian';
import { signIn } from '../support/access-browser';

/**
 * T-005 (owner 13.12.2026): in WebKit the language switch sometimes seemed not to apply. The studio app runs on WebKit.
 * A click on a language button as soon as a page opens, with no wait, must always switch the whole screen; each click
 * is checked twice: did it reach the server (profile request), and did the screen change.
 */
const button = (page: Page, locale: 'de' | 'ru') => page.locator('.language-selector button[lang="' + locale + '"]');
const pages = ['/operations', '/intake', '/customers', '/orders', '/shifts', '/settings'];

test('a language click right after a page opens always applies, also after a client navigation', async ({ page }) => {
  test.setTimeout(240_000);
  page.setDefaultTimeout(10_000);
  await signIn(page, 'reception');
  const profile: string[] = [];
  page.on('request', request => { if (request.method() === 'POST' && request.url().endsWith('/api/staff-access/profile')) profile.push(request.postDataJSON().locale as string); });
  for (let round = 0; round < 30; round++) {
    const target = 'ru', path = pages[round % pages.length]!;
    const sent = profile.length;
    // A full page load: the click comes before or during hydration (the T-003 window).
    await page.goto(path, { waitUntil: 'commit' });
    await button(page, target).click();
    await expect(page.locator('html'), `round ${round} ${path}: language applied`).toHaveAttribute('lang', target);
    await expect(button(page, target)).toHaveAttribute('aria-pressed', 'true');
    await expect(page).toHaveTitle(ru.browserTitle);
    expect(profile.slice(sent), `round ${round} ${path}: one profile request for the click`).toEqual([target]);
    // Each round starts in German and switches to Russian, then back after a client navigation.
    // A client navigation inside the app, then the language back at once.
    const back = 'de';
    await page.locator('.sidebar nav a[href="/orders"]').click();
    await button(page, back).click();
    await expect(page.locator('html'), `round ${round} after navigation: language applied`).toHaveAttribute('lang', back);
    await expect(page.locator('main h1')).toHaveText(de.navOrders);
  }
});
