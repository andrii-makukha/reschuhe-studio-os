import { dayText } from '../../src/day-summary/text';
import { signIn } from '../support/access-browser';
import { chromium, expect, test } from '@playwright/test';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { execFileSync } from 'node:child_process';
import { german } from '../../src/localization/dictionaries/german';
import { russian } from '../../src/localization/dictionaries/russian';

test.beforeEach(async ({ page }) => { await signIn(page,'owner'); });

test('DE → RU → DE, persistence after browser page reopening, semantic language and keyboard', async ({ page, context }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1, name: dayText.de.title, exact: true })).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('lang', 'de');
  await expect(page.getByRole('main')).toHaveCount(1);
  const skipLink = page.getByRole('link', { name: german.skipToContent, exact: true });
  await skipLink.focus();
  await skipLink.press('Enter');
  await expect(page.getByRole('main')).toBeFocused();
  const russianButton = page.getByRole('button', { name: 'Русский', exact: true });
  await russianButton.focus();
  await expect(russianButton).toBeFocused();
  expect(await russianButton.evaluate(button => {
    const style = getComputedStyle(button);
    return style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) >= 2;
  })).toBe(true);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { level: 1, name: dayText.ru.title, exact: true })).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('lang', 'ru');
  await expect(page.getByRole('button', { name: 'Русский', exact: true })).toHaveAttribute('aria-pressed', 'true');
  expect(await page.evaluate(() => Object.keys(localStorage).every(key => key === 'reschuhe-studio-os.locale'))).toBe(true);
  await page.close();
  const reopened = await context.newPage();
  await reopened.goto('/');
  await expect(reopened.getByRole('heading', { level: 1, name: dayText.ru.title, exact: true })).toBeVisible();
  await reopened.reload();
  await expect(reopened.locator('html')).toHaveAttribute('lang', 'ru');
  await reopened.getByRole('button', { name: 'Deutsch', exact: true }).click();
  await expect(reopened.getByRole('heading', { level: 1, name: dayText.de.title, exact: true })).toBeVisible();
});

test('works when browser storage is denied', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'localStorage', { get() { throw new DOMException('Blocked', 'SecurityError'); } });
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Русский', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: dayText.ru.title, exact: true })).toBeVisible();
});

test('installed interface uses loopback only with all external network requests blocked', async ({ context }) => {
  const page = await context.newPage();
  const external: string[] = [];
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await context.route(url => url.hostname !== '127.0.0.1', route => {
    external.push(new URL(route.request().url()).origin);
    return route.abort();
  });
  await page.goto('/');
  await page.waitForLoadState('networkidle');
  await page.getByRole('button', { name: 'Русский', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: dayText.ru.title, exact: true })).toBeVisible();
  const navigation = page.getByRole('navigation', {name: russian.navigationLabel, exact: true});
  for (const path of ['/customers', '/organizations', '/orders', '/processing', '/finance', '/invoices', '/communication', '/settings']) {
    const link = navigation.locator(`a[href="${path}"]`);
    await link.click();
    await expect(page).toHaveURL(url => url.pathname === path);
    await expect(link).toHaveAttribute('aria-current', 'page');
    await expect(page.getByRole('main')).toHaveCount(1);
    if (path === '/finance') await expect(page.getByText('Распределение накладных расходов', {exact: true})).toBeVisible();
    await page.waitForLoadState('networkidle');
  }
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('lang', 'ru');
  await page.waitForLoadState('networkidle');
  expect(external).toEqual([]);
  expect(errors).toEqual([]);
  expect(await page.evaluate(async () => {
    await document.fonts.ready;
    const firstFamily = getComputedStyle(document.body).fontFamily.split(',')[0]?.trim().replace(/["']/g, '');
    return Array.from(document.fonts).some(face => face.status === 'loaded' && /onest/i.test(face.family) && face.family.replace(/["']/g, '') === firstFamily);
  })).toBe(true);
});

test('production binds only IPv4 loopback, returns security headers and rejects hostile Host / Origin', async ({ page }) => {
  const request=page.request;
  const sockets = execFileSync('/usr/sbin/lsof', ['-nP', '-iTCP:4318', '-sTCP:LISTEN'], { encoding: 'utf8' });
  expect(sockets).toContain('127.0.0.1:4318');
  expect(sockets).not.toContain('*:4318');
  const response = await request.get('/');
  expect(response.status()).toBe(200);
  expect(response.headers()['x-content-type-options']).toBe('nosniff');
  expect(response.headers()['content-security-policy']).toContain("frame-ancestors 'none'");
  expect(response.headers()['x-powered-by']).toBeUndefined();
  expect((await request.get('/', { headers: { Host: 'evil.example' } })).status()).toBe(403);
  expect((await request.get('/', { headers: { Origin: 'https://evil.example' } })).status()).toBe(403);
  expect((await request.get('/02-Studio-Data/Database/studio.sqlite')).status()).toBe(404);
});

test('DE and RU responsive layout, reduced motion, contrast and basic accessibility', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  for (const locale of ['de', 'ru']) {
    await page.getByRole('button', { name: locale === 'ru' ? 'Русский' : 'Deutsch', exact: true }).click();
    for (const [width, height] of [[390, 844], [768, 1024], [1512, 982], [1366, 768], [1440, 560]] as const) {
      await page.setViewportSize({ width, height });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      const audit = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
      expect(audit.violations).toEqual([]);
      if (width === 390 || width === 1512) {
        await page.screenshot({ path: `../05-Test-Reports/stage-06-regression-${process.env.RS_BROWSER_PROJECT ?? "browser"}-${width === 390 ? 'mobile' : 'desktop'}-${locale}${process.env.RS_BROWSER_RUN ? `-${process.env.RS_BROWSER_RUN}` : ''}.png`, fullPage: true });
      }
    }
  }
});


test('language preference survives a complete browser process restart', async () => {
  const scratch = path.resolve('.test-work');
  mkdirSync(scratch, { recursive: true });
  const profile = mkdtempSync(path.join(scratch, 'browser-profile-'));
  let context = await chromium.launchPersistentContext(profile, { headless: true });
  try {
    let page = await context.newPage();
    await signIn(page);
    await page.getByRole('button', { name: 'Русский', exact: true }).click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'ru');
    await context.close();
    context = await chromium.launchPersistentContext(profile, { headless: true });
    page = await context.newPage();
    await page.goto('http://127.0.0.1:4318');
    await expect(page.getByRole('heading', { level: 1, name: dayText.ru.title, exact: true })).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('lang', 'ru');
  } finally {
    await context.close();
    rmSync(profile, { recursive: true, force: true });
  }
});
