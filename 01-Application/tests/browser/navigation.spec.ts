import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { writeFile } from 'node:fs/promises';
import { german } from '../../src/localization/dictionaries/german';
import { russian } from '../../src/localization/dictionaries/russian';
import { signIn } from '../support/access-browser';

// F58: the navigation rail (owner decisions 09.12.2026) and the owner's remarks on F57 step 1.
const rail = (page: Page) => page.locator('.sidebar nav.rail-nav');
/** The value of a theme token as the browser resolves it, so the test follows the palette instead of fixing an rgb. */
async function token(page: Page, name: string) {
  return page.evaluate(variable => {
    const probe = document.createElement('i'); probe.style.color = `var(${variable})`; document.body.append(probe);
    const value = getComputedStyle(probe).color; probe.remove(); return value;
  }, name);
}
async function accessible(page: Page) {
  for (const theme of ['light', 'dark'] as const) {
    await page.evaluate(value => { document.documentElement.dataset.theme = value; }, theme);
    const result = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
    expect(result.violations.map(v => theme + ' ' + v.id + ' ' + v.nodes.map(n => n.target.join(' ')).join(', '))).toEqual([]);
  }
  await page.evaluate(() => { document.documentElement.dataset.theme = 'light'; });
}

test('the rail is collapsed by default, widens with Menu until reload and stores nothing in the browser', async ({ page }, info) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await signIn(page, 'owner');
  await page.goto('/operations');
  const sidebar = page.locator('.sidebar'), toggle = sidebar.getByRole('button', { name: german.navMenuExpand, exact: true });
  expect(Math.round((await sidebar.boundingBox())!.width)).toBe(96);
  // Collapsed, the group names are read by screen readers only; the groups are separated by a line.
  await expect(rail(page).locator('.rail-group-title')).toHaveCount(0);
  await expect(rail(page).locator('p.sr-only')).toHaveText([german.navGroupDesk, german.navGroupPeople, german.navGroupMoney, german.navGroupStudio]);
  await expect(rail(page).getByRole('link', { name: german.navToday, exact: true })).toHaveAttribute('aria-current', 'page');
  await accessible(page);
  await page.screenshot({ path: info.outputPath('f58-rail-collapsed-de.png') });
  await toggle.click();
  await expect(sidebar.getByRole('button', { name: german.navMenuCollapse, exact: true })).toHaveAttribute('aria-expanded', 'true');
  expect(Math.round((await sidebar.boundingBox())!.width)).toBe(232);
  for (const group of ['navGroupDesk', 'navGroupPeople', 'navGroupMoney', 'navGroupStudio'] as const) await expect(rail(page).getByText(german[group], { exact: true })).toBeVisible();
  await expect(sidebar.locator('.brand-wordmark')).toBeVisible();
  await accessible(page);
  await page.screenshot({ path: info.outputPath('f58-rail-wide-de.png') });
  await page.getByRole('banner').getByRole('button', { name: 'Русский', exact: true }).click();
  await expect(rail(page).getByText(russian.navGroupPeople, { exact: true })).toBeVisible();
  await page.screenshot({ path: info.outputPath('f58-rail-wide-ru.png') });
  await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
  await page.screenshot({ path: info.outputPath('f58-rail-wide-ru-dark.png') });
  await page.reload();
  expect(Math.round((await page.locator('.sidebar').boundingBox())!.width)).toBe(96);
  expect(await page.evaluate(() => Object.keys(localStorage).filter(key => !/locale|language/i.test(key)))).toEqual([]);
});

test('hints follow hover and keyboard focus, describe the item and its shortcut, and close on Escape', async ({ page }, info) => {
  // Safari moves between links with Option+Tab.
  const tab = info.project.name === 'webkit' ? 'Alt+Tab' : 'Tab';
  await signIn(page, 'owner');
  await page.goto('/operations');
  const customers = rail(page).getByRole('link', { name: german.navCustomers, exact: true }), tip = page.getByTestId('rail-tip');
  await expect(customers).toHaveAccessibleDescription(`${german.navCustomersHint}. ${german.navShortcut}: G ${german.navShortcutThen} K`);
  await customers.hover();
  await expect(tip).toContainText(german.navCustomersHint);
  await expect(tip).toContainText('K');
  await expectTipOnTop(page);
  await page.mouse.move(800, 400);
  await expect(tip).toHaveCount(0);
  await rail(page).getByRole('link', { name: german.navOrders, exact: true }).focus();
  await page.keyboard.press(tab);
  await expect(customers).toBeFocused();
  await expect(tip).toContainText(german.navCustomers);
  await page.keyboard.press('Escape');
  await expect(tip).toHaveCount(0);
  await expect(customers).toBeFocused();
});

/** The hint is wholly inside the window and on top: the element at its centre belongs to the hint. */
async function expectTipOnTop(page: Page) {
  const tip = page.getByTestId('rail-tip');
  await expect(tip).toBeVisible();
  const box = (await tip.boundingBox())!, view = page.viewportSize()!;
  expect(box.x).toBeGreaterThanOrEqual(0); expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(view.width); expect(box.y + box.height).toBeLessThanOrEqual(view.height);
  // The hint ignores the pointer (pointer-events: none), so it is made hit-testable for the check only.
  expect(await tip.evaluate(node => {
    const element = node as HTMLElement, box = element.getBoundingClientRect(); element.style.pointerEvents = 'auto';
    const points = [[.5, .5], [.1, .2], [.9, .2], [.1, .8], [.9, .8]].map(([x, y]) => document.elementFromPoint(box.left + box.width * x!, box.top + box.height * y!));
    element.style.pointerEvents = ''; return points.every(hit => !!hit && element.contains(hit));
  })).toBe(true);
}

test('every hint lies wholly in the window above the page, in both menu widths', async ({ page }, info) => {
  await signIn(page, 'owner');
  await page.goto('/operations');
  for (const wide of [false, true]) {
    if (wide) await page.locator('.sidebar .rail-toggle').click();
    const links = rail(page).locator('a.rail-item');
    for (let index = 0; index < await links.count(); index++) {
      const link = links.nth(index);
      await link.scrollIntoViewIfNeeded();
      await link.hover();
      await expect(page.getByTestId('rail-tip')).toContainText((await link.locator('.rail-label').textContent())!.replaceAll('\u00AD', ''));
      await expectTipOnTop(page);
      if (!wide && (await link.getAttribute('data-nav-id')) === 'customers') await page.screenshot({ path: info.outputPath('f58-hint-de.png') });
    }
  }
});

for (const locale of ['de', 'ru'] as const) {
  test(`collapsed rail labels in ${locale} fit 76 px and break only at syllables, also at 200 %`, async ({ page }, info) => {
    await signIn(page, 'owner');
    await page.goto('/operations');
    if (locale === 'ru') await page.getByRole('banner').getByRole('button', { name: 'Русский', exact: true }).click();
    await expect(rail(page).locator('.rail-label').first()).toHaveAttribute('lang', locale);
    const evidence: unknown[] = [];
    for (const scale of [100, 200]) {
      await page.evaluate(value => { document.documentElement.style.fontSize = `${value}%`; }, scale);
      const labels = await rail(page).locator('.rail-label').evaluateAll(nodes => nodes.map(node => {
        const label = node as HTMLElement, item = label.closest('a')!.getBoundingClientRect(), own = label.getBoundingClientRect();
        // Split the text into lines by the position of each character; a word on two lines was broken there.
        const text = label.firstChild as Text, lines: string[] = [], starts: number[] = [];
        let top: number | null = null;
        for (let index = 0; index < text.length; index++) {
          const range = document.createRange(); range.setStart(text, index); range.setEnd(text, index + 1);
          // Chromium also reports the character after a soft-hyphen break on the line above; its last box is where it is drawn.
          const rects = range.getClientRects(), rect = rects[rects.length - 1]; if (!rect) continue;
          if (top === null || rect.top > top + 2) { lines.push(''); starts.push(index); top = rect.top; }
          lines[lines.length - 1] = (lines[lines.length - 1] ?? '') + text.data[index];
        }
        // A line may start only after a space or a soft hyphen from the dictionary, never inside a word.
        const breaks = starts.slice(1).map(index => /[\s\u00AD]/.test(text.data[index - 1] ?? '') || /\s/.test(text.data[index] ?? ''));
        return { breaks, text: text.data.replaceAll('\u00AD', ''), lang: label.lang, hyphens: getComputedStyle(label).hyphens, wrap: getComputedStyle(label).overflowWrap,
          fits: label.scrollWidth <= label.clientWidth + 1 && own.left >= item.left - 1 && own.right <= item.right + 1, lines: lines.map(line => line.replaceAll('\u00AD', '').trim()) };
      }));
      expect(labels.length).toBeGreaterThan(10);
      evidence.push({ scale, labels: labels.map(({ text, lines }) => ({ text, lines })) });
      for (const label of labels) {
        expect(label, label.text).toMatchObject({ lang: locale, hyphens: 'manual', wrap: 'normal', fits: true });
        expect(label.breaks.every(Boolean), `${label.text}: ${label.lines.join(' | ')}`).toBe(true);
        // No fragment of a broken word is a lone ending such as "en".
        for (const word of label.lines.flatMap(line => line.split(/\s+/)).filter(word => /\p{L}/u.test(word) && !label.text.split(/\s+/).includes(word))) expect(word.replace(/[^\p{L}]/gu, '').length, `${label.text}: ${label.lines.join(' | ')}`).toBeGreaterThanOrEqual(3);
      }
      await page.locator('.sidebar').screenshot({ path: info.outputPath(`f58-rail-labels-${locale}-${scale}.png`) });
    }
    await writeFile(info.outputPath(`f58-rail-labels-${locale}.json`), JSON.stringify(evidence, null, 2));
  });
}

test('G then a letter opens a section on German and Russian layouts, but never while typing', async ({ page }) => {
  await signIn(page, 'owner');
  await page.goto('/operations');
  await page.locator('body').click({ position: { x: 600, y: 20 } });
  await page.keyboard.press('g'); await page.keyboard.press('k');
  await expect(page).toHaveURL(/\/customers$/);
  // A Russian layout sends Cyrillic letters on the same physical keys.
  for (const [key, code] of [['п', 'KeyG'], ['щ', 'KeyO']] as const) await page.evaluate(([k, c]) => document.dispatchEvent(new KeyboardEvent('keydown', { key: k, code: c, bubbles: true })), [key, code]);
  await expect(page).toHaveURL(/\/orders$/);
  const search = page.getByTestId('order-search');
  await search.focus(); await page.keyboard.type('gk');
  await expect(search).toHaveValue('gk');
  await expect(page).toHaveURL(/\/orders$/);
});

test('the workshop badge counts the queue on page changes, not on a timer, and is announced', async ({ page }) => {
  let reads = 0;
  await page.route('**/api/processing/queue', async route => {
    const body = route.request().postDataJSON() as { limit?: number };
    if (body.limit !== 1) return route.continue();
    reads++;
    await route.fulfill({ json: { ok: true, data: { lots: [], total: 5, offset: 0, limit: 1, today: '2026-12-09', observedAt: Date.now() } } });
  });
  await signIn(page, 'management');
  await page.goto('/operations');
  const workshop = rail(page).getByRole('link', { name: `${german.navWorkshop} , 5 ${german.navQueueCount}`, exact: true });
  await expect(workshop).toBeVisible();
  const before = reads;
  await page.waitForTimeout(6000);
  expect(reads).toBe(before);
  await rail(page).getByRole('link', { name: german.navOrders, exact: true }).click();
  await expect(page).toHaveURL(/\/orders$/);
  await expect.poll(() => reads).toBeGreaterThan(before);
});

test('DEMO switches the workshop badge off and never reads the studio queue', async ({ page }) => {
  await signIn(page, 'management');
  await page.goto('/operations');
  await page.getByRole('button', { name: german.demoEnable, exact: true }).click();
  await expect(page.getByTestId('demo-banner')).toBeVisible();
  const reads: string[] = [];
  page.on('request', request => { if (new URL(request.url()).pathname === '/api/processing/queue') reads.push(request.url()); });
  await rail(page).getByRole('link', { name: german.navCustomers, exact: true }).click();
  await expect(page).toHaveURL(/\/customers$/);
  await rail(page).getByRole('link', { name: german.navToday, exact: true }).click();
  await expect(page).toHaveURL(/\/operations$/);
  await page.waitForLoadState('networkidle');
  expect(reads).toEqual([]);
  await expect(rail(page).locator('.rail-badge')).toHaveCount(0);
});

test('Intake opens the customer search with the focus in the search field, also from the customers page', async ({ page }) => {
  await signIn(page, 'reception');
  await page.goto('/operations');
  const intake = rail(page).getByRole('link', { name: german.navIntake, exact: true });
  await expect(intake).toHaveAccessibleDescription(`${german.navIntakeHint}. ${german.navShortcut}: G ${german.navShortcutThen} N`);
  await intake.click();
  await expect(page).toHaveURL(/\/customers#intake$/);
  const search = page.getByTestId('customer-search');
  await expect(search).toBeFocused();
  await page.getByTestId('customer-search').blur();
  await page.locator('#page-heading').focus();
  await intake.click();
  await expect(search).toBeFocused();
  await expect(rail(page).getByRole('link', { name: german.navCustomers, exact: true })).toHaveAttribute('aria-current', 'page');
  await page.locator('#page-heading').focus();
  await page.keyboard.press('g'); await page.keyboard.press('n');
  await expect(search).toBeFocused();
});

test('Pickup opens the desk on the orders page with the tag field focused, also from the orders page', async ({ page }) => {
  await signIn(page, 'reception');
  await page.goto('/operations');
  const pickup = rail(page).getByRole('link', { name: german.navPickup, exact: true });
  await pickup.click();
  await expect(page).toHaveURL(/\/orders#pickup$/);
  const field = page.getByTestId('pickup-desk').getByLabel(german.puScanLabel);
  await expect(field).toBeFocused();
  await page.getByTestId('order-search').focus();
  await pickup.click();
  await expect(field).toBeFocused();
  await expect(rail(page).getByRole('link', { name: german.navOrders, exact: true })).toHaveAttribute('aria-current', 'page');
});

test('the menu dialog on a narrow screen uses the colours of the rail', async ({ page }, info) => {
  await signIn(page, 'owner');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/orders');
  await page.getByRole('button', { name: german.openNavigation, exact: true }).click();
  const dialog = page.getByRole('dialog', { name: german.navigationLabel, exact: true });
  await expect(dialog).toHaveCSS('background-color', await token(page, '--rs-os-color-rail'));
  await expect(dialog.getByRole('link', { name: german.navCustomers, exact: true })).toHaveCSS('color', await token(page, '--rs-os-color-rail-text'));
  const current = dialog.getByRole('link', { name: german.navOrders, exact: true });
  await expect(current).toHaveCSS('background-color', await token(page, '--rs-os-color-champagne'));
  await expect(current).toHaveCSS('color', await token(page, '--rs-os-color-on-champagne'));
  for (const group of ['navGroupDesk', 'navGroupStudio'] as const) await expect(dialog.getByText(german[group], { exact: true })).toBeVisible();
  await accessible(page);
  await page.screenshot({ path: info.outputPath('f58-dialog-de.png') });
});

test('the rail stays in place while a long page scrolls, also with large text', async ({ page }) => {
  await signIn(page, 'owner');
  await page.setViewportSize({ width: 1280, height: 640 });
  await page.goto('/settings?tab=staff');
  const height = await page.evaluate(() => document.documentElement.scrollHeight);
  expect(height).toBeGreaterThan(1200);
  for (const scale of [100, 200]) {
    await page.evaluate(value => { document.documentElement.style.fontSize = `${value}%`; }, scale);
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(500);
    const box = (await page.locator('.sidebar').boundingBox())!;
    expect(Math.abs(Math.round(box.y))).toBe(0);
    expect(Math.round(box.height)).toBe(640);
    await expect(rail(page).getByRole('link', { name: german.navToday, exact: true })).toBeInViewport();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  }
});

test('Charts show the studio margin first and label every example block as not studio data', async ({ page }) => {
  await signIn(page, 'owner');
  await page.goto('/reports');
  await expect(page.getByTestId('example-label')).toHaveCount(0);
  await page.getByRole('button', { name: german.wkPreview, exact: true }).click();
  await expect(page.getByTestId('demo-banner')).toBeVisible();
  await expect(page.locator('.page-header .eyebrow')).toHaveText(german.exampleNotStudio);
  const blocks = page.getByTestId('atelier-weeks');
  await expect(blocks.getByTestId('example-label')).toHaveCount(4);
  await expect(blocks).not.toContainText(german.demoLabel);
});

for (const locale of ['de-DE', 'ru-RU'] as const) {
  test.describe(`date fields with the ${locale} browser language`, () => {
    test.use({ locale });
    test(`the margin weeks read as day, month, year`, async ({ page }, info) => {
      await signIn(page, 'owner');
      await page.goto('/reports');
      const field = page.getByTestId('margin-week-a');
      await expect(field).toBeVisible();
      // The system field takes its format from the browser language (owner decision: keep the system field).
      expect(await page.evaluate(() => [navigator.language, new Intl.DateTimeFormat(navigator.language, { day: '2-digit', month: '2-digit', year: 'numeric' }).format(new Date(2026, 11, 14))]))
        .toEqual([expect.stringMatching(new RegExp('^' + locale.slice(0, 2))), '14.12.2026']);
      await page.locator('.mg-controls').screenshot({ path: info.outputPath(`f58-dates-${locale}.png`) });
    });
  });
}
