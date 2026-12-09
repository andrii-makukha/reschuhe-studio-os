import AxeBuilder from '@axe-core/playwright';
import { writeFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { signIn } from '../support/access-browser';

// F57 step 1: light is the only theme in use until F73; dark is selected by the attribute and checked here.
const screens = ['/operations', '/orders', '/customers', '/processing', '/inventory', '/invoices', '/invoices/register', '/finance', '/reports',
  '/communication', '/shifts', '/shifts/timesheet', '/settings', '/settings/services'] as const;
const views = [['/operations', 'Schichtplan'], ['/operations', 'Marge'], ['/operations', 'Qualität'], ['/operations', 'System']] as const;

async function theme(page: Page, value: 'light' | 'dark') {
  await page.evaluate(t => { document.documentElement.dataset.theme = t; }, value);
}
async function contrast(page: Page) {
  const result = await new AxeBuilder({ page }).withRules(['color-contrast']).analyze();
  return result.violations.flatMap(v => v.nodes.map(n => ({ target: n.target.join(' '), summary: n.any[0]?.message ?? n.failureSummary ?? '' })));
}

test('the application starts in the light theme and the document never stores a theme choice', async ({ page }) => {
  await page.goto('/login');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  expect(await page.evaluate(() => Object.keys(localStorage).filter(key => /theme/i.test(key)))).toEqual([]);
  const colours = await page.evaluate(() => ['--rs-os-color-background', '--rs-os-color-text', '--rs-os-color-rail']
    .map(name => getComputedStyle(document.documentElement).getPropertyValue(name).trim()));
  expect(colours).toEqual(['#f6f5ef', '#171c1a', '#064e3b']);
  await theme(page, 'dark');
  const dark = await page.evaluate(() => ['--rs-os-color-background', '--rs-os-paper', '--rs-os-paper-text']
    .map(name => getComputedStyle(document.documentElement).getPropertyValue(name).trim()));
  // The letter preview and the pickup tag (mail.css, pickup.css) use the paper tokens, which do not change with the theme.
  expect(dark).toEqual(['#0e231c', '#fff', '#171c1a']);
});

test('text and graphics keep their contrast on every main screen in both themes', async ({ page }, info) => {
  test.setTimeout(420_000);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const failures: Record<string, { target: string; summary: string }[]> = {};
  for (const value of ['light', 'dark'] as const) {
    await page.goto('/login'); await theme(page, value);
    failures[value + ' /login'] = await contrast(page);
  }
  await signIn(page, 'owner');
  for (const value of ['light', 'dark'] as const) {
    for (const screen of screens) {
      await page.goto(screen); await page.waitForLoadState('networkidle'); await theme(page, value);
      failures[value + ' ' + screen] = await contrast(page);
    }
    for (const [screen, tab] of views) {
      await page.goto(screen); await theme(page, value);
      await page.getByRole('button', { name: tab, exact: true }).click(); await page.waitForLoadState('networkidle');
      failures[value + ' ' + screen + ' · ' + tab] = await contrast(page);
    }
  }
  await writeFile(info.outputPath('contrast.json'), JSON.stringify(failures, null, 1));
  expect(Object.fromEntries(Object.entries(failures).filter(([, list]) => list.length))).toEqual({});
});
