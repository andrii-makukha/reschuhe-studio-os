import { expect, test, type Page } from '@playwright/test';
import { signIn } from '../support/access-browser';

// T-003: a click made before React is ready must not be lost. The page scripts are held back in the
// network, so the click really lands on the server-rendered HTML before hydration.
async function holdScripts(page: Page) {
  let open!: () => void;
  const gate = new Promise<void>(resolve => { open = resolve; });
  await page.route(/\/_next\/static\/chunks\/.*\.js(\?.*)?$/, async route => { await gate; await route.continue(); });
  return open;
}
const hydrated = (page: Page) => page.evaluate(() => document.documentElement.dataset.hydrated ?? null);

test('a click on «Today» before hydration opens the plan once the page is ready', async ({ page }) => {
  await signIn(page, 'owner');
  const release = await holdScripts(page);
  await page.goto('/operations', { waitUntil: 'commit' });
  const plan = page.getByTestId('plan-open');
  await plan.click();
  expect(await hydrated(page)).toBeNull();
  await expect(plan).toHaveAttribute('aria-pressed', 'false');
  release();
  await expect(plan).toHaveAttribute('aria-pressed', 'true');
  expect(await hydrated(page)).toBe('true');
});

for (const path of ['/customers', '/orders']) {
  test(`a click on the counter screen ${path} before hydration is not lost`, async ({ page }) => {
    await signIn(page, 'owner');
    const release = await holdScripts(page);
    await page.goto(path, { waitUntil: 'commit' });
    const menu = page.locator('aside button[aria-expanded]').first();
    const before = await menu.getAttribute('aria-expanded');
    await menu.click();
    expect(await hydrated(page)).toBeNull();
    release();
    await expect(menu).toHaveAttribute('aria-expanded', before === 'true' ? 'false' : 'true');
  });
}

test('a click is dropped when the page becomes ready more than 3 seconds later', async ({ page }) => {
  await signIn(page, 'owner');
  const release = await holdScripts(page);
  await page.goto('/operations', { waitUntil: 'commit' });
  const plan = page.getByTestId('plan-open');
  await plan.click();
  await page.waitForTimeout(3_500);
  release();
  await expect.poll(() => hydrated(page)).toBe('true');
  await page.waitForTimeout(500);
  await expect(plan).toHaveAttribute('aria-pressed', 'false');
});

test('a click is dropped when the button changed its label before the page was ready', async ({ page }) => {
  await signIn(page, 'owner');
  const release = await holdScripts(page);
  await page.goto('/operations', { waitUntil: 'commit' });
  const plan = page.getByTestId('plan-open');
  await plan.click();
  // The label changes between the click and the replay (hydration keeps attributes it does not own).
  await plan.evaluate(element => element.setAttribute('aria-label', 'changed label'));
  release();
  await expect.poll(() => hydrated(page)).toBe('true');
  await page.waitForTimeout(500);
  await expect(plan).toHaveAttribute('aria-pressed', 'false');
});

test('a click on a part React has not attached to yet is not replayed early and expires after 3 seconds', async ({ page }) => {
  // Stands in for a later-loading part of the page: the button has no React handlers when the page hydrates.
  await signIn(page, 'owner');
  const release = await holdScripts(page);
  await page.goto('/operations', { waitUntil: 'commit' });
  await page.locator('main').first().waitFor();
  await page.evaluate(() => {
    const late = document.createElement('button'); late.type = 'button'; late.textContent = 'late part'; late.id = 'late-part';
    (window as unknown as { lateClicks: number }).lateClicks = 0;
    late.addEventListener('click', () => { (window as unknown as { lateClicks: number }).lateClicks += 1; });
    document.body.append(late);
  });
  await page.locator('#late-part').click();
  release();
  await expect.poll(() => hydrated(page)).toBe('true');
  await page.waitForTimeout(3_500);
  expect(await page.evaluate(() => (window as unknown as { lateClicks: number }).lateClicks)).toBe(0);
});

test('the sign-in page sends no form before hydration: the password field is drawn by the client', async ({ page }) => {
  // A form in the server HTML could be sent by Enter as a plain GET with the password in the address.
  const html = await (await page.request.get('/login')).text();
  expect(html).not.toMatch(/type="password"/);
  const release = await holdScripts(page);
  await page.goto('/login', { waitUntil: 'commit' });
  await page.locator('body').press('Enter');
  release();
  await expect.poll(() => hydrated(page)).toBe('true');
  await expect(page.locator('input[type="password"], [data-testid="profile-tiles"], button').first()).toBeVisible();
  expect(page.url()).not.toContain('?');
});
