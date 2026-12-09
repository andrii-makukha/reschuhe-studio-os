import { createHash } from 'node:crypto';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { german } from '../../src/localization/dictionaries/german';
import { russian } from '../../src/localization/dictionaries/russian';
import { accessOrigin, signIn } from '../support/access-browser';
import { customerFixture } from '../support/customer-browser';

const textScales = [100, 125, 150, 175, 200] as const;
const canonicalLogoSha256 = 'd7da3f0cc4b268c049a3695e1c3e759bbf2d46a9a8f482d0d92537ccf248d3a5';

async function setTextScale(page: Page, percent: number) {
  await page.evaluate(value => { document.documentElement.style.fontSize = `${value}%`; }, percent);
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
}

async function capture(page: Page, name: string, project: string) {
  const run = process.env.RS_BROWSER_RUN;
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
  await page.screenshot({
    path: `../05-Test-Reports/stage-06-brand-${name}-${project}${run ? `-${run}` : ''}.png`,
    fullPage: true,
    animations: 'disabled',
  });
}

function observeExternalRequests(page: Page) {
  const externalOrigins = new Set<string>();
  page.on('request', request => {
    const url = new URL(request.url());
    if (['http:', 'https:'].includes(url.protocol) && url.origin !== accessOrigin) externalOrigins.add(url.origin);
  });
  return externalOrigins;
}

async function expectBrandTextToFit(link: Locator) {
  const geometry = await link.evaluate(element => {
    const bounds = element.getBoundingClientRect();
    const labels = [...element.querySelectorAll('.brand-wordmark, .brand-product')].map(label => {
      const range = document.createRange();
      range.selectNodeContents(label);
      const rect = range.getBoundingClientRect();
      return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom };
    });
    const ancestors = [];
    for (let parent = element.parentElement; parent; parent = parent.parentElement) {
      const style = getComputedStyle(parent), rect = parent.getBoundingClientRect();
      if (style.overflowX !== 'visible') ancestors.push({ left: rect.left, right: rect.right });
    }
    return { link: { left: bounds.left, right: bounds.right, top: bounds.top, bottom: bounds.bottom }, labels, ancestors };
  });
  expect(geometry.labels).toHaveLength(2);
  for (const label of geometry.labels) {
    expect(label.left).toBeGreaterThanOrEqual(geometry.link.left - 1);
    expect(label.right).toBeLessThanOrEqual(geometry.link.right + 1);
    expect(label.top).toBeGreaterThanOrEqual(geometry.link.top - 1);
    expect(label.bottom).toBeLessThanOrEqual(geometry.link.bottom + 1);
    for (const ancestor of geometry.ancestors) {
      expect(label.left).toBeGreaterThanOrEqual(ancestor.left - 1);
      expect(label.right).toBeLessThanOrEqual(ancestor.right + 1);
    }
  }
}

async function expectTextRangesWithin(elements: Locator, boundarySelector: string) {
  const geometry = await elements.evaluateAll((nodes, selector) => nodes.map(element => {
    const boundary = element.closest(selector);
    if (!boundary) throw new Error('Missing text boundary');
    const box = boundary.getBoundingClientRect(), style = getComputedStyle(boundary);
    const range = document.createRange();
    range.selectNodeContents(element);
    return {
      boundary: {
        left: box.left + parseFloat(style.borderLeftWidth) + parseFloat(style.paddingLeft),
        right: box.right - parseFloat(style.borderRightWidth) - parseFloat(style.paddingRight),
        top: box.top + parseFloat(style.borderTopWidth) + parseFloat(style.paddingTop),
        bottom: box.bottom - parseFloat(style.borderBottomWidth) - parseFloat(style.paddingBottom),
      },
      lines: [...range.getClientRects()].filter(rect => rect.width > 0 && rect.height > 0).map(rect => ({ left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom })),
    };
  }), boundarySelector);
  expect(geometry.length).toBeGreaterThan(0);
  for (const element of geometry) {
    expect(element.lines.length).toBeGreaterThan(0);
    for (const line of element.lines) {
      expect(line.left).toBeGreaterThanOrEqual(element.boundary.left - 1);
      expect(line.right).toBeLessThanOrEqual(element.boundary.right + 1);
      expect(line.top).toBeGreaterThanOrEqual(element.boundary.top - 1);
      expect(line.bottom).toBeLessThanOrEqual(element.boundary.bottom + 1);
    }
  }
}

async function expectOriginalLogo(page: Page, container: Locator) {
  const logo = container.getByTestId('brand-logo');
  await expect(logo).toBeVisible();
  await expect.poll(() => logo.evaluate(element => element instanceof HTMLImageElement && element.complete && element.naturalWidth === 4096 && element.naturalHeight === 4096)).toBe(true);
  await expect(logo).toHaveAttribute('alt', '');
  const rendered = await logo.evaluate(element => {
    if (!(element instanceof HTMLImageElement)) throw new Error('Brand logo must be an image');
    const bounds = element.getBoundingClientRect();
    const ancestors = [];
    for (let parent = element.parentElement; parent; parent = parent.parentElement) {
      const rect = parent.getBoundingClientRect(), style = getComputedStyle(parent);
      if (style.overflowX !== 'visible' || style.overflowY !== 'visible') ancestors.push({ left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom, clipX: style.overflowX !== 'visible', clipY: style.overflowY !== 'visible' });
    }
    return { source: element.currentSrc, width: bounds.width, height: bounds.height, left: bounds.left, right: bounds.right, top: bounds.top, bottom: bounds.bottom, ancestors };
  });
  expect(rendered.source).toBe(accessOrigin + '/brand/reschuhe-rs.svg');
  expect(rendered.width).toBeGreaterThan(0);
  expect(rendered.width).toBeCloseTo(rendered.height, 1);
  for (const ancestor of rendered.ancestors) {
    if (ancestor.clipX) {
      expect(rendered.left).toBeGreaterThanOrEqual(ancestor.left - 1);
      expect(rendered.right).toBeLessThanOrEqual(ancestor.right + 1);
    }
    if (ancestor.clipY) {
      expect(rendered.top).toBeGreaterThanOrEqual(ancestor.top - 1);
      expect(rendered.bottom).toBeLessThanOrEqual(ancestor.bottom + 1);
    }
  }
  const response = await page.request.get(rendered.source);
  expect(response.status()).toBe(200);
  expect(response.headers()['content-type']).toContain('image/svg+xml');
  expect(createHash('sha256').update(await response.body()).digest('hex')).toBe(canonicalLogoSha256);
}

async function expectNoHorizontalOverflow(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
}

async function expectKeyboardReachable(control: Locator, page: Page) {
  await expect(control).toBeVisible();
  await expect(control).toBeEnabled();
  await control.focus();
  // macOS WebKit distinguishes field-only Tab traversal from Option-Tab.
  // Follow the platform shortcut without changing Safari/system preferences:
  // https://support.apple.com/guide/safari/keyboard-shortcuts-and-gestures-cpsh003/mac
  const macWebKit = process.platform === 'darwin' && page.context().browser()?.browserType().name() === 'webkit';
  await page.keyboard.press(macWebKit ? 'Alt+Tab' : 'Tab');
  await page.keyboard.press(macWebKit ? 'Alt+Shift+Tab' : 'Shift+Tab');
  await expect(control).toBeFocused();
  const state = await control.evaluate(element => {
    const rect = element.getBoundingClientRect(), style = getComputedStyle(element);
    const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
    const range = document.createRange();
    range.selectNodeContents(element);
    const text = range.getBoundingClientRect();
    return { focusVisible: element.matches(':focus-visible'), outlineVisible: style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) > 0, uncovered: hit !== null && element.contains(hit), withinViewport: rect.left >= -1 && rect.right <= innerWidth + 1 && rect.top >= -1 && rect.bottom <= innerHeight + 1, textFits: text.left >= rect.left - 1 && text.right <= rect.right + 1 };
  });
  expect(state).toEqual({ focusVisible: true, outlineVisible: true, uncovered: true, withinViewport: true, textFits: true });
}

async function chooseLocale(page: Page, locale: 'de' | 'ru') {
  if (locale === 'ru') await page.getByRole('button', { name: german.russianLanguage, exact: true }).click();
  await expect(page.locator('html')).toHaveAttribute('lang', locale);
}

for (const locale of ['de', 'ru'] as const) {
  const messages = locale === 'de' ? german : russian;
  test(`sidebar brand remains fully contained at intermediate text scales through200 in ${locale}`, async ({ page }, info) => {
    const externalOrigins = observeExternalRequests(page);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize({ width: 1100, height: 620 });
    await signIn(page, 'owner');
    await chooseLocale(page, locale);
    // F58: the rail is collapsed by default (mark only); the wordmark appears in the wide menu.
    await page.locator('.sidebar .rail-toggle').click();
    const brand = page.locator('.sidebar .brand-lockup'), wordmark = brand.locator('.brand-wordmark');
    await expect(wordmark).toBeVisible();
    await expect(wordmark).toHaveText(messages.wordmark);
    await setTextScale(page, 100);
    const baseFontSize = await wordmark.evaluate(element => parseFloat(getComputedStyle(element).fontSize));
    await capture(page, `sidebar-${locale}-text100`, info.project.name);
    // The initial old-code run captured the Stage06 defect before its fit assertion.
    await setTextScale(page, 200);
    await capture(page, `sidebar-${locale}-text200`, info.project.name);
    await expectBrandTextToFit(brand);
    for (const scale of textScales) {
      await setTextScale(page, scale);
      await expectBrandTextToFit(brand);
      await expectOriginalLogo(page, brand);
      expect(await wordmark.evaluate(element => parseFloat(getComputedStyle(element).fontSize))).toBeCloseTo(baseFontSize * scale / 100, 1);
      await expectNoHorizontalOverflow(page);
      await expectKeyboardReachable(page.getByRole('button', { name: messages.germanLanguage, exact: true }), page);
      await expectKeyboardReachable(page.getByRole('button', { name: messages.russianLanguage, exact: true }), page);
      await expectKeyboardReachable(page.getByRole('button', { name: messages.accessSignOut, exact: true }), page);
    }
    expect([...externalOrigins]).toEqual([]);
  });

  test(`collapsed navigation keeps its canonical mark, controls and Escape focus through text200 in ${locale}`, async ({ page }, info) => {
    const externalOrigins = observeExternalRequests(page);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize({ width: 768, height: 620 });
    await signIn(page, 'owner');
    await chooseLocale(page, locale);
    const compact = page.locator('.compact-brand'), trigger = page.getByRole('button', { name: messages.openNavigation, exact: true });
    await expect(page.locator('.sidebar')).toBeHidden();
    await expect(compact).toHaveAccessibleName(messages.applicationName);
    for (const scale of textScales) {
      await setTextScale(page, scale);
      await expectOriginalLogo(page, compact);
      await expectNoHorizontalOverflow(page);
      await expectKeyboardReachable(page.getByRole('button', { name: messages.germanLanguage, exact: true }), page);
      await expectKeyboardReachable(page.getByRole('button', { name: messages.russianLanguage, exact: true }), page);
      await expectKeyboardReachable(page.getByRole('button', { name: messages.accessSignOut, exact: true }), page);
      await trigger.focus();
      await trigger.press('Enter');
      const menu = page.getByRole('dialog', { name: messages.navigationLabel, exact: true });
      await expect(menu).toBeVisible();
      await expect(menu.getByRole('navigation', { name: messages.navigationLabel, exact: true })).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(menu).toBeHidden();
      await expect(trigger).toBeFocused();
    }
    await capture(page, `compact-${locale}-text200`, info.project.name);
    expect([...externalOrigins]).toEqual([]);
  });

  test(`login brand and language stay readable through text200 in a narrow short window in ${locale}`, async ({ page }, info) => {
    const externalOrigins = observeExternalRequests(page);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize({ width: 320, height: 620 });
    await page.goto('/login');
    await expect(page.getByRole('heading', { name: german.accessLoginTitle, exact: true })).toBeVisible();
    await chooseLocale(page, locale);
    const brand = page.locator('.access-topbar .brand-lockup');
    await expect(brand).toHaveAccessibleName(messages.applicationName);
    const login = page.getByLabel(messages.accessLogin, { exact: true });
    await login.fill('TEST brand layout');
    for (const scale of textScales) {
      await setTextScale(page, scale);
      await expectBrandTextToFit(brand);
      await expectOriginalLogo(page, brand);
      await expectTextRangesWithin(page.locator('.access-card > .eyebrow'), '.access-card');
      await expectNoHorizontalOverflow(page);
      await expectKeyboardReachable(page.getByRole('button', { name: messages.germanLanguage, exact: true }), page);
      await expectKeyboardReachable(page.getByRole('button', { name: messages.russianLanguage, exact: true }), page);
      await expectKeyboardReachable(page.getByRole('button', { name: messages.accessSignIn, exact: true }), page);
      await expect(login).toHaveValue('TEST brand layout');
      await expect(page.getByLabel(messages.accessPassword, { exact: true })).toHaveValue('');
    }
    await capture(page, `login-${locale}-text200`, info.project.name);
    expect([...externalOrigins]).toEqual([]);
  });

  test(`saved order and expanded intake labels fit beside the brand at text200 in ${locale}`, async ({ page }, info) => {
    const externalOrigins = observeExternalRequests(page);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize({ width: 1100, height: 620 });
    await signIn(page, 'owner');
    await chooseLocale(page, locale);
    const customer = await customerFixture(page, 'B2C', `TEST brand order geometry ${locale}`);
    await page.goto(`/customers/${customer.accountId}`);
    await page.getByTestId('order-create').click();
    await expect(page.getByTestId('order-record')).toBeVisible();
    await page.getByTestId('order-item-add').focus();
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('order-editor')).toBeVisible();
    await page.getByTestId('shoe-manual').locator('summary').click();await page.getByTestId('order-field-category').fill('TEST keyboard');
    await page.getByTestId('order-field-description').fill('TEST accessible');
    await setTextScale(page, 200);
    await page.getByTestId('order-item-save').click();
    await expect(page.getByTestId('order-editor')).toHaveCount(0);
    await expect(page.getByTestId('order-review')).toBeEnabled();
    await expectNoHorizontalOverflow(page);
    await expectTextRangesWithin(page.getByTestId('order-record').locator('.order-quantity-summary dt'), 'div');
    const item = page.getByTestId('order-item');
    await expect(item).toHaveCount(1);
    await item.locator('details > summary').click();
    await expect(item.locator('details')).toHaveAttribute('open', '');
    await expect(item.getByText(messages.orderIdentifyingMarks, { exact: true })).toBeVisible();
    await expectTextRangesWithin(item.locator('.metadata-grid dt'), 'div');
    await expectNoHorizontalOverflow(page);
    await expectOriginalLogo(page, page.locator('.sidebar .brand-lockup'));
    // F58: the wordmark is part of the wide menu; it must still fit there at text200.
    await page.locator('.sidebar .rail-toggle').click();
    await expectBrandTextToFit(page.locator('.sidebar .brand-lockup'));
    await expectNoHorizontalOverflow(page);
    await capture(page, `order-${locale}-text200`, info.project.name);
    expect([...externalOrigins]).toEqual([]);
  });
}
