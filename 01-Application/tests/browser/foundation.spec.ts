import { chromium, expect, test } from '@playwright/test';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { execFileSync } from 'node:child_process';

test('DE → RU → DE, persistence after browser page reopening, semantic language and keyboard', async ({ page, context }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Interne Studioverwaltung', exact: true })).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('lang', 'de');
  await expect(page.getByText('System bereit', { exact: true })).toBeVisible();
  await page.keyboard.press('Tab');
  await expect(page.locator('.skip-link')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: 'Deutsch', exact: true })).toBeFocused();
  await page.keyboard.press('Tab');
  const russianButton = page.getByRole('button', { name: 'Русский', exact: true });
  await expect(russianButton).toBeFocused();
  expect(await russianButton.evaluate(button => {
    const style = getComputedStyle(button);
    return style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) >= 2;
  })).toBe(true);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Внутренняя система управления студией', exact: true })).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('lang', 'ru');
  await expect(page.getByRole('button', { name: 'Русский', exact: true })).toHaveAttribute('aria-pressed', 'true');
  expect(await page.evaluate(() => Object.keys(localStorage))).toEqual(['reschuhe-studio-os.locale']);
  await page.close();
  const reopened = await context.newPage();
  await reopened.goto('/');
  await expect(reopened.getByRole('heading', { name: 'Внутренняя система управления студией', exact: true })).toBeVisible();
  await reopened.reload();
  await expect(reopened.locator('html')).toHaveAttribute('lang', 'ru');
  await reopened.getByRole('button', { name: 'Deutsch', exact: true }).click();
  await expect(reopened.getByRole('heading', { name: 'Interne Studioverwaltung', exact: true })).toBeVisible();
});

test('works when browser storage is denied', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'localStorage', { get() { throw new DOMException('Blocked', 'SecurityError'); } });
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Русский', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Внутренняя система управления студией', exact: true })).toBeVisible();
});

test('installed interface uses loopback only with all external network requests blocked', async ({ page }) => {
  const external: string[] = [];
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.hostname !== '127.0.0.1') { external.push(url.origin); return route.abort(); }
    return route.continue();
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Русский', exact: true }).click();
  await expect(page.getByText('Система готова', { exact: true })).toBeVisible();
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

test('production binds only IPv4 loopback, returns security headers and rejects hostile Host / Origin', async ({ request }) => {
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
    for (const width of [390, 768, 1512]) {
      await page.setViewportSize({ width, height: 982 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      const audit = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
      expect(audit.violations).toEqual([]);
    }
    await page.screenshot({ path: `../05-Test-Reports/interface-${locale}.png`, fullPage: true });
  }
});


test('language preference survives a complete browser process restart', async () => {
  const scratch = path.resolve('.test-work');
  mkdirSync(scratch, { recursive: true });
  const profile = mkdtempSync(path.join(scratch, 'browser-profile-'));
  let context = await chromium.launchPersistentContext(profile, { headless: true });
  try {
    let page = await context.newPage();
    await page.goto('http://127.0.0.1:4318');
    await page.getByRole('button', { name: 'Русский', exact: true }).click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'ru');
    await context.close();
    context = await chromium.launchPersistentContext(profile, { headless: true });
    page = await context.newPage();
    await page.goto('http://127.0.0.1:4318');
    await expect(page.getByRole('heading', { name: 'Внутренняя система управления студией', exact: true })).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('lang', 'ru');
  } finally {
    await context.close();
    rmSync(profile, { recursive: true, force: true });
  }
});
