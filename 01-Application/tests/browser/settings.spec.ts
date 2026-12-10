import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { german as de } from '../../src/localization/dictionaries/german';
import { russian as ru } from '../../src/localization/dictionaries/russian';
import { accessOrigin, sessionState, signIn } from '../support/access-browser';

// F73 / schema 40 (owner approval 10.12.2026): "Settings" in tabs, studio rules and "My view". Synthetic TEST accounts only.
test.use({ actionTimeout: 10_000, navigationTimeout: 15_000 });
const fill = (text: string, values: Record<string, string | number>) => text.replace(/\{(\w+)\}/g, (_, name: string) => String(values[name]));
const idle = (page: Page) => page.getByTestId('setting-security.idle-minutes');
async function settingsCommand(page: Page, body: Record<string, unknown>) {
  const state = await sessionState(page.request);
  return page.request.post(`${accessOrigin}/api/settings`, { headers: { Origin: accessOrigin, 'X-CSRF-Token': state.session!.csrfToken }, data: body });
}
async function accessible(page: Page) {
  for (const theme of ['light', 'dark'] as const) {
    await page.evaluate(value => { document.documentElement.dataset.theme = value; }, theme);
    const result = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
    expect(result.violations.map(v => theme + ' ' + v.id + ' ' + v.nodes.map(n => n.target.join(' ')).join(', '))).toEqual([]);
  }
}
async function resetView(page: Page) {
  const { session } = await sessionState(page.request);
  if (session && (session.preferences.theme !== 'light' || session.preferences.menu !== 'collapsed'))
    expect((await settingsCommand(page, { action: 'preferences', theme: 'light', menu: 'collapsed', expectedVersion: session.preferences.version, commandId: randomUUID() })).status()).toBe(200);
}

test('Management changes a studio rule: limits, saved value with author, history, reset and a conflict', async ({ page }, info) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await signIn(page, 'management');
  await page.goto('/settings?tab=rules');
  await expect(page.getByRole('tab', { name: de.settingsTabRules, exact: true })).toHaveAttribute('aria-selected', 'true');
  const row = idle(page), input = row.getByRole('spinbutton', { name: de.settingIdleLabel });
  await expect(row).toHaveAttribute('data-source', 'default');
  await expect(row).toContainText(fill(de.settingAllowed, { min: 1, max: 15 }));
  await expect(row).toContainText(de.settingNeverChanged);
  await page.screenshot({ path: info.outputPath('f73-rules-before-de.png'), fullPage: true });

  await input.fill('20');
  await row.getByRole('button', { name: de.settingSave, exact: true }).click();
  await expect(row.getByRole('alert')).toHaveText(fill(de.settingRangeError, { min: 1, max: 15 }));
  await expect(input).toHaveAttribute('aria-invalid', 'true');

  await input.fill('10');
  await row.getByRole('button', { name: de.settingSave, exact: true }).click();
  await expect(page.getByTestId('toast').filter({ hasText: de.settingSaved })).toBeVisible();
  await expect(row).toHaveAttribute('data-source', 'studio');
  await expect(row).toContainText('TEST management');
  await row.getByText(fill(de.settingHistory, { n: 1 })).click();
  await expect(row.locator('.setting-history li')).toHaveCount(1);
  await page.screenshot({ path: info.outputPath('f73-rules-after-de.png'), fullPage: true });

  // Someone else saves meanwhile: this page keeps its input and says so instead of overwriting.
  const { session } = await sessionState(page.request);
  expect(session).not.toBeNull();
  expect((await settingsCommand(page, { action: 'change', key: 'security.idle-minutes', value: 12, expectedVersion: 1, commandId: randomUUID() })).status()).toBe(200);
  await input.fill('8');
  await row.getByRole('button', { name: de.settingSave, exact: true }).click();
  await expect(row.getByRole('alert').filter({ hasText: de.stateConflictTitle })).toBeVisible();
  await row.getByRole('button', { name: de.stateRefresh }).click();
  await expect(input).toHaveValue('12');

  await row.getByRole('button', { name: de.settingReset, exact: true }).click();
  await expect(row).toHaveAttribute('data-source', 'default');
  await expect(input).toHaveValue('15');
  await row.getByText(fill(de.settingHistory, { n: 3 })).click();
  await expect(row.locator('.setting-history li').first()).toContainText(de.settingHistoryReset);
  await accessible(page);
});

test('Admin sees the rules without changing them; Reception has no rules tab but its own view', async ({ page }) => {
  await signIn(page, 'admin');
  await page.goto('/settings?tab=rules');
  const row = idle(page);
  await expect(row).toContainText(de.settingReadOnly);
  await expect(row.getByRole('spinbutton')).toBeDisabled();
  await expect(page.getByRole('button', { name: de.settingSave, exact: true })).toHaveCount(0);
  expect((await settingsCommand(page, { action: 'change', key: 'security.idle-minutes', value: 5, expectedVersion: 0, commandId: randomUUID() })).status()).toBe(403);

  await signIn(page, 'reception');
  await page.goto('/settings?tab=rules');
  await expect(page.getByRole('tab', { name: de.settingsTabRules })).toHaveCount(0);
  await expect(page.getByRole('tab', { selected: true })).not.toHaveText(de.settingsTabRules);
  expect((await settingsCommand(page, { action: 'view' })).status()).toBe(403);
  await page.getByRole('tab', { name: de.settingsTabMyView, exact: true }).click();
  await expect(page.getByTestId('my-view')).toBeVisible();
});

test('My view: the theme is on the first paint, the menu opens as chosen and the language follows the person', async ({ page }, info) => {
  test.setTimeout(90_000);
  await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: 'dark' });
  await signIn(page, 'reception');
  try {
    await page.goto('/settings?tab=my-view');
    const view = page.getByTestId('my-view');
    await view.getByTestId('my-view-theme').getByRole('radio', { name: de.themeDark, exact: true }).check();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await expect(view.getByTestId('my-view-theme').getByRole('radio', { name: de.themeDark })).toBeChecked();
    // The server already writes the theme into the page, so a reload never shows light first.
    expect(await (await page.request.get('/settings?tab=my-view')).text()).toContain('data-theme="dark"');
    await page.screenshot({ path: info.outputPath('f73-my-view-dark-de.png'), fullPage: true });

    await view.getByTestId('my-view-theme').getByRole('radio', { name: de.themeSystem, exact: true }).check();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'system');
    const ink = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    const systemDark = await ink();
    await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
    expect(await ink()).toBe(systemDark);
    await page.evaluate(() => { document.documentElement.dataset.theme = 'system'; });

    await view.getByTestId('my-view-menu').getByRole('radio', { name: de.menuWide, exact: true }).check();
    await expect(page.getByTestId('toast').filter({ hasText: de.settingSaved })).toBeVisible();
    await page.reload();
    await expect(page.getByTestId('app-shell')).toHaveAttribute('data-rail', 'wide');
    expect(Math.round((await page.locator('.sidebar').boundingBox())!.width)).toBe(232);

    await page.getByTestId('my-view-locale').getByRole('radio', { name: 'Русский', exact: true }).check();
    await expect(page.getByRole('tab', { name: ru.settingsTabMyView, exact: true })).toBeVisible();
    await signIn(page, 'reception', { resetLocale: false, navigate: false });
    await page.goto('/settings?tab=my-view');
    await expect(page.getByRole('heading', { name: ru.myViewTitle, exact: true })).toBeVisible();
    await accessible(page);
    await page.screenshot({ path: info.outputPath('f73-my-view-system-ru.png'), fullPage: true });
    await page.getByTestId('my-view-locale').getByRole('radio', { name: 'Deutsch', exact: true }).check();
    await expect(page.getByRole('heading', { name: de.myViewTitle, exact: true })).toBeVisible();
  } finally { await resetView(page); }
});

test('the tabs work by keyboard, keep the address and fit at 200 % text', async ({ page }) => {
  await signIn(page, 'owner');
  await page.goto('/settings');
  const tabs = page.getByRole('tablist', { name: de.settingsTabsLabel });
  const first = tabs.getByRole('tab').first();
  await expect(first).toHaveAttribute('aria-selected', 'true');
  await first.focus();
  await page.keyboard.press('ArrowRight');
  const second = tabs.getByRole('tab').nth(1);
  await expect(second).toBeFocused();
  await expect(second).toHaveAttribute('aria-selected', 'true');
  await expect(page).toHaveURL(new RegExp(`tab=${await second.getAttribute('data-tab')}`));
  await page.keyboard.press('End');
  await expect(tabs.getByRole('tab', { name: de.settingsTabMyView, exact: true })).toBeFocused();
  await page.keyboard.press('Home');
  await expect(first).toBeFocused();
  await expect(page).toHaveURL(new RegExp(`tab=${await first.getAttribute('data-tab')}`));
  await page.goto('/settings?tab=rules');
  await page.evaluate(() => { document.documentElement.style.fontSize = '200%'; });
  await expect(idle(page)).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.goto('/settings?tab=unknown');
  await expect(first).toHaveAttribute('aria-selected', 'true');
});
