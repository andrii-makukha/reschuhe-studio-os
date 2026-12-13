import { expect, test, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { german } from '../../src/localization/dictionaries/german';
import { signIn } from '../support/access-browser';

// T-004 (owner decision 13.12.2026): a tag scanner at the counter types a whole code within milliseconds, like a very fast
// keyboard, and can do so right after a panel opens. The studio app runs on WebKit. Each case opens the panel and types at
// once, without a delay between characters, then Enter; nothing may be lost.
const rail = (page: Page) => page.getByRole('navigation', { name: german.navigationLabel });
/** A tag that passes the check digits, different on every run. */
function tag() {
  const serial = 100000 + Math.floor(Math.random() * 800000);
  return `T-${serial}-${String(98 - (serial % 97) * 100 % 97).padStart(2, '0')}`;
}
/** A name without digits, so the duplicate check never matches another run's phone number. */
const name = () => 'TEST Scanner ' + randomUUID().slice(0, 8).replace(/[0-9]/g, digit => String.fromCharCode(103 + Number(digit)));
const scan = async (page: Page, code: string) => { await page.keyboard.type(code); await page.keyboard.press('Enter'); };

test.beforeEach(async ({ page }) => { await signIn(page, 'reception'); });

test('new customer: a name typed at scanner speed in the same moment the panel opens is kept and saved', async ({ page }) => {
  await page.goto('/customers');
  const value = name();
  await page.getByTestId('customer-create').click();
  // No wait for the field: the keys follow the click at once.
  await scan(page, value);
  await expect(page.getByRole('heading', { level: 1, name: value, exact: true })).toBeVisible();
  await expect(page.getByTestId('customer-number')).toHaveText(/^K-\d{6,}$/);
});

test('Intake: a code typed at scanner speed as soon as the customer search appears lands in the search', async ({ page }) => {
  await page.goto('/operations');
  const code = 'K-' + String(100000 + Math.floor(Math.random() * 800000));
  await rail(page).getByRole('link', { name: german.navIntake, exact: true }).click();
  // F65: Intake is its own screen; its search is there from the first frame.
  await expect(page.getByTestId('intake-search')).toBeVisible();
  await scan(page, code);
  await expect(page.getByTestId('intake-search')).toHaveValue(code);
  await expect(page.getByTestId('intake-search')).toBeFocused();
  await expect(page.getByTestId('intake-new-name')).toHaveCount(0);
});

test('Pickup: a tag scanned as soon as the desk appears is looked up whole', async ({ page }) => {
  await page.goto('/operations');
  const code = tag();
  const lookup = page.waitForRequest(request => request.method() === 'POST' && (request.postData() ?? '').includes('"pickup-scan"'));
  await rail(page).getByRole('link', { name: german.navPickup, exact: true }).click();
  const desk = page.getByTestId('pickup-desk');
  await expect(desk).toBeVisible();
  await scan(page, code);
  expect((await lookup).postDataJSON()).toMatchObject({ action: 'pickup-scan', tag: code });
  await expect(desk.getByLabel(german.puScanLabel)).toHaveValue(code);
});
